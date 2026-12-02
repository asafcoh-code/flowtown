// Traffic simulation (v4): car dispatch with door choice and variants, movement with following,
// v5.1: first-come priority at plain junctions (no stop when free), yielding roundabouts (cars circle the island on ROUNDABOUT_RING_R),
// curved motorways (cars follow motorwayPos), driveway pull-out, mall unloading bays, smooth braking and
// rounded corners, deliveries, pickup/dropoff events and slowness heat. Deferred delete: cars keep
// driving on 'removing' edges; the edges are finalised once no car path uses them. Pure sim (no rendering).
import type { Car, Destination, GameState, House } from '../types';
import { WATER } from '../types';
import {
  BRIDGE_MULT, CAR_ACCEL, CAR_BRAKE, CAR_GAP, CAR_SPEED, DEST_STOP_SEC, HEAT_DECAY, HEAT_RATE, HEAT_SLOW_FRAC,
  HOUSE_DEPART_SEC, INTERSECTION_CAPACITY, MALL_LEVELS, MOTORWAY_MULT, PLAIN_HEADWAY, PLAIN_STOP_SEC,
  ROUNDABOUT_HEADWAY, ROUNDABOUT_RING_R, ROUNDABOUT_SPEED_MULT, TURN_SPEED_MULT, VARIANT_SPEED, VARIANT_WEIGHTS,
} from '../config';
import { centerOf, idx, tileDist } from '../core/grid';
import { emit } from '../core/events';
import { motorwayCurve, motorwayPos, quadLength, roundaboutArc, roundaboutArcLength } from '../core/geom';
import {
  degree, edgeBetweenAny, finalizeRemovals, findPath, findPathToAny, getGraph, setEdgeLoad,
} from '../world/roads';
import type { RoadGraph } from '../world/roads';

const REMOVAL_CHECK_SEC = 0.25; // how often erased ('removing') edges are re-checked against car paths
const DISPATCH_COOLDOWN = 0.5;
const RETRY_SEC = 0.5;
const PATHLESS_LIMIT_SEC = 20;
const STOP_DIST = 0.4;          // stop line sits this many tiles before an intersection node / mall door
const JUNCTION_BYPASS_SEC = 12; // gridlock breaker (plain junctions only): head-of-queue wait after which capacity/headway are ignored
const ROUNDABOUT_ZONE = 0.8;    // roundabout slow-down distance before the node (tiles)
const STOP_SPEED = 0.05;        // below this speed a car counts as stopped
const TURN_ANGLE = Math.PI / 3; // direction change above 60 degrees counts as a sharp turn
const TURN_ZONE = 0.6;          // slow to the turn speed within this many tiles of the node
const CORNER_R = 0.3;           // max corner rounding radius (tiles)
const VAN = 2;
const VAN_GAP_MULT = 1.25;      // vans get extra spacing behind them
const BRAKE_FLAG_DECEL = 0.5;   // tiles/s^2 deceleration that lights brake lamps
const EPS = 1e-9;
const MAX_ADVANCE_ITERS = 8;

type Block = 'stop' | 'follow' | null;
type Control = 'plain' | 'roundabout';
interface SegEntry { id: number; t: number; variant: number; }
interface MoveResult { moved: number; blocked: Block; arrived: boolean; }
interface AnyPath { path: number[]; goalIndex: number; len: number; }
interface Pt { x: number; y: number; }
/** a junction's live state: FIFO of cars waiting at its stop lines, last entry time, cars inside */
interface Junction { queue: number[]; lastEntry: number; lastFrom: number; inside: Set<number>; }
/** a car standing at (or having reached) the stop line of junction `tile` on segment `seg` */
interface Approach { tile: number; seg: number; stillFor: number; headSince: number; seen: number; }
/** the junction a car occupies: it entered on segment `seg` (path[seg] -> tile) */
interface Inside { tile: number; seg: number; from: number; }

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
const slotsByTile = new Map<number, Set<number>>();                // mall door tile -> car ids holding a bay
const slotOf = new Map<number, number>();                          // carId -> door tile whose bay it holds
const junctions = new Map<number, Junction>();                     // junction tile -> live state
const approach = new Map<number, Approach>();                      // carId -> stop line it is waiting at
const insideAt = new Map<number, Inside>();                        // carId -> junction it occupies
const delivered = new Set<number>();                               // cars whose delivery is already counted
const retryAt = new Map<number, number>();                         // carId -> seconds until next reroute attempt
const pathless = new Map<number, number>();                        // carId -> seconds without a usable path
const departLeft = new Map<number, number>();                      // carId -> seconds left pulling out of the driveway
let removalTimer = 0;                                              // seconds since the last deferred-delete sweep
const motorLenCache = new Map<number, number>();                   // segKey -> curve length of a motorway (for removing ones)

