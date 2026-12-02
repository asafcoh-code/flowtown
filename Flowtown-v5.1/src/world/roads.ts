// OWNER: worker "roads". Keep exported signatures EXACTLY.
import { HILL, WATER } from '../types';
import type { ActionResult, Bounds, GameState, InventoryKey, RoadEdge, SpecialKind } from '../types';
import { CONGESTION_COST, INTERSECTION_COST, MOTORWAY_MULT } from '../config';
import { idx, isAdjacent8, isDiagonal, posOf, tileDist } from '../core/grid';
import { emit } from '../core/events';
import { motorwayCurve, quadLength } from '../core/geom';

export interface Neighbor { to: number; edge: RoadEdge; len: number; }
export interface RoadGraph {
  rev: number;
  adj: Map<number, Neighbor[]>;
}

interface Terminals {
  houses: Set<number>;
  doors: Set<number>;
  /** house tiles + door tiles */
  terminal: Set<number>;
  /** every footprint tile of every destination (doors included) */
  footprint: Set<number>;
  /** door tile -> footprint tiles of its own destination (its own doors included) */
  doorFoot: Map<number, Set<number>>;
}

interface Cache {
  rev: number;
  edges: RoadEdge[];
  houses: unknown;
  dests: unknown;
  bounds: string;
  graph: RoadGraph;
  term: Terminals;
}

const cacheByState = new WeakMap<GameState, Cache>();

const SPECIAL_KEY: Record<SpecialKind, InventoryKey> = { roundabout: 'roundabouts' };

const OUTSIDE_CITY = 'Outside the city limits';

const fail = (reason: string): ActionResult => ({ ok: false, reason });

const boundsKey = (b: Bounds): string => `${b.x0},${b.y0},${b.x1},${b.y1}`;

/** Builds (or returns cached) adjacency + terminal data. Valid while rev, array identities and bounds match. */
function cacheOf(state: GameState): Cache {
  const bkey = boundsKey(state.bounds);
  const c = cacheByState.get(state);
  if (c && c.rev === state.roads.rev && c.edges === state.roads.edges &&
      c.houses === state.houses && c.dests === state.destinations && c.bounds === bkey) return c;

  const w = state.terrain.width, h = state.terrain.height;
  const adj = new Map<number, Neighbor[]>();
  const push = (t: number, n: Neighbor): void => {
    const list = adj.get(t);
    if (list) list.push(n); else adj.set(t, [n]);
  };
  for (const e of state.roads.edges) {
    if (e.removing) continue; // v4: removing edges are invisible to pathfinding and degree
    let len: number;
    if (e.kind === 'motorway') {
      const curve = motorwayCurve(e.a, e.b, w);
      len = quadLength(curve.p0, curve.c, curve.p1); // v4: motorway length = curve length
    } else {
      len = tileDist(e.a, e.b, w);
    }
    push(e.a, { to: e.b, edge: e, len });
    push(e.b, { to: e.a, edge: e, len });
  }

  const houses = new Set<number>();
  for (const hs of state.houses) houses.add(idx(hs.x, hs.y, w));

  const doors = new Set<number>();
  const footprint = new Set<number>();
  const doorFoot = new Map<number, Set<number>>();
  for (const d of state.destinations) {
    const own = new Set<number>();
    for (let dy = 0; dy < d.h; dy++) {
      for (let dx = 0; dx < d.w; dx++) {
        const x = d.x + dx, y = d.y + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        own.add(idx(x, y, w));
      }
    }
    const doorTiles: number[] = [];
    for (const p of d.doors) {
      if (p.x < 0 || p.y < 0 || p.x >= w || p.y >= h) continue;
      const t = idx(p.x, p.y, w);
      doorTiles.push(t);
      own.add(t);
    }
    for (const t of own) footprint.add(t);
    for (const t of doorTiles) {
      doors.add(t);
      doorFoot.set(t, own);
    }
  }
  const terminal = new Set<number>([...houses, ...doors]);

  const fresh: Cache = {
    rev: state.roads.rev,
    edges: state.roads.edges,
    houses: state.houses,
    dests: state.destinations,
    bounds: bkey,
    graph: { rev: state.roads.rev, adj },
    term: { houses, doors, terminal, footprint, doorFoot },
  };
  cacheByState.set(state, fresh);
  return fresh;
}

