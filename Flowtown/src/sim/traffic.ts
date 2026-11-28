// Traffic simulation: car dispatch, movement with following and intersection slots,
// deliveries and congestion heat. Pure sim (no rendering).
import type { Car, Destination, GameState, House } from '../types';
import { WATER } from '../types';
import { BRIDGE_MULT, CAR_ACCEL, CAR_GAP, CAR_SPEED, DEST_STOP_SEC, HEAT_DECAY, INTERSECTION_CAPACITY, MOTORWAY_MULT } from '../config';
import { centerOf, idx, tileDist } from '../core/grid';
import { emit } from '../core/events';
import { degree, edgeBetween, findPath, getGraph } from '../world/roads';
import type { RoadGraph } from '../world/roads';

const DISPATCH_COOLDOWN = 0.5;
const RETRY_SEC = 0.5;
const PATHLESS_LIMIT_SEC = 20;
const STOP_DIST = 0.4;          // stop line sits this many tiles before an intersection node
const STOP_BYPASS_SEC = 8;      // gridlock breaker: after this long waiting, a car ignores capacity
const EPS = 1e-9;
const MAX_ADVANCE_ITERS = 8;

type Block = 'stop' | 'follow' | null;
interface SegEntry { id: number; t: number; }
interface MoveResult { moved: number; blocked: Block; blockTile: number; arrived: boolean; }

interface Frame {
  state: GameState;
  w: number;
  n: number;                        // tile count (for segment keys)
  graph: RoadGraph;
  houses: Map<number, House>;
  dests: Map<number, Destination>;
  houseTiles: Set<number>;
  doorTiles: Set<number>;
  out: Map<number, number>;         // houseId -> cars currently out (kept current during the frame)
  deg: Map<number, number>;         // tile -> degree cache
  segs: Map<number, SegEntry[]>;    // directed segment key -> cars on it, sorted by t desc (front first)
  dead: Set<number>;                // car ids to remove when the current pass finishes
}

// ---- module state (cleared whenever a different GameState object is passed) ----
let lastState: GameState | null = null;
const cooldowns = new Map<number, number>();                       // destId -> seconds until next dispatch attempt
const slotsByTile = new Map<number, Set<number>>();                // intersection tile -> car ids holding a slot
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

// ---- slots ----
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

/** Release the slot once the car is more than STOP_DIST past the intersection node. */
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
  if (f.houseTiles.has(tile) || f.doorTiles.has(tile)) return false;
  let d = f.deg.get(tile);
  if (d === undefined) {
    d = degree(f.state, tile);
    f.deg.set(tile, d);
  }
  return d >= 3;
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

function doorTile(f: Frame, d: Destination): number {
  return idx(d.door.x, d.door.y, f.w);
}