function resetModule(): void {
  cooldowns.clear();
  slotsByTile.clear();
  slotOf.clear();
  junctions.clear();
  approach.clear();
  insideAt.clear();
  delivered.clear();
  retryAt.clear();
  pathless.clear();
  departLeft.clear();
  removalTimer = 0;
  motorLenCache.clear();
}

// ---- mall bays (strict: a car waits at the door until a bay is free) ----
function releaseSlot(carId: number): void {
  const tile = slotOf.get(carId);
  if (tile === undefined) return;
  slotOf.delete(carId);
  const set = slotsByTile.get(tile);
  if (set) {
    set.delete(carId);
    if (set.size === 0) slotsByTile.delete(tile);
  }
}

function slotCount(tile: number): number {
  return slotsByTile.get(tile)?.size ?? 0;
}

function takeSlot(carId: number, tile: number): void {
  releaseSlot(carId);
  slotOf.set(carId, tile);
  let set = slotsByTile.get(tile);
  if (!set) {
    set = new Set<number>();
    slotsByTile.set(tile, set);
  }
  set.add(carId);
}

// ---- junctions ----
function junctionOf(tile: number): Junction {
  let j = junctions.get(tile);
  if (!j) {
    j = { queue: [], lastEntry: -Infinity, lastFrom: -1, inside: new Set<number>() };
    junctions.set(tile, j);
  }
  return j;
}

/** Remove the car from the waiting queue of the stop line it is standing at (if any). */
function leaveQueue(carId: number): void {
  const a = approach.get(carId);
  if (!a) return;
  approach.delete(carId);
  const j = junctions.get(a.tile);
  if (j) {
    const k = j.queue.indexOf(carId);
    if (k >= 0) j.queue.splice(k, 1);
  }
}

function releaseInside(carId: number): void {
  const ins = insideAt.get(carId);
  if (!ins) return;
  insideAt.delete(carId);
  junctions.get(ins.tile)?.inside.delete(carId);
}

function leaveJunctions(carId: number): void {
  leaveQueue(carId);
  releaseInside(carId);
}

/** Free the junction once the car is more than STOP_DIST past its node. */
function checkRelease(car: Car, L: number): void {
  const ins = insideAt.get(car.id);
  if (!ins) return;
  if (car.seg > ins.seg + 1 || (car.seg === ins.seg + 1 && car.t * L > STOP_DIST)) releaseInside(car.id);
}

/** true if the car already holds junction `tile` on segment `seg` (it has been admitted and not yet cleared) */
function admittedTo(car: Car, tile: number, seg: number): boolean {
  const ins = insideAt.get(car.id);
  return ins !== undefined && ins.tile === tile && ins.seg === seg;
}

