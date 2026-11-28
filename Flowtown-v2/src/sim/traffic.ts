// Traffic simulation (v2): car dispatch with door choice and variants, movement with following,
// intersection slots, mall unloading bays, smooth braking and rounded corners, deliveries and heat.
// Pure sim (no rendering).
import type { Car, Destination, GameState, House } from '../types';
import { WATER } from '../types';
import {
  BRIDGE_MULT, CAR_ACCEL, CAR_BRAKE, CAR_GAP, CAR_SPEED, DEST_STOP_SEC, HEAT_DECAY,
  INTERSECTION_CAPACITY, MALL_LEVELS, MOTORWAY_MULT, TURN_SPEED_MULT, VARIANT_SPEED, VARIANT_WEIGHTS,
} from '../config';
import { centerOf, idx, tileDist } from '../core/grid';
import { emit } from '../core/events';
import { degree, edgeBetween, findPath, findPathToAny, getGraph, setEdgeLoad } from '../world/roads';
import type { RoadGraph } from '../world/roads';

const DISPATCH_COOLDOWN = 0.5;
const RETRY_SEC = 0.5;
const PATHLESS_LIMIT_SEC = 20;
const STOP_DIST = 0.4;          // stop line sits this many tiles before an intersection node / mall door
const STOP_BYPASS_SEC = 10;     // gridlock breaker: after this long waiting, an intersection car ignores capacity (mall bays never bypassed)
const TURN_ANGLE = Math.PI / 3; // direction change above 60 degrees counts as a sharp turn
const TURN_ZONE = 0.6;          // slow to the turn speed within this many tiles of the node
const CORNER_R = 0.3;           // max corner rounding radius (tiles)
const VAN = 2;
const VAN_GAP_MULT = 1.25;      // vans get extra spacing behind them
const BRAKE_FLAG_DECEL = 0.5;   // tiles/s^2 deceleration that lights brake lamps
const EPS = 1e-9;
const MAX_ADVANCE_ITERS = 8;

type Block = 'stop' | 'follow' | null;
interface SegEntry { id: number; t: number; variant: number; }
interface MoveResult { moved: number; blocked: Block; blockTile: number; arrived: boolean; }
interface AnyPath { path: number[]; goalIndex: number; len: number; }
interface Pt { x: number; y: number; }

interface Frame {
  state: GameState;
  w: number;
  n: number;                        // tile count (for segment keys)
  graph: RoadGraph;
  houses: Map<number, House>;
  dests: Map<number, Destination>;
  houseTiles: Set<number>;
  doorDest: Map<number, Destination>; // door tile -> its mall (both doors of every mall)
  out: Map<number, number>;         // houseId -> cars currently out (kept current during the frame)
  deg: Map<number, number>;         // tile -> degree cache
  segs: Map<number, SegEntry[]>;    // directed segment key -> cars on it, sorted by t desc (front first)
  dead: Set<number>;                // car ids to remove when the current pass finishes
}

// ---- module state (cleared whenever a different GameState object is passed) ----
let lastState: GameState | null = null;
const cooldowns = new Map<number, number>();                       // destId -> seconds until next dispatch attempt
const slotsByTile = new Map<number, Set<number>>();                // intersection / door tile -> car ids holding a slot
const slotOf = new Map<number, { tile: number; seg: number }>();   // carId -> slot it holds
const delivered = new Set<number>();                               // cars whose delivery is already counted
const retryAt = new Map<number, number>();                         // carId -> seconds until next reroute attempt
const pathless = new Map<number, number>();                        // carId -> seconds without a usable path
const stopWait = new Map<number, number>();                        // carId -> continuous seconds blocked at a stop line

function resetModule(): void {
  cooldowns.clear();
  slotsByTile.clear();
  slotOf.clear();
  delivered.clear();
  retryAt.clear();
  pathless.clear();
  stopWait.clear();
}

// ---- slots (intersections and mall doors share the same mechanism) ----
function releaseSlot(carId: number): void {
  const s = slotOf.get(carId);
  if (!s) return;
  slotOf.delete(carId);
  const set = slotsByTile.get(s.tile);
  if (set) {
    set.delete(carId);
    if (set.size === 0) slotsByTile.delete(s.tile);
  }
}