/** Distance room on the current segment before the car must stop because of the car ahead. */
function followRoom(f: Frame, car: Car, A: number, B: number, L: number): number {
  const list = f.segs.get(segKey(A, B, f.n));
  if (list && list.length > 0) {
    const my = list.findIndex((e) => e.id === car.id);
    if (my > 0) {
      return Math.max(0, (list[my - 1].t - car.t) * L - CAR_GAP);
    }
    if (my === -1) {
      // car entered this segment during this frame and is not in the snapshot
      let lead: SegEntry | null = null;
      for (const e of list) {
        if (e.t >= car.t) lead = e;
        else break;
      }
      if (lead) return Math.max(0, (lead.t - car.t) * L - CAR_GAP);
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
      return Math.max(0, (L - car.t * L) + back.t * L2 - CAR_GAP);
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
  for (let iter = 0; iter < MAX_ADVANCE_ITERS && dist > EPS; iter++) {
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

    if (!lastSeg && isIntersection(f, B)) {
      const zone = L - STOP_DIST;
      if (pos < zone - EPS) {
        room = zone - pos;
      } else {
        const held = slotOf.get(car.id);
        if (!held || held.tile !== B) {
          const waited = stopWait.get(car.id) ?? 0;
          if (slotCount(B) < capacityOf(f.state, B) || waited >= STOP_BYPASS_SEC) {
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

function setPos(f: Frame, car: Car, dt: number): void {
  const w = f.w;
  const A = car.path[car.seg];
  const B = car.path[car.seg + 1];
  if (A === undefined || B === undefined) return;
  const a = centerOf(A, w);
  const b = centerOf(B, w);
  car.x = a.x + (b.x - a.x) * car.t;
  car.y = a.y + (b.y - a.y) * car.t;
  const target = Math.atan2(b.y - a.y, b.x - a.x);
  const diff = Math.atan2(Math.sin(target - car.angle), Math.cos(target - car.angle));
  car.angle += diff * Math.min(1, dt * 10);
}

// ---- reroute ----
function tryReroute(f: Frame, car: Car, house: House, dest: Destination): boolean {
  const state = f.state;
  const goal = car.phase === 'toHome' ? houseTile(f, house) : doorTile(f, dest);
  const A = car.path[car.seg];
  const B = car.path[car.seg + 1];
  if (A === undefined || B === undefined) return false;

  if (edgeBetween(state, A, B)) {
    const rest = findPath(state, B, goal);
    if (!rest || rest.length < 1) return false;
    releaseSlot(car.id);
    car.path = [A, ...rest];
    car.seg = 0; // t is kept
  } else {
    const snap = car.t < 0.5 ? A : B;
    const p = findPath(state, snap, goal);
    if (!p || p.length < 2) return false;
    releaseSlot(car.id);
    car.path = p;
    car.seg = 0;
    car.t = 0;
  }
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
  const w = f.w;
  for (const dest of state.destinations) {
    const cd = cooldowns.get(dest.id) ?? 0;
    if (cd > 0) {
      cooldowns.set(dest.id, cd - dt);
      continue;
    }
    if (dest.pins - dest.assigned <= 0) continue;
    cooldowns.set(dest.id, DISPATCH_COOLDOWN);

    const goal = doorTile(f, dest);
    let best: { house: House; path: number[]; len: number } | null = null;
    for (const house of state.houses) {
      if (house.color !== dest.color) continue;
      if ((f.out.get(house.id) ?? 0) >= house.cars) continue;
      const path = findPath(state, houseTile(f, house), goal);
      if (!path || path.length < 2) continue;
      const len = pathLength(path, w);
      if (!best || len < best.len) best = { house, path, len };
    }
    if (!best) continue;

    const chosen: { house: House; path: number[] } = best;
    const a = centerOf(chosen.path[0], w);
    const b = centerOf(chosen.path[1], w);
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
    };
    state.cars.push(car);
    dest.assigned++;
    f.out.set(chosen.house.id, (f.out.get(chosen.house.id) ?? 0) + 1);
  }
}

/** Sorted per-segment occupancy snapshot used for following and spacing. */
function buildSegs(f: Frame): void {
  f.segs.clear();
  for (const car of f.state.cars) {
    if (car.path.length < 2 || car.seg < 0 || car.seg > car.path.length - 2) continue;
    const key = segKey(car.path[car.seg], car.path[car.seg + 1], f.n);
    let list = f.segs.get(key);
    if (!list) {
      list = [];
      f.segs.set(key, list);
    }
    list.push({ id: car.id, t: car.t });
  }
  for (const list of f.segs.values()) list.sort((p, q) => q.t - p.t);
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
        const p = findPath(state, doorTile(f, dest), houseTile(f, house));
        if (p && p.length >= 2) {
          car.path = p;
          car.seg = 0;
          car.t = 0;
          car.v = 0;
          car.timer = 0;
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
      continue;
    }
    if (car.roadRev !== state.roads.rev) {
      // no path right now: wait in place
      car.v = 0;
      continue;
    }

    const A = car.path[car.seg];
    const B = car.path[car.seg + 1];
    const vmax = speedLimit(f, A, B);
    car.v = car.v < vmax ? Math.min(vmax, car.v + CAR_ACCEL * dt) : Math.max(vmax, car.v - 2 * CAR_ACCEL * dt);
    const want = car.v * dt;
    const res = advance(f, car, want);

    if (res.arrived) {
      releaseSlot(car.id);
      stopWait.delete(car.id);
      if (car.phase === 'toDest') {
        car.phase = 'atDest';
        car.timer = DEST_STOP_SEC;
        car.v = 0;
        setPos(f, car, dt);
      } else {
        const avg = state.stats.avgTrip;
        state.stats.avgTrip = avg === 0 ? car.tripTime : avg * 0.9 + car.tripTime * 0.1;
        kill(f, car);
      }
      continue;
    }

    if (res.moved < want - EPS) car.v = dt > 0 ? res.moved / dt : 0;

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
    setPos(f, car, dt);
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
    doorTiles: new Set(),
    out: new Map(),
    deg: new Map(),
    segs: new Map(),
    dead: new Set(),
  };
  for (const h of state.houses) {
    f.houses.set(h.id, h);
    f.houseTiles.add(houseTile(f, h));
  }
  for (const d of state.destinations) {
    f.dests.set(d.id, d);
    f.doorTiles.add(doorTile(f, d));
  }
  for (const k of cooldowns.keys()) {
    if (!f.dests.has(k)) cooldowns.delete(k);
  }

  passA(f, dt);
  compact(state, f);

  for (const car of state.cars) {
    f.out.set(car.houseId, (f.out.get(car.houseId) ?? 0) + 1);
  }
  dispatch(f, dt);

  buildSegs(f);
  passC(f, dt);
  compact(state, f);
}

/** number of cars of a house currently out on trips */
export function carsOut(state: GameState, houseId: number): number {
  let n = 0;
  for (const c of state.cars) if (c.houseId === houseId) n++;
  return n;
}
