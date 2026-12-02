// OWNER: worker "growth" (v4 malls). Keep exported signatures EXACTLY.
// v4: malls are ALWAYS 3x3 (whole lot reserved) with two doors mid-edge. Everything is bounded by state.bounds.
import type { ActionResult, Bounds, Car, ColorId, Destination, GameState, House, TileKind, TilePos } from '../types';
import { LAND, WATER, HILL } from '../types';
import { CARS_PER_HOUSE, MALL_LEVELS } from '../config';
import { posOf, tileAt } from '../core/grid';
import { removeEdgesTouching } from './roads';

type Kind = 'house' | 'dest';
const ERR_PLACE = "Can't place here";
const fail = (reason: string): ActionResult => ({ ok: false, reason });

/** v4: every mall footprint is 3 x 3 */
const MALL_SIZE = 3;

// ------------------------------------------------------------- helpers ----
function tileCount(s: GameState): number { return s.terrain.width * s.terrain.height; }
function validTile(s: GameState, tile: number): boolean {
  return Number.isInteger(tile) && tile >= 0 && tile < tileCount(s);
}
function ixOf(s: GameState, x: number, y: number): number { return y * s.terrain.width + x; }

function insideBounds(b: Bounds, x: number, y: number): boolean {
  return x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;
}

function footprint(x: number, y: number, w: number, h: number): [number, number][] {
  const out: [number, number][] = [];
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) out.push([x + dx, y + dy]);
  return out;
}

/** v4 doors (both on the footprint edge, middle row/column):
 *  horizontal (vertical=false): west (x, y+1), east (x+2, y+1).
 *  vertical   (vertical=true):  north (x+1, y), south (x+1, y+2). */
function doorsFor(x: number, y: number, vertical: boolean): TilePos[] {
  return vertical
    ? [{ x: x + 1, y }, { x: x + 1, y: y + 2 }]
    : [{ x, y: y + 1 }, { x: x + 2, y: y + 1 }];
}

/** the tile just OUTSIDE each door (the driveway a car must reach before the door) */
function drivewaysFor(x: number, y: number, vertical: boolean): TilePos[] {
  return vertical
    ? [{ x: x + 1, y: y - 1 }, { x: x + 1, y: y + 3 }]
    : [{ x: x - 1, y: y + 1 }, { x: x + 3, y: y + 1 }];
}

function inFootprint(x: number, y: number, d: { x: number; y: number; w: number; h: number }): boolean {
  return x >= d.x && x < d.x + d.w && y >= d.y && y < d.y + d.h;
}

/** building occupying coordinates (house tile or destination footprint) */
function bAtXY(s: GameState, x: number, y: number): { kind: Kind; id: number } | null {
  for (const h of s.houses) if (h.x === x && h.y === y) return { kind: 'house', id: h.id };
  for (const d of s.destinations) if (inFootprint(x, y, d)) return { kind: 'dest', id: d.id };
  return null;
}

// v4.1: tiles touched by any road edge, cached per (state, rev, edge count) — mall/house placement checks call
// edgeTouches for many candidate tiles and used to scan every edge each time
let touchCache: { s: GameState | null; rev: number; n: number; set: Set<number> } = { s: null, rev: -1, n: -1, set: new Set() };
function edgeTouches(s: GameState, x: number, y: number): boolean {
  if (touchCache.s !== s || touchCache.rev !== s.roads.rev || touchCache.n !== s.roads.edges.length) {
    const set = new Set<number>();
    for (const e of s.roads.edges) { set.add(e.a); set.add(e.b); }
    touchCache = { s, rev: s.roads.rev, n: s.roads.edges.length, set };
  }
  return touchCache.set.has(ixOf(s, x, y));
}

/** inside bounds, land, no building, no road edge touching */
function freeTile(s: GameState, x: number, y: number): boolean {
  return insideBounds(s.bounds, x, y) &&
    tileAt(s.terrain, x, y) === LAND &&
    bAtXY(s, x, y) === null &&
    !edgeTouches(s, x, y);
}

function houseOK(s: GameState, x: number, y: number): boolean {
  return freeTile(s, x, y);
}