function slotCount(tile: number): number {
  return slotsByTile.get(tile)?.size ?? 0;
}

function takeSlot(carId: number, tile: number, seg: number): void {
  releaseSlot(carId);
  slotOf.set(carId, { tile, seg });
  let set = slotsByTile.get(tile);
  if (!set) {
    set = new Set<number>();
    slotsByTile.set(tile, set);
  }
  set.add(carId);
}

/** Release the slot once the car is more than STOP_DIST past the node. */
function checkRelease(car: Car, L: number): void {
  const s = slotOf.get(car.id);
  if (!s) return;
  if (car.seg > s.seg + 1 || (car.seg === s.seg + 1 && car.t * L > STOP_DIST)) releaseSlot(car.id);
}

function forgetCar(carId: number): void {
  releaseSlot(carId);
  delivered.delete(carId);
  retryAt.delete(carId);
  pathless.delete(carId);
  stopWait.delete(carId);
}

/** Mark a car for removal and undo its destination reservation if it still has one. */
function kill(f: Frame, car: Car): void {
  const dest = f.dests.get(car.destId);
  if (dest && car.phase !== 'toHome' && !delivered.has(car.id)) {
    dest.assigned = Math.max(0, dest.assigned - 1);
  }
  forgetCar(car.id);
  f.dead.add(car.id);
}

function compact(state: GameState, f: Frame): void {
  if (f.dead.size === 0) return;
  let j = 0;
  for (let i = 0; i < state.cars.length; i++) {
    const c = state.cars[i];
    if (!f.dead.has(c.id)) state.cars[j++] = c;
  }
  state.cars.length = j;
  f.dead.clear();
}

// ---- helpers ----
function segKey(a: number, b: number, n: number): number {
  return a * n + b;
}

function capacityOf(state: GameState, tile: number): number {
  const k = state.roads.specials?.[String(tile)];
  if (k === 'roundabout') return INTERSECTION_CAPACITY.roundabout;
  if (k === 'light') return INTERSECTION_CAPACITY.light;
  return INTERSECTION_CAPACITY.plain;
}

function isIntersection(f: Frame, tile: number): boolean {
  if (f.houseTiles.has(tile) || f.doorDest.has(tile)) return false;
  let d = f.deg.get(tile);
  if (d === undefined) {
    d = degree(f.state, tile);
    f.deg.set(tile, d);
  }
  return d >= 3;
}

/** Unloading bays of a mall door at its current level. */
function baysOf(dest: Destination): number {
  const lvl = Math.min(MALL_LEVELS.length, Math.max(1, dest.level));
  return MALL_LEVELS[lvl - 1].bays;
}

/** Slot capacity of the node `tile` for this car, or -1 if the node needs no slot. */
function slotCapAt(f: Frame, car: Car, tile: number, lastSeg: boolean): number {
  const dest = f.doorDest.get(tile);
  if (dest) return car.phase === 'toDest' ? baysOf(dest) : -1;
  if (!lastSeg && isIntersection(f, tile)) return capacityOf(f.state, tile);
  return -1;
}

function edgeKind(f: Frame, a: number, b: number): string {
  const nb = f.graph.adj.get(a);
  if (nb) {
    for (const n of nb) if (n.to === b) return n.edge.kind;
  }
  return 'road';
}

function speedLimit(f: Frame, A: number, B: number): number {
  const tiles = f.state.terrain.tiles;
  const motorway = edgeKind(f, A, B) === 'motorway';
  const wet = tiles[A] === WATER || tiles[B] === WATER;
  return CAR_SPEED * (motorway ? MOTORWAY_MULT : 1) * (wet ? BRIDGE_MULT : 1);
}

function addHeat(state: GameState, tile: number, amount: number): void {
  const h = state.stats.heat;
  if (!h || tile < 0 || tile >= h.length) return;
  h[tile] = Math.min(1, h[tile] + amount);
}

function pathLength(path: number[], w: number): number {
  let s = 0;
  for (let i = 1; i < path.length; i++) s += tileDist(path[i - 1], path[i], w);
  return s;
}

function houseTile(f: Frame, h: House): number {
  return idx(h.x, h.y, f.w);
}

