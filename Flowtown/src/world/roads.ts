// OWNER: worker "roads". Implement the bodies. Keep exported signatures EXACTLY.
import { HILL, WATER } from '../types';
import type { ActionResult, GameState, InventoryKey, RoadEdge, SpecialKind } from '../types';
import { INTERSECTION_COST, MOTORWAY_MULT } from '../config';
import { idx, isAdjacent8, isDiagonal, posOf, tileDist } from '../core/grid';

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
  /** door tile -> footprint tiles of its own destination */
  doorFoot: Map<number, Set<number>>;
}

interface Cache {
  rev: number;
  edges: RoadEdge[];
  houses: unknown;
  dests: unknown;
  graph: RoadGraph;
  term: Terminals;
}

const cacheByState = new WeakMap<GameState, Cache>();

const SPECIAL_KEY: Record<SpecialKind, InventoryKey> = { roundabout: 'roundabouts', light: 'lights' };

const fail = (reason: string): ActionResult => ({ ok: false, reason });

/** Builds (or returns cached) adjacency + terminal data. Valid while rev and array identities match. */
function cacheOf(state: GameState): Cache {
  const c = cacheByState.get(state);
  if (c && c.rev === state.roads.rev && c.edges === state.roads.edges &&
      c.houses === state.houses && c.dests === state.destinations) return c;

  const w = state.terrain.width, h = state.terrain.height;
  const adj = new Map<number, Neighbor[]>();
  const push = (t: number, n: Neighbor): void => {
    const list = adj.get(t);
    if (list) list.push(n); else adj.set(t, [n]);
  };
  for (const e of state.roads.edges) {
    const len = tileDist(e.a, e.b, w);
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
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const x = d.x + dx, y = d.y + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        own.add(idx(x, y, w));
      }
    }
    for (const t of own) footprint.add(t);
    const door = idx(d.door.x, d.door.y, w);
    doors.add(door);
    doorFoot.set(door, own);
  }
  const terminal = new Set<number>([...houses, ...doors]);

  const fresh: Cache = {
    rev: state.roads.rev,
    edges: state.roads.edges,
    houses: state.houses,
    dests: state.destinations,
    graph: { rev: state.roads.rev, adj },
    term: { houses, doors, terminal, footprint, doorFoot },
  };
  cacheByState.set(state, fresh);
  return fresh;
}

const inRange = (t: number, total: number): boolean => Number.isInteger(t) && t >= 0 && t < total;

/** endpoint rule: in bounds AND (not in any footprint OR is a door) */
function validEnd(c: Cache, t: number, total: number): boolean {
  if (!inRange(t, total)) return false;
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

export function edgeBetween(state: GameState, a: number, b: number): RoadEdge | undefined {
  const list = cacheOf(state).graph.adj.get(a);
  if (!list) return undefined;
  for (const n of list) if (n.to === b) return n.edge;
  return undefined;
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

  const c = cacheOf(state);
  if (!validEnd(c, a, total) || !validEnd(c, b, total) || doorBlocks(c, a, b)) return fail("Can't build there");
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

  state.roads.edges.push({ id: state.nextId++, a: Math.min(a, b), b: Math.max(a, b), kind: 'road' });
  if (!state.settings.unlimited) state.inventory[key] -= 1;
  state.roads.rev++;
  return { ok: true };
}

/** validate + build a motorway between any two road-able tiles. rev++ */
export function addMotorway(state: GameState, a: number, b: number): ActionResult {
  const w = state.terrain.width;
  const total = w * state.terrain.height;
  if (!inRange(a, total) || !inRange(b, total)) return fail("Can't build there");
  if (a === b || tileDist(a, b, w) < 3) return fail('Motorways need distance');

  const c = cacheOf(state);
  if (!validEnd(c, a, total) || !validEnd(c, b, total) || doorBlocks(c, a, b)) return fail("Can't build there");
  if (edgeBetween(state, a, b)) return fail('Already connected');
  if (!state.settings.unlimited && state.inventory.motorways < 1) return fail('No motorways left');

  state.roads.edges.push({ id: state.nextId++, a: Math.min(a, b), b: Math.max(a, b), kind: 'motorway' });
  if (!state.settings.unlimited) state.inventory.motorways -= 1;
  state.roads.rev++;
  return { ok: true };
}

/** removes edges touching tile without bumping rev. Returns count. */
function removeEdges(state: GameState, tile: number, refund: boolean): number {
  const edges = state.roads.edges;
  let removed = 0;
  for (let i = edges.length - 1; i >= 0; i--) {
    const e = edges[i];
    if (e.a !== tile && e.b !== tile) continue;
    if (refund && !state.settings.unlimited) {
      const key: InventoryKey = e.kind === 'motorway' ? 'motorways' : roadCostKey(state, e.a, e.b);
      state.inventory[key] += 1;
    }
    edges.splice(i, 1);
    removed++;
  }
  return removed;
}

/** remove all edges touching tile and any special on it, refunding inventory. returns number of things removed. rev++ */
export function eraseAt(state: GameState, tile: number): number {
  let n = removeEdges(state, tile, true);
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

/** remove edges touching tile (used when a building/terrain is edited). refund=true returns items. rev++ if any */
export function removeEdgesTouching(state: GameState, tile: number, refund: boolean): number {
  const n = removeEdges(state, tile, refund);
  if (n > 0) state.roads.rev++;
  return n;
}

/** place roundabout/light on an intersection tile (degree >= 3). rev++ */
export function placeSpecial(state: GameState, tile: number, kind: SpecialKind): ActionResult {
  const total = state.terrain.width * state.terrain.height;
  if (!inRange(tile, total)) return fail("Can't build there");
  if (degree(state, tile) < 3) return fail('Needs an intersection');

  const c = cacheOf(state);
  if (c.term.houses.has(tile) || c.term.doors.has(tile)) return fail("Can't build there");

  const key = String(tile);
  const old = state.roads.specials[key] as SpecialKind | undefined;
  if (old === kind) return fail('Already upgraded');

  const newKey = SPECIAL_KEY[kind];
  const unl = state.settings.unlimited;
  if (!unl && state.inventory[newKey] < 1) return fail('None left');

  if (!unl) {
    if (old !== undefined) state.inventory[SPECIAL_KEY[old]] += 1;
    state.inventory[newKey] -= 1;
  }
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

/** A* shortest path from tile `from` to tile `to` over the road graph. null if unreachable. */
export function findPath(state: GameState, from: number, to: number): number[] | null {
  if (from === to) return [from];
  const w = state.terrain.width;
  const total = w * state.terrain.height;
  if (!inRange(from, total) || !inRange(to, total)) return null;

  const c = cacheOf(state);
  const adj = c.graph.adj;
  const term = c.term.terminal;
  const specials = state.roads.specials;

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

      let step = nb.edge.kind === 'motorway' ? nb.len / MOTORWAY_MULT : nb.len;
      if (!isGoal) {
        const deg = adj.get(n)?.length ?? 0;
        if (deg >= 3) {
          const sp = specials[String(n)] as SpecialKind | undefined;
          step += sp === 'roundabout' ? INTERSECTION_COST.roundabout
            : sp === 'light' ? INTERSECTION_COST.light
            : INTERSECTION_COST.plain;
        }
      }
      const ng = g[cur] + step;
      if (ng < g[n]) {
        g[n] = ng;
        came[n] = cur;
        heap.push(ng + hTo(n), n);
      }
    }
  }
  return null;
}