/** v4 mall lot: all 9 tiles free, AND both driveway tiles in bounds and not water/hill */
function destOK(s: GameState, x: number, y: number, vertical: boolean): boolean {
  if (!footprint(x, y, MALL_SIZE, MALL_SIZE).every(([a, b]) => freeTile(s, a, b))) return false;
  return drivewaysFor(x, y, vertical).every((p) => {
    if (!insideBounds(s.bounds, p.x, p.y)) return false;
    const k = tileAt(s.terrain, p.x, p.y);
    return k !== WATER && k !== HILL && k !== -1;
  });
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
/** which building occupies tile (house tile or any footprint tile of a destination) */
export function buildingAt(state: GameState, tile: number): { kind: 'house' | 'dest'; id: number } | null {
  if (!validTile(state, tile)) return null;
  const p = posOf(tile, state.terrain.width);
  return bAtXY(state, p.x, p.y);
}

/** true if a 1x1 house could be placed on tile (inside bounds, land, empty, no road edges touching) */
export function canPlaceHouse(state: GameState, tile: number): boolean {
  if (!validTile(state, tile)) return false;
  const p = posOf(tile, state.terrain.width);
  return houseOK(state, p.x, p.y);
}

/** true if a 3x3 mall with top-left tile could be placed (door axis = vertical). Same as canPlaceMall(state, tile, false). */
export function canPlaceDest(state: GameState, tile: number): boolean {
  return canPlaceMall(state, tile, false);
}

/** v4: true if a 3x3 mall with top-left tile could be placed in the given door orientation.
 *  Checks the 9 lot tiles (in bounds, land, no building, no road edge touching) and the 2 driveway tiles
 *  just outside the doors (in bounds, not water/hill). */
export function canPlaceMall(state: GameState, tile: number, vertical: boolean): boolean {
  if (!validTile(state, tile)) return false;
  const p = posOf(tile, state.terrain.width);
  return destOK(state, p.x, p.y, vertical);
}

export function placeHouse(state: GameState, tile: number, color: ColorId): ActionResult {
  if (!canPlaceHouse(state, tile)) return { ok: false, reason: ERR_PLACE };
  const p = posOf(tile, state.terrain.width);
  state.houses.push({ id: state.nextId++, x: p.x, y: p.y, color, cars: CARS_PER_HOUSE, bornAt: state.time.t });
  state.roads.rev++;
  return { ok: true };
}

export function placeDestination(state: GameState, tile: number, color: ColorId, vertical: boolean): ActionResult {
  if (!canPlaceMall(state, tile, vertical)) return { ok: false, reason: ERR_PLACE };
  const p = posOf(tile, state.terrain.width);
  state.destinations.push({
    id: state.nextId++, x: p.x, y: p.y, w: MALL_SIZE, h: MALL_SIZE, vertical, doors: doorsFor(p.x, p.y, vertical), color,
    pins: 0, assigned: 0, capacity: MALL_LEVELS[0].cap, stress: 0, served: 0, demandAcc: 0, alert: 0,
    overflowTime: 0, connected: false, rate: 0,
    bornAt: state.time.t,
    level: 1, levelProgress: 0, overloadTime: 0, levelChangedAt: state.time.t,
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
    for (const door of d.doors) removeEdgesTouching(state, door.y * W + door.x, true);
    dropCars(state, (c) => c.destId === d.id);
    removeFromList(state.destinations, d.id);
  }
  state.roads.rev++;
  return { ok: true };
}

export function moveBuilding(state: GameState, kind: 'house' | 'dest', id: number, tile: number): ActionResult {
  const W = state.terrain.width;
  if (kind === 'house') {
    const i = state.houses.findIndex((x) => x.id === id);
    if (i < 0) return { ok: false, reason: 'Nothing to move' };
    if (!validTile(state, tile)) return { ok: false, reason: ERR_PLACE };
    const h: House = state.houses[i];
    const p = posOf(tile, W);
    if (h.x === p.x && h.y === p.y) return { ok: true };

    // validate with the building itself removed from the list
    state.houses.splice(i, 1);
    const valid = houseOK(state, p.x, p.y);
    state.houses.splice(i, 0, h);
    if (!valid) return { ok: false, reason: ERR_PLACE };

    removeEdgesTouching(state, h.y * W + h.x, true);
    dropCars(state, (c) => c.houseId === id);
    h.x = p.x;
    h.y = p.y;
  } else {
    const i = state.destinations.findIndex((x) => x.id === id);
    if (i < 0) return { ok: false, reason: 'Nothing to move' };
    if (!validTile(state, tile)) return { ok: false, reason: ERR_PLACE };
    const d: Destination = state.destinations[i];
    const p = posOf(tile, W);
    if (d.x === p.x && d.y === p.y) return { ok: true };

    state.destinations.splice(i, 1);
    const valid = destOK(state, p.x, p.y, d.vertical);
    state.destinations.splice(i, 0, d);
    if (!valid) return { ok: false, reason: ERR_PLACE };

    for (const door of d.doors) removeEdgesTouching(state, door.y * W + door.x, true);
    dropCars(state, (c) => c.destId === id);
    d.x = p.x;
    d.y = p.y;
    d.doors = doorsFor(p.x, p.y, d.vertical); // keeps the mall's orientation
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
  const p = posOf(tile, state.terrain.width);
  if (!insideBounds(state.bounds, p.x, p.y)) return { ok: false, reason: 'Outside the city limits' };
  if (buildingAt(state, tile)) return { ok: false, reason: 'Building in the way' };
  if (state.terrain.tiles[tile] === kind) return { ok: true };
  removeEdgesTouching(state, tile, true);
  state.terrain.tiles[tile] = kind;
  state.roads.rev++;
  return { ok: true };
}