/** tile of door i of a mall (falls back to door 0 if the index is stale) */
function doorTileAt(f: Frame, d: Destination, i: number): number {
  const p = d.doors[i] ?? d.doors[0];
  return idx(p.x, p.y, f.w);
}

function doorGoals(f: Frame, d: Destination): number[] {
  return d.doors.map((p) => idx(p.x, p.y, f.w));
}

/** Cheapest (congestion-aware) route from `from` to any of `goals`. */
function pathToAny(f: Frame, from: number, goals: number[]): AnyPath | null {
  const r = findPathToAny(f.state, from, goals);
  return r ? { path: r.path, goalIndex: r.goalIndex, len: r.cost } : null;
}

/** gap a follower keeps behind a leader (vans need more room) */
function gapBehind(e: SegEntry): number {
  return e.variant === VAN ? CAR_GAP * VAN_GAP_MULT : CAR_GAP;
}

/** Distance room on the current segment before the car must stop because of the car ahead. */
function followRoom(f: Frame, car: Car, A: number, B: number, L: number): number {
  const list = f.segs.get(segKey(A, B, f.n));
  if (list && list.length > 0) {
    const my = list.findIndex((e) => e.id === car.id);
    if (my > 0) {
      const lead = list[my - 1];
      return Math.max(0, (lead.t - car.t) * L - gapBehind(lead));
    }
    if (my === -1) {
      // car entered this segment during this frame and is not in the snapshot
      let lead: SegEntry | null = null;
      for (const e of list) {
        if (e.t >= car.t) lead = e;
        else break;
      }
      if (lead) return Math.max(0, (lead.t - car.t) * L - gapBehind(lead));
    }
  }
  // no car ahead on this segment: look at the car nearest the far end of this segment
  // on the next segment of the path (spacing carries over intersections)
  const seg = car.seg;
  if (seg + 2 <= car.path.length - 1) {
    const C = car.path[seg + 2];
    const next = f.segs.get(segKey(B, C, f.n));
    if (next && next.length > 0) {
      const back = next[next.length - 1];
      const L2 = tileDist(B, C, f.w);
      return Math.max(0, (L - car.t * L) + back.t * L2 - gapBehind(back));
    }
  }
  return Infinity;
}

/** Advance the car by up to `want` tiles, respecting followers, stop lines and slots. */
function advance(f: Frame, car: Car, want: number): MoveResult {
  const w = f.w;
  const path = car.path;
  const res: MoveResult = { moved: 0, blocked: null, blockTile: -1, arrived: false };
  let dist = want;
  // always evaluate at least once so a stationary car still reports being blocked
  for (let iter = 0; iter < MAX_ADVANCE_ITERS && (dist > EPS || iter === 0); iter++) {
    const seg = car.seg;
    if (seg < 0 || seg > path.length - 2) break;
    const A = path[seg];
    const B = path[seg + 1];
    const L = tileDist(A, B, w);
    if (!(L > 0)) break;
    checkRelease(car, L);

    const pos = car.t * L;
    const lastSeg = seg + 1 === path.length - 1;
    let room = Infinity;
    let why: Block = null;
    let tile = -1;

    const cap = slotCapAt(f, car, B, lastSeg);
    if (cap >= 0) {
      const zone = L - STOP_DIST;
      if (pos < zone - EPS) {
        room = zone - pos;
      } else {
        const held = slotOf.get(car.id);
        if (!held || held.tile !== B) {
          const waited = stopWait.get(car.id) ?? 0;
          const bypass = !f.doorDest.has(B) && waited >= STOP_BYPASS_SEC;
          if (slotCount(B) < cap || bypass) {
            takeSlot(car.id, B, seg);
          } else {
            room = 0;
            why = 'stop';
            tile = B;
          }
        }
      }
    }

    const fr = followRoom(f, car, A, B, L);
    if (fr < room) {
      room = fr;
      why = 'follow';
      tile = car.t < 0.5 ? A : B;
    }

    if (room <= EPS) {
      res.blocked = why;
      res.blockTile = tile;
      break;
    }

    const step = Math.min(dist, room);
    dist -= step;
    res.moved += step;
    const np = pos + step;
    if (np >= L - EPS) {
      car.seg = seg + 1;
      if (car.seg >= path.length - 1) {
        // arrived at the final node: park on the last segment at t=1
        car.seg = path.length - 2;
        car.t = 1;
        res.arrived = true;
        break;
      }
      const L2 = tileDist(path[car.seg], path[car.seg + 1], w);
      car.t = Math.min(1, Math.max(0, np - L) / L2);
    } else {
      car.t = np / L;
    }
  }
  return res;
}