function forgetCar(carId: number): void {
  releaseSlot(carId);
  leaveJunctions(carId);
  delivered.delete(carId);
  retryAt.delete(carId);
  pathless.delete(carId);
  departLeft.delete(carId);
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

/** Junction control at a node: plain all-way stop, roundabout, or null (no control). Mall doors and houses are never junctions. */
function controlAt(f: Frame, tile: number): Control | null {
  if (f.houseTiles.has(tile) || f.doorDest.has(tile)) return null;
  let d = f.deg.get(tile);
  if (d === undefined) {
    d = degree(f.state, tile);
    f.deg.set(tile, d);
  }
  // a built roundabout always behaves (and is driven) as a roundabout, even if erasing left it with < 3 roads:
  // otherwise cars would cut straight across the drawn island
  if (f.state.roads.specials?.[String(tile)] === 'roundabout') return 'roundabout';
  if (d < 3) return null;
  return 'plain';
}

/** Unloading bays of a mall door at its current level. */
function baysOf(dest: Destination): number {
  const lvl = Math.min(MALL_LEVELS.length, Math.max(1, dest.level));
  return MALL_LEVELS[lvl - 1].bays;
}

/** Bay capacity of a mall door for this car, or -1 if the node is not a mall door bay. */
function doorCapAt(f: Frame, car: Car, tile: number): number {
  const dest = f.doorDest.get(tile);
  return dest && car.phase === 'toDest' ? baysOf(dest) : -1;
}

/** kind of the edge a-b, removing edges included (cars still drive on them); 'road' if none */
function edgeKind(f: Frame, a: number, b: number): string {
  return edgeBetweenAny(f.state, a, b)?.kind ?? 'road';
}

/** Driven length of the edge a-b in tile units (motorways: curve length, same as the graph's Neighbor.len;
 *  roads: straight). Removing edges are not in the graph, so they are measured here (cached per edge). */
function segLen(f: Frame, a: number, b: number): number {
  const nb = f.graph.adj.get(a);
  if (nb) {
    for (const n of nb) if (n.to === b) return n.len;
  }
  const e = edgeBetweenAny(f.state, a, b);
  if (e && e.kind === 'motorway') {
    const key = segKey(Math.min(a, b), Math.max(a, b), f.n);
    let L = motorLenCache.get(key);
    if (L === undefined) {
      const c = motorwayCurve(a, b, f.w);
      L = quadLength(c.p0, c.c, c.p1);
      motorLenCache.set(key, L);
    }
    return L;
  }
  return tileDist(a, b, f.w);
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
      const L2 = segLen(f, B, C);
      return Math.max(0, (L - car.t * L) + back.t * L2 - gapBehind(back));
    }
  }
  return Infinity;
}

/** v5.1: may a car arriving from tile `from` enter plain junction j now? No stop needed when the junction is free.
 *  Cars following each other from the same approach never conflict; a car from another approach waits until the
 *  junction is clear and PLAIN_HEADWAY has passed since the last car from a different approach entered. */
function plainFree(j: Junction, from: number, now: number): boolean {
  for (const id of j.inside) if (insideAt.get(id)?.from !== from) return false;
  return j.lastFrom === from || now - j.lastEntry >= PLAIN_HEADWAY;
}

/**
 * v5.1: a car on the segment leading into junction B (from A, on segment seg) asks to enter. It joins the junction's
 * first-come-first-served queue the first time it asks, and is admitted as soon as it is first in line and the
 * junction rules allow — usually long before the stop line, so a car with a free junction keeps its speed.
 *  plain:      plainFree (gridlock breaker: after JUNCTION_BYPASS_SEC at the head of the queue, admitted anyway)
 *  roundabout: fewer than INTERSECTION_CAPACITY.roundabout inside and ROUNDABOUT_HEADWAY since last entry
 */