const inRange = (t: number, total: number): boolean => Number.isInteger(t) && t >= 0 && t < total;

/** true if tile t lies inside state.bounds (x0<=x<x1, y0<=y<y1) */
function inCity(state: GameState, t: number): boolean {
  const w = state.terrain.width;
  const x = t % w, y = Math.floor(t / w);
  const b = state.bounds;
  return x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;
}

/** endpoint rule: in map bounds AND inside city bounds AND (not in any footprint OR is a door) */
function validEnd(state: GameState, c: Cache, t: number, total: number): boolean {
  if (!inRange(t, total) || !inCity(state, t)) return false;
  if (c.term.doors.has(t)) return true;
  return !c.term.footprint.has(t);
}

/** true if an edge a-b would touch a door and its other end lies in that destination's footprint */
function doorBlocks(c: Cache, a: number, b: number): boolean {
  return !!(c.term.doorFoot.get(a)?.has(b) || c.term.doorFoot.get(b)?.has(a));
}

/** Cached adjacency built from state.roads.edges; rebuild only when state.roads.rev changed. */
export function getGraph(state: GameState): RoadGraph {
  return cacheOf(state).graph;
}

/** number of distinct road neighbours of a tile */
export function degree(state: GameState, tile: number): number {
  return cacheOf(state).graph.adj.get(tile)?.length ?? 0;
}

/** live (non-removing) edge between a and b, or undefined */
export function edgeBetween(state: GameState, a: number, b: number): RoadEdge | undefined {
  const list = cacheOf(state).graph.adj.get(a);
  if (!list) return undefined;
  for (const n of list) if (n.to === b) return n.edge;
  return undefined;
}

/** edge between a and b INCLUDING removing edges (traffic uses it so cars on a removing road can finish) */
export function edgeBetweenAny(state: GameState, a: number, b: number): RoadEdge | undefined {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  return state.roads.edges.find((e) => e.a === lo && e.b === hi);
}

/** v4: a removing edge of this kind on pair a-b (addRoad/addMotorway revive it instead of building anew) */
function removingEdge(state: GameState, a: number, b: number, kind: RoadEdge['kind']): RoadEdge | undefined {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  return state.roads.edges.find((e) => e.removing && e.kind === kind && e.a === lo && e.b === hi);
}

/** inventory item an edge consumes when built (motorways | roads/bridges/tunnels) */
function edgeCostKey(state: GameState, e: RoadEdge): InventoryKey {
  return e.kind === 'motorway' ? 'motorways' : roadCostKey(state, e.a, e.b);
}

/** v4: a tile a motorway may start/end on: has a LIVE road edge, or is a house tile, or is a mall door */
function isConnectedSquare(c: Cache, t: number): boolean {
  if (c.term.houses.has(t) || c.term.doors.has(t)) return true;
  const list = c.graph.adj.get(t);
  return !!list && list.some((n) => n.edge.kind === 'road');
}

/** which inventory item a road edge a-b consumes ('roads' | 'bridges' | 'tunnels') */
export function roadCostKey(state: GameState, a: number, b: number): InventoryKey {
  const t = state.terrain.tiles;
  if (t[a] === WATER || t[b] === WATER) return 'bridges';
  if (t[a] === HILL || t[b] === HILL) return 'tunnels';
  return 'roads';
}