/** Target speed for this frame: cruise, limited by stops ahead (sqrt(2*b*d)) and sharp turns. */
function targetSpeed(f: Frame, car: Car, cruise: number, A: number, B: number, L: number, lastSeg: boolean): number {
  const pos = car.t * L;
  let vt = cruise;

  let dStop = followRoom(f, car, A, B, L);
  const cap = slotCapAt(f, car, B, lastSeg);
  const held = slotOf.get(car.id);
  if (cap >= 0 && (!held || held.tile !== B)) {
    const bypass = !f.doorDest.has(B) && (stopWait.get(car.id) ?? 0) >= STOP_BYPASS_SEC;
    if (!bypass && slotCount(B) >= cap) dStop = Math.min(dStop, Math.max(0, L - STOP_DIST - pos));
  }
  vt = Math.min(vt, Math.sqrt(2 * CAR_BRAKE * Math.max(0, dStop)));

  if (turnsAt(f, car.path, car.seg)) {
    const slow = cruise * TURN_SPEED_MULT;
    const dTurn = L - pos;
    const capTurn = dTurn <= TURN_ZONE ? slow : Math.sqrt(slow * slow + 2 * CAR_BRAKE * (dTurn - TURN_ZONE));
    vt = Math.min(vt, capTurn);
  }
  return vt;
}

/** true if the node at the end of path[seg]->path[seg+1] is interior and turns more than TURN_ANGLE */
function turnsAt(f: Frame, path: number[], seg: number): boolean {
  if (seg + 2 > path.length - 1) return false;
  const a = centerOf(path[seg], f.w);
  const b = centerOf(path[seg + 1], f.w);
  const c = centerOf(path[seg + 2], f.w);
  const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
  return Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) > TURN_ANGLE;
}

/** Drawn position/angle along a quadratic corner curve around node X (d = signed distance from X). */
function placeOnCorner(car: Car, X: Pt, din: Pt, dout: Pt, r: number, d: number): void {
  const P0 = { x: X.x - din.x * r, y: X.y - din.y * r };
  const P2 = { x: X.x + dout.x * r, y: X.y + dout.y * r };
  const u = Math.min(1, Math.max(0, 0.5 + d / (2 * r)));
  const om = 1 - u;
  car.x = om * om * P0.x + 2 * om * u * X.x + u * u * P2.x;
  car.y = om * om * P0.y + 2 * om * u * X.y + u * u * P2.y;
  const tx = 2 * om * (X.x - P0.x) + 2 * u * (P2.x - X.x);
  const ty = 2 * om * (X.y - P0.y) + 2 * u * (P2.y - X.y);
  car.angle = Math.atan2(ty, tx);
}

/** Drawn position: straight between nodes, quadratic-rounded near interior nodes. Logical (seg, t) unchanged. */
function setPos(f: Frame, car: Car): void {
  const w = f.w;
  const path = car.path;
  const seg = car.seg;
  const A = path[seg];
  const B = path[seg + 1];
  if (A === undefined || B === undefined) return;
  const a = centerOf(A, w);
  const b = centerOf(B, w);
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(L > 0)) {
    car.x = a.x;
    car.y = a.y;
    return;
  }
  const dir = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const pos = car.t * L;

  if (seg >= 1) {
    const P = centerOf(path[seg - 1], w);
    const Lp = Math.hypot(a.x - P.x, a.y - P.y);
    const r = Math.min(CORNER_R, Lp / 2, L / 2);
    if (Lp > 0 && r > 0 && pos < r) {
      placeOnCorner(car, a, { x: (a.x - P.x) / Lp, y: (a.y - P.y) / Lp }, dir, r, pos);
      return;
    }
  }
  if (seg + 2 <= path.length - 1) {
    const C = centerOf(path[seg + 2], w);
    const Ln = Math.hypot(C.x - b.x, C.y - b.y);
    const r = Math.min(CORNER_R, L / 2, Ln / 2);
    if (Ln > 0 && r > 0 && L - pos < r) {
      placeOnCorner(car, b, dir, { x: (C.x - b.x) / Ln, y: (C.y - b.y) / Ln }, r, pos - L);
      return;
    }
  }
  car.x = a.x + dir.x * pos;
  car.y = a.y + dir.y * pos;
  car.angle = Math.atan2(dir.y, dir.x);
}