function requestEntry(car: Car, A: number, B: number, seg: number, kind: Control, now: number): boolean {
  // one junction at a time: a car still clearing the previous junction asks for the next one only once it is out
  const held = insideAt.get(car.id);
  if (held && held.tile !== B) return false;
  let rec = approach.get(car.id);
  if (!rec || rec.tile !== B || rec.seg !== seg) {
    leaveQueue(car.id);
    rec = { tile: B, seg, stillFor: 0, headSince: -1, seen: now };
    approach.set(car.id, rec);
    junctionOf(B).queue.push(car.id);
  }
  rec.seen = now;
  const j = junctionOf(B);
  // drop stale queue heads (a car that rerouted or vanished keeps no claim on the junction)
  while (j.queue.length > 0 && j.queue[0] !== car.id) {
    const h = approach.get(j.queue[0]);
    if (h && h.tile === B && now - h.seen <= 0.25) break;
    if (h && h.tile === B) approach.delete(j.queue[0]);
    j.queue.shift();
  }
  if (j.queue[0] !== car.id) {
    rec.headSince = -1;
    return false;
  }
  if (rec.headSince < 0) rec.headSince = now;

  const ok = kind === 'plain'
    ? plainFree(j, A, now) || now - rec.headSince >= JUNCTION_BYPASS_SEC
    : j.inside.size < INTERSECTION_CAPACITY.roundabout && now - j.lastEntry >= ROUNDABOUT_HEADWAY;
  if (!ok) return false;

  leaveQueue(car.id);
  j.inside.add(car.id);
  insideAt.set(car.id, { tile: B, seg, from: A });
  j.lastEntry = now;
  j.lastFrom = A;
  return true;
}

/** Roundabout predicted open for a car `dLine` tiles from its stop line (used for early braking only). */
function roundaboutOpen(tile: number, car: Car, dLine: number, now: number): boolean {
  const j = junctions.get(tile);
  if (!j) return true;
  if (j.queue.length > 0 && j.queue[0] !== car.id) return false;
  if (j.inside.size >= INTERSECTION_CAPACITY.roundabout) return false;
  const eta = now + dLine / Math.max(car.v, 0.5);
  return eta - j.lastEntry >= ROUNDABOUT_HEADWAY;
}

/** v5.1: plain junction predicted free for this car (used for braking only) */
function plainOpen(tile: number, car: Car, from: number, now: number): boolean {
  const j = junctions.get(tile);
  if (!j) return true;
  if (j.queue.length > 0 && j.queue[0] !== car.id) return false;
  return plainFree(j, from, now);
}

/** Advance the car by up to `want` tiles, respecting followers, stop lines, junctions and mall bays. */
function advance(f: Frame, car: Car, want: number): MoveResult {
  const w = f.w;
  const path = car.path;
  const now = f.state.time.t;
  const res: MoveResult = { moved: 0, blocked: null, arrived: false };
  let dist = want;
  // always evaluate at least once so a stationary car still reports being blocked
  for (let iter = 0; iter < MAX_ADVANCE_ITERS && (dist > EPS || iter === 0); iter++) {
    const seg = car.seg;
    if (seg < 0 || seg > path.length - 2) break;
    const A = path[seg];
    const B = path[seg + 1];
    const L = segLen(f, A, B);
    if (!(L > 0)) break;
    checkRelease(car, L);

    const pos = car.t * L;
    const lastSeg = seg + 1 === path.length - 1;
    let room = Infinity;
    let why: Block = null;

    // mall door bay (strict)
    const cap = doorCapAt(f, car, B);
    if (cap >= 0) {
      const zone = L - STOP_DIST;
      if (pos < zone - EPS) {
        room = zone - pos;
      } else if (slotOf.get(car.id) !== B) {
        if (slotCount(B) < cap) {
          takeSlot(car.id, B);
        } else {
          room = 0;
          why = 'stop';
        }
      }
    }

    // junction: priority by arrival; a car only stops at the line when another car has the junction
    const kind = lastSeg ? null : controlAt(f, B);
    if (kind && !admittedTo(car, B, seg) && !requestEntry(car, A, B, seg, kind, now)) {
      const zone = L - STOP_DIST;
      if (pos < zone - EPS) {
        room = Math.min(room, zone - pos);
      } else {
        room = 0;
        why = 'stop';
      }
    }

    const fr = followRoom(f, car, A, B, L);
    if (fr < room) {
      room = fr;
      why = 'follow';
    }

    if (room <= EPS) {
      res.blocked = why;
      break;
    }

    const step = Math.min(dist, room);
    dist -= step;
    res.moved += step;
    const pos2 = pos + step;
    if (pos2 >= L - EPS) {
      car.seg = seg + 1;
      if (car.seg >= path.length - 1) {
        // arrived at the final node: park on the last segment at t=1
        car.seg = path.length - 2;
        car.t = 1;
        res.arrived = true;
        break;
      }
      const L2 = tileDist(path[car.seg], path[car.seg + 1], w);
      car.t = Math.min(1, Math.max(0, pos2 - L) / L2);
    } else {
      car.t = pos2 / L;
    }
  }
  return res;
}