/** validate + build a road edge between 8-neighbour tiles. Deducts inventory unless settings.unlimited. rev++ */
export function addRoad(state: GameState, a: number, b: number): ActionResult {
  const w = state.terrain.width;
  const total = w * state.terrain.height;
  if (!inRange(a, total) || !inRange(b, total) || !isAdjacent8(a, b, w)) return fail('Too far');
  if (!inCity(state, a) || !inCity(state, b)) return fail(OUTSIDE_CITY);

  const c = cacheOf(state);
  if (!validEnd(state, c, a, total) || !validEnd(state, c, b, total) || doorBlocks(c, a, b)) return fail("Can't build there");
  if (edgeBetween(state, a, b)) return fail('Already connected');

  if (isDiagonal(a, b, w)) {
    const pa = posOf(a, w), pb = posOf(b, w);
    const p = idx(pa.x, pb.y, w), q = idx(pb.x, pa.y, w);
    if (edgeBetween(state, p, q)) return fail("Roads can't cross here");
  }

  const key = roadCostKey(state, a, b);
  if (!state.settings.unlimited && state.inventory[key] < 1) {
    if (key === 'bridges') return fail('Need a bridge');
    if (key === 'tunnels') return fail('Need a tunnel');
    return fail('Out of roads');
  }

  const dead = removingEdge(state, a, b, 'road');
  if (dead) dead.removing = false; // v4: revive a road that was erased but is still draining
  else state.roads.edges.push({ id: state.nextId++, a: Math.min(a, b), b: Math.max(a, b), kind: 'road' });
  if (!state.settings.unlimited) state.inventory[key] -= 1;
  state.roads.rev++;
  return { ok: true };
}

/** validate + build a motorway between any two road-able tiles. rev++ */
export function addMotorway(state: GameState, a: number, b: number): ActionResult {
  const w = state.terrain.width;
  const total = w * state.terrain.height;
  if (!inRange(a, total) || !inRange(b, total)) return fail("Can't build there");
  if (!inCity(state, a) || !inCity(state, b)) return fail(OUTSIDE_CITY);
  if (a === b || tileDist(a, b, w) < 3) return fail('Motorways need distance');

  const c = cacheOf(state);
  if (!validEnd(state, c, a, total) || !validEnd(state, c, b, total) || doorBlocks(c, a, b)) return fail("Can't build there");
  if (!isConnectedSquare(c, a) || !isConnectedSquare(c, b)) return fail('Motorway must start and end on a road');
  if (edgeBetween(state, a, b)) return fail('Already connected');
  if (!state.settings.unlimited && state.inventory.motorways < 1) return fail('No motorways left');

  const dead = removingEdge(state, a, b, 'motorway');
  if (dead) dead.removing = false; // v4: revive a motorway that was erased but is still draining
  else state.roads.edges.push({ id: state.nextId++, a: Math.min(a, b), b: Math.max(a, b), kind: 'motorway' });
  if (!state.settings.unlimited) state.inventory.motorways -= 1;
  state.roads.rev++;
  return { ok: true };
}

/** v4 deferred delete: every LIVE edge touching tile becomes removing and is refunded now (edges already
 *  removing are ignored). The roundabout special on tile is removed immediately (refunded). rev++ if changed. Returns count. */
export function eraseAt(state: GameState, tile: number): number {
  let n = 0;
  for (const e of state.roads.edges) {
    if (e.removing || (e.a !== tile && e.b !== tile)) continue;
    e.removing = true;
    if (!state.settings.unlimited) state.inventory[edgeCostKey(state, e)] += 1;
    n++;
  }
  const key = String(tile);
  const sp = state.roads.specials[key] as SpecialKind | undefined;
  if (sp !== undefined) {
    if (!state.settings.unlimited) state.inventory[SPECIAL_KEY[sp]] += 1;
    delete state.roads.specials[key];
    n++;
  }
  if (n > 0) state.roads.rev++;
  return n;
}

/** delete ALL edges (live or removing) touching tile immediately (used when a building/terrain is edited).
 *  refund=true returns items for LIVE edges only (removing edges were already refunded by eraseAt). rev++ if any */
export function removeEdgesTouching(state: GameState, tile: number, refund: boolean): number {
  const edges = state.roads.edges;
  let removed = 0;
  for (let i = edges.length - 1; i >= 0; i--) {
    const e = edges[i];
    if (e.a !== tile && e.b !== tile) continue;
    if (refund && !e.removing && !state.settings.unlimited) state.inventory[edgeCostKey(state, e)] += 1;
    edges.splice(i, 1);
    removed++;
  }
  if (removed > 0) state.roads.rev++;
  return removed;
}

/** v4: deletes every removing edge whose id is NOT in inUse (no refund: already refunded). Emits roadRemoved
 *  per deleted edge. rev++ if any. Returns count. */
