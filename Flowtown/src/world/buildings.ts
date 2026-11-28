// OWNER: worker "growth". Keep exported signatures EXACTLY. Helpers may be added.
import type { ActionResult, Car, ColorId, GameState, TileKind, TilePos } from '../types';
import { LAND } from '../types';
import { CARS_PER_HOUSE, DEST_CAPACITY } from '../config';
import { posOf, tileAt, DIRS8 } from '../core/grid';
import { removeEdgesTouching } from './roads';

type Kind = 'house' | 'dest';
const ERR_PLACE = "Can't place here";

// ------------------------------------------------------------- helpers ----
function tileCount(s: GameState): number { return s.terrain.width * s.terrain.height; }
function validTile(s: GameState, tile: number): boolean {
  return Number.isInteger(tile) && tile >= 0 && tile < tileCount(s);
}
function ixOf(s: GameState, x: number, y: number): number { return y * s.terrain.width + x; }
function inFootprint(x: number, y: number, dx: number, dy: number): boolean {
  return x >= dx && x <= dx + 1 && y >= dy && y <= dy + 1;
}
function footprint(x: number, y: number): [number, number][] {
  return [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]];
}

/** building occupying coordinates (house tile or destination footprint) */
function bAtXY(s: GameState, x: number, y: number): { kind: Kind; id: number } | null {
  for (const h of s.houses) if (h.x === x && h.y === y) return { kind: 'house', id: h.id };
  for (const d of s.destinations) if (inFootprint(x, y, d.x, d.y)) return { kind: 'dest', id: d.id };
  return null;
}

function edgeTouches(s: GameState, x: number, y: number): boolean {
  const t = ixOf(s, x, y);
  return s.roads.edges.some((e) => e.a === t || e.b === t);
}

/** land, no building, no road edge touching */
function freeTile(s: GameState, x: number, y: number): boolean {
  return tileAt(s.terrain, x, y) === LAND && bAtXY(s, x, y) === null && !edgeTouches(s, x, y);
}

function houseOK(s: GameState, x: number, y: number): boolean {
  return freeTile(s, x, y);
}

function destOK(s: GameState, x: number, y: number): boolean {
  return footprint(x, y).every(([a, b]) => freeTile(s, a, b));
}

/** door = footprint tile with most LAND, building-free outside neighbours; tie -> bottom-left */
function computeDoor(s: GameState, x: number, y: number): TilePos {
  const cands: [number, number][] = [[x, y + 1], [x, y], [x + 1, y + 1], [x + 1, y]];
  let best = cands[0];
  let bestScore = -1;
  for (const [cx, cy] of cands) {
    let score = 0;
    for (const [dx, dy] of DIRS8) {
      const nx = cx + dx, ny = cy + dy;
      if (inFootprint(nx, ny, x, y)) continue;
      if (tileAt(s.terrain, nx, ny) === LAND && bAtXY(s, nx, ny) === null) score++;
    }
    if (score > bestScore) { bestScore = score; best = [cx, cy]; }
  }
  return { x: best[0], y: best[1] };
}

/** remove cars matching pred; keeps dest.assigned consistent (toDest/atDest cars held a slot) */
function dropCars(s: GameState, pred: (c: Car) => boolean): void {
  const keep: Car[] = [];
  for (const c of s.cars) {
    if (!pred(c)) { keep.push(c); continue; }
    if (c.phase !== 'toHome') {
      const d = s.destinations.find((x) => x.id === c.destId);
      if (d) d.assigned = Math.max(0, d.assigned - 1);
    }
  }
  s.cars = keep;
}

function removeFromList<T extends { id: number }>(list: T[], id: number): void {
  const i = list.findIndex((x) => x.id === id);
  if (i >= 0) list.splice(i, 1);
}

// ------------------------------------------------------------ exports -----
/** which building occupies tile (house tile or any of a destination's 4 footprint tiles) */
export function buildingAt(state: GameState, tile: number): { kind: 'house' | 'dest'; id: number } | null {
  if (!validTile(state, tile)) return null;
  const p = posOf(tile, state.terrain.width);
  return bAtXY(state, p.x, p.y);
}

/** true if a 1x1 house could be placed on tile (land, empty, no road edges touching) */
export function canPlaceHouse(state: GameState, tile: number): boolean {
  if (!validTile(state, tile)) return false;
  const p = posOf(tile, state.terrain.width);
  return houseOK(state, p.x, p.y);
}

/** true if a 2x2 destination with top-left tile could be placed */
export function canPlaceDest(state: GameState, tile: number): boolean {
  if (!validTile(state, tile)) return false;
  const p = posOf(tile, state.terrain.width);
  return destOK(state, p.x, p.y);
}