/** Target speed for this frame: cruise, limited by stops ahead (sqrt(2*b*d)) and sharp turns. */
function targetSpeed(f: Frame, car: Car, cruise: number, A: number, B: number, L: number, lastSeg: boolean): number {
  const now = f.state.time.t;
  const pos = car.t * L;
  let vt = cruise;

  let dStop = followRoom(f, car, A, B, L);
  const cap = doorCapAt(f, car, B);
  if (cap >= 0 && slotOf.get(car.id) !== B && slotCount(B) >= cap) {
    dStop = Math.min(dStop, Math.max(0, L - STOP_DIST - pos));
  }

  const kind = lastSeg ? null : controlAt(f, B);
  void ROUNDABOUT_ZONE; void ROUNDABOUT_SPEED_MULT; // v5.1: cars keep their speed around a roundabout
  if (kind && !admittedTo(car, B, car.seg)) {
    const dLine = Math.max(0, L - STOP_DIST - pos);
    const open = kind === 'plain' ? plainOpen(B, car, A, now) : roundaboutOpen(B, car, dLine, now);
    if (!open) dStop = Math.min(dStop, dLine);
  }
  vt = Math.min(vt, Math.sqrt(2 * CAR_BRAKE * Math.max(0, dStop)));

  if (kind !== 'roundabout' && turnsAt(f, car.path, car.seg)) {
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

/** Ring point for a car passing roundabout node N between prev and next (s 0..1 across the ring part). */
function ringPos(f: Frame, car: Car, N: number, prev: number, next: number, s: number): void {
  const c = centerOf(N, f.w);
  const p = centerOf(prev, f.w);
  const q = centerOf(next, f.w);
  const fromAngle = Math.atan2(p.y - c.y, p.x - c.x);
  const toAngle = Math.atan2(q.y - c.y, q.x - c.x);
  const r = roundaboutArc(c.x, c.y, fromAngle, toAngle, Math.min(1, Math.max(0, s)));
  car.x = r.x;
  car.y = r.y;
  car.angle = r.angle;
}

/** Roundabout circulation: within the last ROUNDABOUT_RING_R of the incoming segment and the first
 *  ROUNDABOUT_RING_R of the outgoing one, the drawn car follows the ring (never crosses the island).
 *  Returns false when the car is not in such a zone (or a motorway ends at the roundabout: plain drawing). */
function roundaboutDraw(f: Frame, car: Car, A: number, B: number, L: number, pos: number): boolean {
  const path = car.path;
  const seg = car.seg;
  const R = ROUNDABOUT_RING_R;
  if (edgeKind(f, A, B) !== 'road') return false;
  // approaching the roundabout at B: last R of this segment, then the ring up to s = 0.5
  if (seg + 2 <= path.length - 1 && pos > L - R && controlAt(f, B) === 'roundabout') {
    const C = path[seg + 2];
    if (edgeKind(f, B, C) === 'road') {
      ringPos(f, car, B, A, C, (pos - (L - R)) / (2 * R));
      return true;
    }
  }
  // leaving the roundabout at A: first R of this segment, from s = 0.5 to s = 1
  if (seg >= 1 && pos < R && controlAt(f, A) === 'roundabout') {
    const P = path[seg - 1];
    if (edgeKind(f, P, A) === 'road') {
      ringPos(f, car, A, P, B, 0.5 + pos / (2 * R));
      return true;
    }
  }
  return false;
}

/** v5.1: logical-to-drawn speed factor while the car is on a roundabout ring (2R logical tiles = the arc). */
function ringFactor(f: Frame, car: Car, A: number, B: number, L: number): number {
  const path = car.path, seg = car.seg, R = ROUNDABOUT_RING_R, pos = car.t * L;
  if (edgeKind(f, A, B) !== 'road') return 1;
  let N = -1, P = -1, Q = -1;
  if (seg + 2 <= path.length - 1 && pos >= L - R - EPS && controlAt(f, B) === 'roundabout' && edgeKind(f, B, path[seg + 2]) === 'road') {
    N = B; P = A; Q = path[seg + 2];
  } else if (seg >= 1 && pos < R && controlAt(f, A) === 'roundabout' && edgeKind(f, path[seg - 1], A) === 'road') {
    N = A; P = path[seg - 1]; Q = B;
  }
  if (N < 0) return 1;
  const c = centerOf(N, f.w), p = centerOf(P, f.w), q = centerOf(Q, f.w);
  const arc = roundaboutArcLength(Math.atan2(p.y - c.y, p.x - c.x), Math.atan2(q.y - c.y, q.x - c.x));
  return arc > 1e-6 ? Math.min(1, (2 * R) / arc) : 1;
}

/** Drawn position: motorways follow their curve; straight between nodes, quadratic-rounded near interior
 *  nodes (not next to motorways), roundabouts drawn on the ring. Logical (seg, t) unchanged. */
function setPos(f: Frame, car: Car): void {
  const w = f.w;
  const path = car.path;
  const seg = car.seg;
  const A = path[seg];
  const B = path[seg + 1];
  if (A === undefined || B === undefined) return;
  const a = centerOf(A, w);
  const b = centerOf(B, w);
  const L = segLen(f, A, B);
  if (!(L > 0)) {
    car.x = a.x;
    car.y = a.y;
    return;
  }
  if (edgeKind(f, A, B) === 'motorway') {
    const m = motorwayPos(A, B, w, car.t);
    car.x = m.x;
    car.y = m.y;
    car.angle = m.angle;
    return;
  }
  if (roundaboutDraw(f, car, A, B, L, car.t * L)) return;

  const dir = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const pos = car.t * L;

  // no corner rounding where a motorway meets the road: ramps land on the endpoint square
  if (seg >= 1 && edgeKind(f, path[seg - 1], A) !== 'motorway') {
    const P = centerOf(path[seg - 1], w);
    const Lp = Math.hypot(a.x - P.x, a.y - P.y);
    const r = Math.min(CORNER_R, Lp / 2, L / 2);
    if (Lp > 0 && r > 0 && pos < r) {
      placeOnCorner(car, a, { x: (a.x - P.x) / Lp, y: (a.y - P.y) / Lp }, dir, r, pos);
      return;
    }
  }
  if (seg + 2 <= path.length - 1 && edgeKind(f, B, path[seg + 2]) !== 'motorway') {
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
  const L = segLen(f, A, B);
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
  if (A === undefined) return false;

  let goalIndex = 0;
  if (B === undefined) {
    // parked on a single node (e.g. waiting at a mall door for a route home)
    const p = pathToAny(f, A, goals);
    if (!p || p.path.length < 2) return false;
    car.path = p.path;
    car.seg = 0;
    car.t = 0;
    goalIndex = p.goalIndex;
  } else if (edgeBetweenAny(state, A, B)) {
    const rest = pathToAny(f, B, goals);
    if (!rest) return false;
    releaseSlot(car.id);
    leaveJunctions(car.id);
    car.path = [A, ...rest.path];
    car.seg = 0; // t is kept
    goalIndex = rest.goalIndex;
  } else {
    // restart from the nearer end of the vanished segment — but never from a roundabout centre (cars would be
    // drawn crossing the island); prefer the other end in that case
    const isRb = (n: number) => state.roads.specials[String(n)] === 'roundabout';
    const order = car.t < 0.5 ? [A, B] : [B, A];
    const cands = [...order.filter((n) => !isRb(n)), ...order.filter((n) => isRb(n))];
    let p: AnyPath | null = null;
    for (const c of cands) { p = pathToAny(f, c, goals); if (p && p.path.length >= 2) break; p = null; }
    if (!p) return false;
    releaseSlot(car.id);
    leaveJunctions(car.id);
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

/** true if every step of the car's remaining path (current segment onward) still has an edge (removing edges count) */
function remainingPathExists(f: Frame, car: Car): boolean {
  if (car.path.length < 2) return false;
  for (let i = Math.max(0, car.seg); i <= car.path.length - 2; i++) {
    if (!edgeBetweenAny(f.state, car.path[i], car.path[i + 1])) return false;
  }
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
    // deferred delete: a trip already planned over erased-but-draining edges simply finishes it
    if (remainingPathExists(f, car)) {
      car.roadRev = state.roads.rev;
      retryAt.delete(car.id);
      pathless.delete(car.id);
      continue;
    }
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
    // driveway pull-out: the car sits at its house (not in the segment list, so it blocks nobody) for HOUSE_DEPART_SEC
    departLeft.set(car.id, HOUSE_DEPART_SEC);
    dest.assigned++;
    f.out.set(chosen.house.id, (f.out.get(chosen.house.id) ?? 0) + 1);
  }
}

/** Sorted per-segment occupancy snapshot used for following and spacing. */
function buildSegs(f: Frame): void {
  f.segs.clear();
  for (const car of f.state.cars) {
    if (car.path.length < 2 || car.seg < 0 || car.seg > car.path.length - 2) continue;
    // a car unloading at a mall sits in a parking bay beside the lane: it must not block followers,
    // otherwise a multi-bay door can only ever serve one car at a time (v2 bug)
    if (car.phase === 'atDest') continue;
    if (departLeft.has(car.id)) continue; // still pulling out of the driveway
    addSegEntry(f, segKey(car.path[car.seg], car.path[car.seg + 1], f.n), { id: car.id, t: car.t, variant: car.variant ?? 0 });
  }
  for (const list of f.segs.values()) list.sort((p, q) => q.t - p.t);
}

/** Edge load for congestion-aware routing: cars currently on each road edge. */
function publishEdgeLoad(state: GameState): void {
  const load = new Map<number, number>();
  for (const car of state.cars) {
    if (car.path.length < 2 || car.seg < 0 || car.seg > car.path.length - 2) continue;
    const e = edgeBetweenAny(state, car.path[car.seg], car.path[car.seg + 1]);
    if (e) load.set(e.id, (load.get(e.id) ?? 0) + 1);
  }
  setEdgeLoad(state, load);
}

/** Movement, arrivals, deliveries, junction queueing, pickup/dropoff events and heat. */
function passC(f: Frame, dt: number): void {
  const state = f.state;
  for (const car of state.cars) {
    if (f.dead.has(car.id)) continue;
    car.tripTime += dt;

    // driveway pull-out: stays put at the house, v = 0, then starts driving
    const left = departLeft.get(car.id);
    if (left !== undefined) {
      if (left > dt) {
        departLeft.set(car.id, left - dt);
        car.v = 0;
        car.braking = false;
        setPos(f, car);
        continue;
      }
      departLeft.delete(car.id);
    }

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
          const door = dest.doors[car.doorIdx] ?? dest.doors[0];
          emit({ type: 'pickup', destId: dest.id, carId: car.id, color: car.color, x: door.x + 0.5, y: door.y + 0.5 });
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
        // v4.0 fix: no route home right now (its road was erased). The shopper is already picked up, so the car is
        // no longer "on the way" to the mall: free the bay, switch to toHome and wait at the door until passA
        // (tryReroute) finds a route home.
        releaseSlot(car.id);
        car.path = [doorTileAt(f, dest, car.doorIdx)];
        car.seg = 0;
        car.t = 0;
        car.v = 0;
        car.timer = 0;
        car.braking = false;
        car.phase = 'toHome';
        car.roadRev = -1; // force a reroute attempt
        continue;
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
    const L = segLen(f, A, B);
    const lastSeg = car.seg + 1 === car.path.length - 1;
    const cruise = speedLimit(f, A, B) * VARIANT_SPEED[car.variant ?? 0];
    const vPrev = car.v;
    const vt = targetSpeed(f, car, cruise, A, B, L, lastSeg);
    car.v = car.v < vt ? Math.min(vt, car.v + CAR_ACCEL * dt) : Math.max(vt, car.v - CAR_BRAKE * dt);
    const want = car.v * dt * ringFactor(f, car, A, B, L);
    const res = advance(f, car, want);

    if (res.arrived) {
      car.braking = false;
      if (car.phase === 'toDest') {
        // keep the bay slot on the door through the whole atDest stop
        car.phase = 'atDest';
        car.timer = DEST_STOP_SEC;
        car.v = 0;
        setPos(f, car);
      } else {
        releaseSlot(car.id);
        const home = f.houses.get(car.houseId);
        if (home) emit({ type: 'dropoff', houseId: home.id, color: car.color, x: home.x + 0.5, y: home.y + 0.5 });
        const avg = state.stats.avgTrip;
        state.stats.avgTrip = avg === 0 ? car.tripTime : avg * 0.9 + car.tripTime * 0.1;
        kill(f, car);
      }
      continue;
    }

    if (res.moved < want - EPS) car.v = dt > 0 ? (res.moved / dt) * (want > EPS ? (car.v * dt) / want : 1) : 0;
    const decel = dt > 0 ? (vPrev - car.v) / dt : 0;

    // time spent standing at a junction stop line (plain junctions need PLAIN_STOP_SEC of it)
    const rec = approach.get(car.id);
    if (rec && car.v < STOP_SPEED) rec.stillFor += dt;

    // congestion heat: slow cars heat the node nearest them
    if (car.v < HEAT_SLOW_FRAC * cruise) {
      addHeat(state, car.t < 0.5 ? A : B, HEAT_RATE * (1 - car.v / cruise) * dt);
    }

    if (res.blocked) car.waitTime += dt;
    car.braking = decel > BRAKE_FLAG_DECEL || (res.blocked !== null && car.v < STOP_SPEED);
    setPos(f, car);
  }
}

/** Drop junction / bay bookkeeping for cars that no longer exist (safety net). */
function pruneBookkeeping(state: GameState): void {
  const live = new Set<number>();
  for (const c of state.cars) live.add(c.id);
  for (const id of [...approach.keys()]) if (!live.has(id)) leaveQueue(id);
  for (const id of [...insideAt.keys()]) if (!live.has(id)) releaseInside(id);
  for (const id of [...slotOf.keys()]) if (!live.has(id)) releaseSlot(id);
  for (const id of [...departLeft.keys()]) if (!live.has(id)) departLeft.delete(id);
  for (const j of junctions.values()) {
    if (j.queue.some((id) => !live.has(id))) j.queue = j.queue.filter((id) => live.has(id));
    for (const id of [...j.inside]) if (!live.has(id)) j.inside.delete(id);
  }
}

// ---- public API ----

/** Advance all cars by dt simulated seconds: dispatch, movement, junction queueing, delivery, heat. */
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
  pruneBookkeeping(state);

  for (const car of state.cars) {
    f.out.set(car.houseId, (f.out.get(car.houseId) ?? 0) + 1);
  }
  buildSegs(f);
  dispatch(f, dt);
  publishEdgeLoad(state);

  passC(f, dt);
  compact(state, f);

  // deferred delete: every REMOVAL_CHECK_SEC, keep erased edges that any remaining car path still uses
  removalTimer += dt;
  if (removalTimer >= REMOVAL_CHECK_SEC) {
    removalTimer = 0;
    const inUse = new Set<number>();
    for (const car of state.cars) {
      if (car.phase === 'atDest' || car.path.length < 2) continue;
      for (let i = Math.max(0, car.seg); i <= car.path.length - 2; i++) {
        const e = edgeBetweenAny(state, car.path[i], car.path[i + 1]);
        if (e) inUse.add(e.id);
      }
    }
    finalizeRemovals(state, inUse);
  }
}

/** number of cars of a house currently out on trips */
export function carsOut(state: GameState, houseId: number): number {
  let n = 0;
  for (const c of state.cars) if (c.houseId === houseId) n++;
  return n;
}