export function finalizeRemovals(state: GameState, inUse: Set<number>): number {
  const edges = state.roads.edges;
  const gone: number[] = [];
  for (let i = edges.length - 1; i >= 0; i--) {
    const e = edges[i];
    if (!e.removing || inUse.has(e.id)) continue;
    edges.splice(i, 1);
    gone.push(e.id);
  }
  if (gone.length === 0) return 0;
  state.roads.rev++;
  for (let i = gone.length - 1; i >= 0; i--) emit({ type: 'roadRemoved', edgeId: gone[i] });
  return gone.length;
}

/** place roundabout/light on an intersection tile (degree >= 3). rev++ */
export function placeSpecial(state: GameState, tile: number, kind: SpecialKind): ActionResult {
  const total = state.terrain.width * state.terrain.height;
  if (!inRange(tile, total)) return fail("Can't build there");
  if (!inCity(state, tile)) return fail(OUTSIDE_CITY);
  if (degree(state, tile) < 3) return fail('Needs an intersection');

  const c = cacheOf(state);
  if (c.term.houses.has(tile) || c.term.doors.has(tile)) return fail("Can't build there");

  const key = String(tile);
  const old = state.roads.specials[key] as SpecialKind | undefined;
  if (old === kind) return fail('Already upgraded');

  const newKey = SPECIAL_KEY[kind];
  const unl = state.settings.unlimited;
  if (!unl && state.inventory[newKey] < 1) return fail('None left');

  if (!unl) state.inventory[newKey] -= 1;
  state.roads.specials[key] = kind;
  state.roads.rev++;
  return { ok: true };
}

/** Minimal binary min-heap of (key, value) pairs. */
class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number { return this.keys.length; }
  push(k: number, v: number): void {
    const K = this.keys, V = this.vals;
    let i = K.length;
    K.push(k); V.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] <= k) break;
      K[i] = K[p]; V[i] = V[p];
      i = p;
    }
    K[i] = k; V[i] = v;
  }
  pop(): number {
    const K = this.keys, V = this.vals;
    const top = V[0];
    const lk = K.pop() as number, lv = V.pop() as number;
    const n = K.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= lk) break;
        K[i] = K[c]; V[i] = V[c];
        i = c;
      }
      K[i] = lk; V[i] = lv;
    }
    return top;
  }
}

/** Cost of stepping along neighbour edge nb (entering nb.to). Shared by findPath, findPathToAny, pathCost. */
function stepCost(state: GameState, adj: Map<number, Neighbor[]>, nb: Neighbor, isGoal: boolean): number {
  let step = nb.edge.kind === 'motorway' ? nb.len / MOTORWAY_MULT : nb.len;
  step += CONGESTION_COST * getEdgeLoad(state, nb.edge.id);
  if (!isGoal) {
    const n = nb.to;
    const deg = adj.get(n)?.length ?? 0;
    if (deg >= 3) {
      const sp = state.roads.specials[String(n)] as SpecialKind | undefined;
      step += sp === 'roundabout' ? INTERSECTION_COST.roundabout : INTERSECTION_COST.plain;
    }
  }
  return step;
}

/** A* shortest path from tile `from` to tile `to` over the road graph. null if unreachable. */
export function findPath(state: GameState, from: number, to: number): number[] | null {
  if (from === to) return [from];
  const w = state.terrain.width;
  const total = w * state.terrain.height;
  if (!inRange(from, total) || !inRange(to, total)) return null;

  const c = cacheOf(state);
  const adj = c.graph.adj;
  const term = c.term.terminal;

  const tx = to % w, ty = Math.floor(to / w);
  const hTo = (n: number): number => Math.hypot((n % w) - tx, Math.floor(n / w) - ty) / MOTORWAY_MULT;

  const g = new Float64Array(total).fill(Infinity);
  const came = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const heap = new MinHeap();

  g[from] = 0;
  heap.push(hTo(from), from);

  while (heap.size > 0) {
    const cur = heap.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === to) {
      const path: number[] = [to];
      let p = to;
      while (p !== from) {
        p = came[p];
        path.push(p);
      }
      path.reverse();
      return path;
    }

    const nbs = adj.get(cur);
    if (!nbs) continue;
    for (const nb of nbs) {
      const n = nb.to;
      if (closed[n]) continue;
      const isGoal = n === to;
      // house/door tiles are terminals: only usable as the goal, never passed through
      if (!isGoal && term.has(n)) continue;

      const ng = g[cur] + stepCost(state, adj, nb, isGoal);
      if (ng < g[n]) {
        g[n] = ng;
        came[n] = cur;
        heap.push(ng + hTo(n), n);
      }
    }
  }
  return null;
}