function pickVariant(): 0 | 1 | 2 {
  let r = Math.random();
  for (let i = 0; i < VARIANT_WEIGHTS.length; i++) {
    r -= VARIANT_WEIGHTS[i];
    if (r < 0) return i as 0 | 1 | 2;
  }
  return 2;
}

/** A new car may leave a house only if no car is within CAR_GAP of the start of the first segment. */
function firstSegRoom(f: Frame, A: number, B: number): boolean {
  const list = f.segs.get(segKey(A, B, f.n));
  if (!list) return true;
  const L = tileDist(A, B, f.w);
  for (const e of list) if (e.t * L < CAR_GAP) return false;
  return true;
}

function addSegEntry(f: Frame, key: number, e: SegEntry): void {
  let list = f.segs.get(key);
  if (!list) {
    list = [];
    f.segs.set(key, list);
  }
  list.push(e); // t = 0 is the rearmost position, so the desc order holds
}

// ---- reroute ----
function tryReroute(f: Frame, car: Car, house: House, dest: Destination): boolean {
  const state = f.state;
  const toHome = car.phase === 'toHome';
  const goals = toHome ? [houseTile(f, house)] : doorGoals(f, dest);
  const A = car.path[car.seg];
  const B = car.path[car.seg + 1];
  if (A === undefined || B === undefined) return false;

  let goalIndex = 0;
  if (edgeBetween(state, A, B)) {
    const rest = pathToAny(f, B, goals);
    if (!rest) return false;
    releaseSlot(car.id);
    car.path = [A, ...rest.path];
    car.seg = 0; // t is kept
    goalIndex = rest.goalIndex;
  } else {
    const snap = car.t < 0.5 ? A : B;
    const p = pathToAny(f, snap, goals);
    if (!p || p.path.length < 2) return false;
    releaseSlot(car.id);
    car.path = p.path;
    car.seg = 0;
    car.t = 0;
    goalIndex = p.goalIndex;
  }
  if (!toHome) car.doorIdx = goalIndex;
  car.roadRev = state.roads.rev;
  pathless.delete(car.id);
  retryAt.delete(car.id);
  return true;
}

// ---- passes ----
/** Cleanup of cars whose buildings vanished, and rerouting after road edits. */
function passA(f: Frame, dt: number): void {
  const state = f.state;
  for (const car of state.cars) {
    const house = f.houses.get(car.houseId);
    const dest = f.dests.get(car.destId);
    if (!house || !dest) {
      kill(f, car);
      continue;
    }
    if (car.phase === 'atDest' || car.roadRev === state.roads.rev) continue;
    const rt = retryAt.get(car.id) ?? 0;
    if (rt > 0) retryAt.set(car.id, rt - dt);
    else if (!tryReroute(f, car, house, dest)) retryAt.set(car.id, RETRY_SEC);
    if (car.roadRev !== state.roads.rev) {
      const p = (pathless.get(car.id) ?? 0) + dt;
      pathless.set(car.id, p);
      if (p >= PATHLESS_LIMIT_SEC) kill(f, car);
    }
  }
}