export function placeHouse(state: GameState, tile: number, color: ColorId): ActionResult {
  if (!canPlaceHouse(state, tile)) return { ok: false, reason: ERR_PLACE };
  const p = posOf(tile, state.terrain.width);
  state.houses.push({ id: state.nextId++, x: p.x, y: p.y, color, cars: CARS_PER_HOUSE, bornAt: state.time.t });
  state.roads.rev++;
  return { ok: true };
}

export function placeDestination(state: GameState, tile: number, color: ColorId): ActionResult {
  if (!canPlaceDest(state, tile)) return { ok: false, reason: ERR_PLACE };
  const p = posOf(tile, state.terrain.width);
  const door = computeDoor(state, p.x, p.y);
  state.destinations.push({
    id: state.nextId++, x: p.x, y: p.y, door, color,
    pins: 0, assigned: 0, capacity: DEST_CAPACITY, stress: 0, served: 0, demandAcc: 0,
    bornAt: state.time.t,
  });
  state.roads.rev++;
  return { ok: true };
}

export function removeBuildingAt(state: GameState, tile: number): ActionResult {
  const b = buildingAt(state, tile);
  if (!b) return { ok: false, reason: 'Nothing to remove here' };
  const W = state.terrain.width;
  if (b.kind === 'house') {
    const h = state.houses.find((x) => x.id === b.id);
    if (!h) return { ok: false, reason: 'Nothing to remove here' };
    removeEdgesTouching(state, h.y * W + h.x, true);
    dropCars(state, (c) => c.houseId === h.id);
    removeFromList(state.houses, h.id);
  } else {
    const d = state.destinations.find((x) => x.id === b.id);
    if (!d) return { ok: false, reason: 'Nothing to remove here' };
    removeEdgesTouching(state, d.door.y * W + d.door.x, true);
    dropCars(state, (c) => c.destId === d.id);
    removeFromList(state.destinations, d.id);
  }
  state.roads.rev++;
  return { ok: true };
}

export function moveBuilding(state: GameState, kind: 'house' | 'dest', id: number, tile: number): ActionResult {
  const list: { id: number; x: number; y: number; door?: TilePos }[] =
    kind === 'house' ? state.houses : state.destinations;
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return { ok: false, reason: 'Nothing to move' };
  if (!validTile(state, tile)) return { ok: false, reason: ERR_PLACE };
  const b = list[i];
  const W = state.terrain.width;
  const p = posOf(tile, W);
  if (b.x === p.x && b.y === p.y) return { ok: true };

  // validate with the building itself removed from the list
  list.splice(i, 1);
  const valid = kind === 'house' ? houseOK(state, p.x, p.y) : destOK(state, p.x, p.y);
  list.splice(i, 0, b);
  if (!valid) return { ok: false, reason: ERR_PLACE };

  const oldNode = kind === 'house' ? b.y * W + b.x : (b.door!.y * W + b.door!.x);
  removeEdgesTouching(state, oldNode, true);
  if (kind === 'house') dropCars(state, (c) => c.houseId === id);
  else dropCars(state, (c) => c.destId === id);

  b.x = p.x;
  b.y = p.y;
  if (kind === 'dest') {
    b.door = computeDoor(state, p.x, p.y);
  }
  state.roads.rev++;
  return { ok: true };
}

export function recolorAt(state: GameState, tile: number, color: ColorId): ActionResult {
  const b = buildingAt(state, tile);
  if (!b) return { ok: false, reason: 'Nothing here' };
  if (b.kind === 'house') {
    const h = state.houses.find((x) => x.id === b.id);
    if (!h) return { ok: false, reason: 'Nothing here' };
    h.color = color;
    dropCars(state, (c) => c.houseId === h.id);
  } else {
    const d = state.destinations.find((x) => x.id === b.id);
    if (!d) return { ok: false, reason: 'Nothing here' };
    d.color = color;
    dropCars(state, (c) => c.destId === d.id);
    d.assigned = 0;
  }
  state.roads.rev++;
  return { ok: true };
}

export function setTerrain(state: GameState, tile: number, kind: TileKind): ActionResult {
  if (!validTile(state, tile)) return { ok: false, reason: 'Out of bounds' };
  if (buildingAt(state, tile)) return { ok: false, reason: 'Building in the way' };
  if (state.terrain.tiles[tile] === kind) return { ok: true };
  removeEdgesTouching(state, tile, true);
  state.terrain.tiles[tile] = kind;
  state.roads.rev++;
  return { ok: true };
}