/** Multi-goal A*: cheapest path from `from` to any tile in `goals`. goalIndex indexes into `goals`
 *  (first occurrence). Goals are only usable as the end of a path; other terminals are never passed through. */
export function findPathToAny(state: GameState, from: number, goals: number[]): { path: number[]; goalIndex: number; cost: number } | null {
  const w = state.terrain.width;
  const total = w * state.terrain.height;
  if (!inRange(from, total)) return null;

  const goalIdx = new Map<number, number>();
  goals.forEach((gt, i) => {
    if (inRange(gt, total) && !goalIdx.has(gt)) goalIdx.set(gt, i);
  });
  if (goalIdx.size === 0) return null;

  const fromGoal = goalIdx.get(from);
  if (fromGoal !== undefined) return { path: [from], goalIndex: fromGoal, cost: 0 };

  const gx: number[] = [], gy: number[] = [];
  for (const gt of goalIdx.keys()) { gx.push(gt % w); gy.push(Math.floor(gt / w)); }
  // admissible + consistent: min over goals of euclid / MOTORWAY_MULT
  const hMin = (n: number): number => {
    const x = n % w, y = Math.floor(n / w);
    let best = Infinity;
    for (let i = 0; i < gx.length; i++) {
      const d = Math.hypot(x - gx[i], y - gy[i]);
      if (d < best) best = d;
    }
    return best / MOTORWAY_MULT;
  };

  const c = cacheOf(state);
  const adj = c.graph.adj;
  const term = c.term.terminal;

  const g = new Float64Array(total).fill(Infinity);
  const came = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const heap = new MinHeap();

  g[from] = 0;
  heap.push(hMin(from), from);

  while (heap.size > 0) {
    const cur = heap.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    const gi = goalIdx.get(cur);
    if (gi !== undefined) {
      const path: number[] = [cur];
      let p = cur;
      while (p !== from) {
        p = came[p];
        path.push(p);
      }
      path.reverse();
      return { path, goalIndex: gi, cost: g[cur] };
    }

    const nbs = adj.get(cur);
    if (!nbs) continue;
    for (const nb of nbs) {
      const n = nb.to;
      if (closed[n]) continue;
      const isGoal = goalIdx.has(n);
      if (!isGoal && term.has(n)) continue;

      const ng = g[cur] + stepCost(state, adj, nb, isGoal);
      if (ng < g[n]) {
        g[n] = ng;
        came[n] = cur;
        heap.push(ng + hMin(n), n);
      }
    }
  }
  return null;
}

/** Cost of a tile path under the same cost function findPath uses (distance / motorway, congestion,
 *  intersection penalties on interior nodes). Infinity if a step has no road edge. */
export function pathCost(state: GameState, path: number[]): number {
  if (path.length < 2) return 0;
  const adj = cacheOf(state).graph.adj;
  let total = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1];
    const nb = adj.get(a)?.find((n) => n.to === b);
    if (!nb) return Infinity;
    total += stepCost(state, adj, nb, i + 1 === path.length - 1);
  }
  return total;
}

// ---- v2: congestion-aware routing ----
let edgeLoadState: GameState | null = null;
let edgeLoad: Map<number, number> = new Map();
/** traffic calls this every frame with edgeId -> number of cars currently on that edge */
export function setEdgeLoad(state: GameState, load: Map<number, number>): void { edgeLoadState = state; edgeLoad = load; }
/** cars currently on an edge (0 if unknown) */
export function getEdgeLoad(state: GameState, edgeId: number): number { return edgeLoadState === state ? (edgeLoad.get(edgeId) ?? 0) : 0; }