/** Dispatch at most one car per destination per attempt (attempts rate-limited). */
function dispatch(f: Frame, dt: number): void {
  const state = f.state;
  for (const dest of state.destinations) {
    const cd = cooldowns.get(dest.id) ?? 0;
    if (cd > 0) {
      cooldowns.set(dest.id, cd - dt);
      continue;
    }
    if (dest.pins - dest.assigned <= 0) continue;
    cooldowns.set(dest.id, DISPATCH_COOLDOWN);

    const goals = doorGoals(f, dest);
    const cands: { house: House; path: number[]; goalIndex: number; len: number }[] = [];
    for (const house of state.houses) {
      if (house.color !== dest.color) continue;
      if ((f.out.get(house.id) ?? 0) >= house.cars) continue;
      const r = pathToAny(f, houseTile(f, house), goals);
      if (!r || r.path.length < 2) continue;
      cands.push({ house, path: r.path, goalIndex: r.goalIndex, len: r.len });
    }
    cands.sort((p, q) => p.len - q.len);
    // driveway merge: the nearest house whose first segment has room
    const chosen = cands.find((c) => firstSegRoom(f, c.path[0], c.path[1]));
    if (!chosen) continue;

    const a = centerOf(chosen.path[0], f.w);
    const b = centerOf(chosen.path[1], f.w);
    const variant = pickVariant();
    const car: Car = {
      id: state.nextId++,
      houseId: chosen.house.id,
      destId: dest.id,
      color: dest.color,
      phase: 'toDest',
      path: chosen.path,
      seg: 0,
      t: 0,
      x: a.x,
      y: a.y,
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      v: 0,
      waitTime: 0,
      tripTime: 0,
      timer: 0,
      roadRev: state.roads.rev,
      variant,
      braking: false,
      doorIdx: chosen.goalIndex,
    };
    state.cars.push(car);
    addSegEntry(f, segKey(chosen.path[0], chosen.path[1], f.n), { id: car.id, t: 0, variant });
    dest.assigned++;
    f.out.set(chosen.house.id, (f.out.get(chosen.house.id) ?? 0) + 1);
  }
}

/** Sorted per-segment occupancy snapshot used for following and spacing. */
function buildSegs(f: Frame): void {
  f.segs.clear();
  for (const car of f.state.cars) {
    if (car.path.length < 2 || car.seg < 0 || car.seg > car.path.length - 2) continue;
    addSegEntry(f, segKey(car.path[car.seg], car.path[car.seg + 1], f.n), { id: car.id, t: car.t, variant: car.variant ?? 0 });
  }
  for (const list of f.segs.values()) list.sort((p, q) => q.t - p.t);
}

/** Edge load for congestion-aware routing: cars currently on each road edge. */
function publishEdgeLoad(state: GameState): void {
  const load = new Map<number, number>();
  for (const car of state.cars) {
    if (car.path.length < 2 || car.seg < 0 || car.seg > car.path.length - 2) continue;
    const e = edgeBetween(state, car.path[car.seg], car.path[car.seg + 1]);
    if (e) load.set(e.id, (load.get(e.id) ?? 0) + 1);
  }
  setEdgeLoad(state, load);
}

/** Movement, arrivals, deliveries, waiting and heat. */
function passC(f: Frame, dt: number): void {
  const state = f.state;
  const w = f.w;
  for (const car of state.cars) {
    if (f.dead.has(car.id)) continue;
    car.tripTime += dt;

    if (car.phase === 'atDest') {
      car.timer -= dt;
      if (car.timer <= 0) {
        const dest = f.dests.get(car.destId);
        const house = f.houses.get(car.houseId);
        if (!dest || !house) {
          kill(f, car);
          continue;
        }
        if (!delivered.has(car.id)) {
          dest.pins = Math.max(0, dest.pins - 1);
          dest.assigned = Math.max(0, dest.assigned - 1);
          dest.served++;
          state.stats.deliveries++;
          delivered.add(car.id);
          emit({ type: 'delivery', destId: dest.id, color: car.color });
        }
        const p = findPath(state, doorTileAt(f, dest, car.doorIdx), houseTile(f, house));
        if (p && p.length >= 2) {
          releaseSlot(car.id); // bay is freed when the car leaves on its way home
          car.path = p;
          car.seg = 0;
          car.t = 0;
          car.v = 0;
          car.timer = 0;
          car.braking = false;
          car.phase = 'toHome';
          car.roadRev = state.roads.rev;
          pathless.delete(car.id);
          retryAt.delete(car.id);
          continue;
        }
        car.timer = RETRY_SEC;
      }
      const pl = (pathless.get(car.id) ?? 0) + dt;
      pathless.set(car.id, pl);
      if (pl >= PATHLESS_LIMIT_SEC) kill(f, car);
      continue;
    }

    // toDest / toHome
    if (car.path.length < 2 || car.seg < 0 || car.seg > car.path.length - 2) {
      car.v = 0;
      car.braking = false;
      continue;
    }
    if (car.roadRev !== state.roads.rev) {
      // no path right now: wait in place
      car.v = 0;
      car.braking = false;
      continue;
    }

    const A = car.path[car.seg];
    const B = car.path[car.seg + 1];
    const L = tileDist(A, B, w);
    const lastSeg = car.seg + 1 === car.path.length - 1;
    const cruise = speedLimit(f, A, B) * VARIANT_SPEED[car.variant ?? 0];
    const vPrev = car.v;
    const vt = targetSpeed(f, car, cruise, A, B, L, lastSeg);
    car.v = car.v < vt ? Math.min(vt, car.v + CAR_ACCEL * dt) : Math.max(vt, car.v - CAR_BRAKE * dt);
    const want = car.v * dt;
    const res = advance(f, car, want);

    if (res.arrived) {
      stopWait.delete(car.id);
      car.braking = false;
      if (car.phase === 'toDest') {
        // keep the bay slot on the door through the whole atDest stop
        car.phase = 'atDest';
        car.timer = DEST_STOP_SEC;
        car.v = 0;
        setPos(f, car);
      } else {
        releaseSlot(car.id);
        const avg = state.stats.avgTrip;
        state.stats.avgTrip = avg === 0 ? car.tripTime : avg * 0.9 + car.tripTime * 0.1;
        kill(f, car);
      }
      continue;
    }

    if (res.moved < want - EPS) car.v = dt > 0 ? res.moved / dt : 0;
    const decel = dt > 0 ? (vPrev - car.v) / dt : 0;

    if (res.blocked) {
      car.waitTime += dt;
      if (res.blocked === 'stop') {
        stopWait.set(car.id, (stopWait.get(car.id) ?? 0) + dt);
        addHeat(state, res.blockTile, dt * 0.8);
      } else {
        stopWait.delete(car.id);
        addHeat(state, res.blockTile, dt * 0.4);
      }
    } else {
      stopWait.delete(car.id);
    }
    car.braking = decel > BRAKE_FLAG_DECEL || (res.blocked !== null && car.v < 0.05);
    setPos(f, car);
  }
}

// ---- public API ----

/** Advance all cars by dt simulated seconds: dispatch, movement, queueing, delivery, heat. */
export function updateTraffic(state: GameState, dt: number): void {
  if (state !== lastState) {
    resetModule();
    lastState = state;
  }

  const heat = state.stats.heat;
  if (heat) {
    for (let i = 0; i < heat.length; i++) heat[i] = Math.max(0, heat[i] - HEAT_DECAY * dt);
  }

  const w = state.terrain.width;
  const f: Frame = {
    state,
    w,
    n: Math.max(1, w * state.terrain.height),
    graph: getGraph(state),
    houses: new Map(),
    dests: new Map(),
    houseTiles: new Set(),
    doorDest: new Map(),
    out: new Map(),
    deg: new Map(),
    segs: new Map(),
    dead: new Set(),
  };
  for (const h of state.houses) {
    f.houses.set(h.id, h);
    f.houseTiles.add(idx(h.x, h.y, w));
  }
  for (const d of state.destinations) {
    f.dests.set(d.id, d);
    for (const p of d.doors) f.doorDest.set(idx(p.x, p.y, w), d);
  }
  for (const k of cooldowns.keys()) {
    if (!f.dests.has(k)) cooldowns.delete(k);
  }

  passA(f, dt);
  compact(state, f);

  for (const car of state.cars) {
    f.out.set(car.houseId, (f.out.get(car.houseId) ?? 0) + 1);
  }
  buildSegs(f);
  dispatch(f, dt);
  publishEdgeLoad(state);

  passC(f, dt);
  compact(state, f);
}

/** number of cars of a house currently out on trips */
export function carsOut(state: GameState, houseId: number): number {
  let n = 0;
  for (const c of state.cars) if (c.houseId === houseId) n++;
  return n;
}
