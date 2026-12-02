// OWNER: orchestrator (v5 growth rework). Keep exported signatures EXACTLY. Helpers may be added.
// v5 city plan: colours arrive on a fixed schedule (COLOUR_TICKS), extra malls follow at a steady pace, every mall
// is announced a tick ahead (state.growth.plan), houses fill tidy street-grid neighbourhoods one at a time, and a
// mall's shopper rate eases toward (level rate x city intensity) so demand ramps smoothly from calm to demanding.
import type { Bounds, ColorId, Destination, GameState, InventoryKey, TilePos, Terrain, UpgradeOption } from '../types';
import { WATER, HILL, LAND } from '../types';
import {
  GROWTH_INTERVAL, GROWTH_MIN_EFFICIENCY,
  STATS_SAMPLE_SEC, STATS_HISTORY, MILESTONES, WEEKLY_ROADS,
  MALL_LEVELS, MALL_DOWNGRADE_SEC, MALL_WARN_FRAC, EXPAND_EVERY_TICKS, EXPAND_STEP,
  MALL_EVERY_TICKS, HOOD_RADIUS, HOOD_MIX_CHANCE, MAX_COLORS,
  GAME_OVER_SEC, GAME_OVER_WARN_AT,
  COLOUR_TICKS, EXTRA_MALL_FROM_TICK, PLAN_LEAD_TICKS, RATE_EASE_SEC,
  INTENSITY_START, INTENSITY_MID, INTENSITY_MID_AT, INTENSITY_LATE, INTENSITY_LATE_AT,
  HOOD_ROW_PERIOD, HOOD_BLOCK, HOUSES_PER_TICK_V5,
} from '../config';
import { emit } from '../core/events';
import { idx, posOf, inBounds, tileAt, DIRS8, lineTiles } from '../core/grid';
import { getGraph } from '../world/roads';
import { canPlaceMall, placeHouse, placeDestination } from '../world/buildings';

const GRACE_SEC = 30;
const CONN_REFRESH_SEC = 1;
const MALL_SIZE = 3;          // malls are 3 x 3
const MALL_GAP = 5;           // min Chebyshev distance between mall lot tiles
const MALL_SAMPLES = 90;      // valid candidate spots evaluated for a new mall
const MALL_TRIES = 4000;      // random draws for a new mall
const MALL_SPREAD_CAP = 14;   // distance from other malls is capped at this when scoring spread
const HOOD_MAX_RADIUS = 9;    // houses are searched up to this far from their neighbourhood centre
const HOOD_MIN_SPACING = 8;   // new neighbourhood centres keep this far from the others (relaxed if needed)
const HOOD_TARGET_DIST = 10;  // ...and prefer this distance from the existing city's centre
const CATCHUP = 0.8;          // an extra mall waits until every colour has this fraction of its target houses
const ALERT_HOLD_SEC = 2;     // a mall alert only lowers after its condition has been false this long
const REVEAL_GIFT_BRIDGES = 2;
const REVEAL_GIFT_TUNNELS = 1;

// ------------------------------------------------------- module state -----
// Reset whenever a different GameState object is passed in.
let cur: GameState | null = null;
let sampleAcc = 0;
let lastDeliveries = 0;
let connValid = false;
let connRev = -1;
let connAcc = 0;
let conn = new Map<number, boolean>();   // house id -> has a road path to a same-colour mall door
let unconnectedCount = 0;
let lastServed = new Map<number, number>();
let alertHold = new Map<number, number>(); // destId -> seconds its alert condition has been false
let warnNext = new Map<number, number>();  // destId -> index into GAME_OVER_WARN_AT of the next warning to fire

function bindState(s: GameState): void {
  if (cur === s) return;
  cur = s;
  sampleAcc = 0;
  lastDeliveries = s.stats.deliveries;
  connValid = false;
  connRev = -1;
  connAcc = 0;
  conn = new Map();
  unconnectedCount = 0;
  lastServed = new Map();
  alertHold = new Map();
  warnNext = new Map();
  terrCacheKey = '';
}

/** v5 difficulty curve: multiplies every mall's shopper rate. Smooth from INTENSITY_START to INTENSITY_MID over the
 *  first INTENSITY_MID_AT growing seconds, then a slow linear climb to INTENSITY_LATE. */
export function cityIntensity(state: GameState): number {
  const age = Math.max(0, state.growth.age || 0);
  if (age <= INTENSITY_MID_AT) {
    const u = age / INTENSITY_MID_AT;
    return INTENSITY_START + (INTENSITY_MID - INTENSITY_START) * u * u * (3 - 2 * u);
  }
  const u = Math.min(1, (age - INTENSITY_MID_AT) / (INTENSITY_LATE_AT - INTENSITY_MID_AT));
  return INTENSITY_MID + (INTENSITY_LATE - INTENSITY_MID) * u;
}

/** v5: seconds until the planned mall opens (null = none planned, or the city is not growing so the clock is held) */
export function planSecondsLeft(state: GameState): number | null {
  const g = state.growth;
  if (!g.plan || g.status !== 'growing') return null;
  const rate = Math.max(0.01, state.settings.growthRate || 1);
  return Math.max(0, ((g.plan.dueTick - g.ticks - 1) * GROWTH_INTERVAL + g.timer) / rate);
}

// ------------------------------------------------------------- helpers ----
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
/** random integer in [lo, hi] */
const randInt = (lo: number, hi: number): number => lo + Math.floor(Math.random() * (hi - lo + 1));
const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

/** tile (x,y) inside the playable bounds (and the map) */
function inside(s: GameState, x: number, y: number): boolean {
  const b = s.bounds;
  return x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1 && inBounds(x, y, s.terrain);
}

/** clamp a tile into the playable bounds (hood centres may lie outside after edits) */
function clampToBounds(b: Bounds, p: TilePos): TilePos {
  return { x: clamp(p.x, b.x0, b.x1 - 1), y: clamp(p.y, b.y0, b.y1 - 1) };
}

/** config row for the mall's current level */
function levelCfg(d: Destination) {
  return MALL_LEVELS[clamp(d.level - 1, 0, MALL_LEVELS.length - 1)];
}

/** centre of a mall lot in tile-unit world coordinates */
const mallCentre = (d: Destination): { x: number; y: number } => ({ x: d.x + d.w / 2, y: d.y + d.h / 2 });

/** colours that have at least one mall (the colours "in play"), ascending */
function coloursInPlay(s: GameState): ColorId[] {
  const set = new Set<number>();
  for (const d of s.destinations) set.add(d.color);
  return [...set].sort((a, b) => a - b) as ColorId[];
}

/** houses of colour c, and the sum of homes over malls of colour c (v4 target) */
function housesOf(s: GameState, c: ColorId): number {
  let n = 0;
  for (const h of s.houses) if (h.color === c) n++;
  return n;
}
function targetOf(s: GameState, c: ColorId): number {
  let t = 0;
  for (const d of s.destinations) {
    if (d.color !== c) continue;
    t += MALL_LEVELS[clamp(d.level - 1, 0, MALL_LEVELS.length - 1)].homes;
  }
  return t;
}
function mallCountOf(s: GameState, c: ColorId): number {
  let n = 0;
  for (const d of s.destinations) if (d.color === c) n++;
  return n;
}

// ------------------------------------------------------- terrain awareness ----
interface TerrainCount { water: number; hills: number; }
let terrCacheKey = '';
let terrCache: TerrainCount = { water: 0, hills: 0 };

/** cheap FNV-1a style hash over the tile kinds (1904 entries on the default map) */
function terrainHash(tiles: number[]): number {
  let h = 2166136261;
  for (let i = 0; i < tiles.length; i++) h = Math.imul(h ^ tiles[i], 16777619);
  return h >>> 0;
}

/** WATER and HILL tile counts inside state.bounds. Cached by bounds string + terrain hash. */
function terrainInfo(s: GameState): TerrainCount {
  const b = s.bounds, t: Terrain = s.terrain;
  const key = `${b.x0},${b.y0},${b.x1},${b.y1}|${t.width}x${t.height}|${terrainHash(t.tiles)}`;
  if (key === terrCacheKey) return terrCache;
  let water = 0, hills = 0;
  const x0 = Math.max(0, b.x0), x1 = Math.min(t.width, b.x1);
  const y0 = Math.max(0, b.y0), y1 = Math.min(t.height, b.y1);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const k = t.tiles[y * t.width + x];
      if (k === WATER) water++;
      else if (k === HILL) hills++;
    }
  }
  terrCacheKey = key;
  terrCache = { water, hills };
  return terrCache;
}

// ------------------------------------------------------------ connectivity ----
/** tiles touched by any road edge */
function roadTouched(s: GameState): Set<number> {
  const set = new Set<number>();
  for (const e of s.roads.edges) { set.add(e.a); set.add(e.b); }
  return set;
}

function nearRoad(set: Set<number>, tile: number, t: Terrain): boolean {
  const p = posOf(tile, t.width);
  for (const [dx, dy] of DIRS8) {
    const nx = p.x + dx, ny = p.y + dy;
    if (!inBounds(nx, ny, t)) continue;
    if (set.has(ny * t.width + nx)) return true;
  }
  return false;
}

/** v4 connectivity: a mall is connected iff some same-colour house has a road path to one of its doors
 *  (d.connected). A house is connected iff it reaches a door of some same-colour mall (for efficiency).
 *  Recomputed when state.roads.rev changes or every CONN_REFRESH_SEC. */
function refreshConn(s: GameState, dt: number): void {
  connAcc += dt;
  if (connValid && connRev === s.roads.rev && connAcc < CONN_REFRESH_SEC) return;
  connValid = true;
  connRev = s.roads.rev;
  connAcc = 0;
  const W = s.terrain.width;
  const houseOk = new Map<number, boolean>();
  for (const h of s.houses) houseOk.set(h.id, false);
  for (const d of s.destinations) d.connected = false;
  // v4.1: one flood-fill per mall over the live road graph instead of a route search for every
  // (house, mall) pair (that was >50% of all CPU time late in the game). Same rule as findPath:
  // houses and mall doors are terminals — reachable, but never driven THROUGH.
  const adj = getGraph(s).adj;
  const houseAt = new Map<number, typeof s.houses[number]>();
  for (const h of s.houses) houseAt.set(idx(h.x, h.y, W), h);
  const doorTiles = new Set<number>();
  for (const d of s.destinations) for (const door of d.doors) doorTiles.add(idx(door.x, door.y, W));
  const seen = new Set<number>();
  const queue: number[] = [];
  for (const d of s.destinations) {
    seen.clear();
    queue.length = 0;
    for (const door of d.doors) { const t = idx(door.x, door.y, W); if (!seen.has(t)) { seen.add(t); queue.push(t); } }
    for (let qi = 0; qi < queue.length; qi++) {
      const n = queue[qi];
      const list = adj.get(n);
      if (!list) continue;
      for (const nb of list) {
        const m = nb.to;
        if (seen.has(m)) continue;
        seen.add(m);
        const h = houseAt.get(m);
        if (h) {
          if (h.color === d.color) { houseOk.set(h.id, true); d.connected = true; }
          continue; // terminal: never pass through a house
        }
        if (doorTiles.has(m)) continue; // terminal: never pass through another mall door
        queue.push(m);
      }
    }
  }
  conn = houseOk;
  let unc = 0;
  for (const h of s.houses) {
    if (!houseOk.get(h.id) && s.time.t - h.bornAt >= GRACE_SEC) unc++;
  }
  for (const d of s.destinations) {
    if (!d.connected && s.time.t - d.bornAt >= GRACE_SEC) unc++;
  }
  unconnectedCount = unc;
}

// ------------------------------------------------------ neighbourhoods ----
const mod = (v: number, m: number): number => ((v % m) + m) % m;

/** LAND tiles within Chebyshev radius r of (x,y) inside bounds */
function landAround(s: GameState, x: number, y: number, r: number): number {
  let n = 0;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (inside(s, x + dx, y + dy) && tileAt(s.terrain, x + dx, y + dy) === LAND) n++;
  }
  return n;
}

/** centre of the existing city (mean of hood centres and mall centres); bounds centre when empty */
function cityCentre(s: GameState): { x: number; y: number } {
  let sx = 0, sy = 0, n = 0;
  for (const h of s.hoods) if (h) { sx += h.x + 0.5; sy += h.y + 0.5; n++; }
  for (const d of s.destinations) { sx += d.x + 1.5; sy += d.y + 1.5; n++; }
  if (!n) return { x: (s.bounds.x0 + s.bounds.x1) / 2, y: (s.bounds.y0 + s.bounds.y1) / 2 };
  return { x: sx / n, y: sy / n };
}

/** v5 neighbourhood centre for a NEW colour: on open land, >= HOOD_MIN_SPACING from other hoods and clear of mall
 *  lots, preferring HOOD_TARGET_DIST from the city's centre (each new colour settles next to the city, not in a random
 *  corner). The first colour starts near the left of the start area. null when the bounds have no suitable land yet
 *  (the caller grows the map and retries). */
function ensureHood(s: GameState, c: ColorId): TilePos | null {
  const have = s.hoods[c];
  if (have) return have;
  const b = s.bounds;
  const others = s.hoods.filter((h): h is TilePos => h !== null);
  const centre = cityCentre(s);
  for (const spacing of [HOOD_MIN_SPACING, HOOD_MIN_SPACING - 2]) {
    let best: TilePos | null = null, bestScore = Infinity;
    for (let y = b.y0 + 2; y < b.y1 - 2; y++) {
      for (let x = b.x0 + 2; x < b.x1 - 2; x++) {
        if (tileAt(s.terrain, x, y) !== LAND) continue;
        if (others.some((o) => Math.hypot(o.x - x, o.y - y) < spacing)) continue;
        if (s.destinations.some((d) => x >= d.x - 3 && x < d.x + d.w + 3 && y >= d.y - 3 && y < d.y + d.h + 3)) continue;
        if (s.houses.some((h) => Math.abs(h.x - x) <= 2 && Math.abs(h.y - y) <= 2)) continue;
        if (landAround(s, x, y, 3) < 30) continue; // room for a few streets of houses
        const dc = Math.hypot(x + 0.5 - centre.x, y + 0.5 - centre.y);
        const score = others.length ? Math.abs(dc - HOOD_TARGET_DIST) : Math.abs(x - (b.x0 + 4)) + Math.abs(y + 0.5 - centre.y) * 0.5;
        const jitter = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ (s.seed | 0) ^ c) >>> 0;
        const sc = score + (jitter % 1000) / 1000;
        if (sc < bestScore) { bestScore = sc; best = { x, y }; }
      }
    }
    if (best) { s.hoods[c] = best; return best; }
  }
  return null;
}

/** street rows run horizontally or vertically per colour (stable for a seed) */
function rowsVertical(s: GameState, c: number): boolean {
  return ((Math.imul((s.seed | 0) ^ 0x5bd1e995, 2654435761) >>> (c * 3 + 1)) & 1) === 1;
}

/** the neighbourhood whose street grid governs tile (x,y): the nearest hood centre */
function ownerHood(s: GameState, x: number, y: number): number {
  let best = -1, bd = Infinity;
  for (let c = 0; c < s.hoods.length; c++) {
    const h = s.hoods[c];
    if (!h) continue;
    const d = Math.hypot(h.x - x, h.y - y);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

/** v5 street grid: relative to its hood centre, every HOOD_ROW_PERIOD-th row is a street (the centre row is one) and
 *  every HOOD_BLOCK-th column is a cross street. Houses only stand on the other tiles, in rows back to back, so every
 *  house faces a free street tile. Returns the street tile the house at (x,y) faces, or null if (x,y) is a street. */
function frontOf(s: GameState, x: number, y: number): TilePos | null {
  const c = ownerHood(s, x, y);
  if (c < 0) return null;
  const h = s.hoods[c]!;
  const v = rowsVertical(s, c);
  const a = v ? x - h.x : y - h.y;             // across the rows
  const along = v ? y - h.y : x - h.x;         // along a row
  const ra = mod(a, HOOD_ROW_PERIOD);
  if (ra === 0 || mod(along + 2, HOOD_BLOCK) === 0) return null;
  const da = ra === 1 ? -1 : 1;                // row 1 faces the street before it, row 2 the one after
  return v ? { x: x + da, y } : { x, y: y + da };
}

/** per-placement lookup sets for house validity */
interface HouseCtx { W: number; houses: Set<number>; road: Set<number>; ring: Set<number>; }

function houseCtx(s: GameState): HouseCtx {
  const W = s.terrain.width, H = s.terrain.height;
  const houses = new Set<number>();
  for (const h of s.houses) houses.add(h.y * W + h.x);
  const ring = new Set<number>(); // mall lots (and the planned lot) plus every tile touching one
  const lots: { x: number; y: number }[] = s.destinations.map((d) => ({ x: d.x, y: d.y }));
  if (s.growth.plan) lots.push({ x: s.growth.plan.x, y: s.growth.plan.y });
  for (const d of lots) {
    for (let y = d.y - 1; y <= d.y + MALL_SIZE; y++) {
      for (let x = d.x - 1; x <= d.x + MALL_SIZE; x++) {
        if (x >= 0 && y >= 0 && x < W && y < H) ring.add(y * W + x);
      }
    }
  }
  return { W, houses, road: roadTouched(s), ring };
}

/** v5 house rules: inside bounds, LAND, free (no house, no road on the tile), not touching a mall lot, on a house tile
 *  of the street grid, and the street tile in front is usable (in bounds, not a building or lot). */
function houseSpotOK(s: GameState, ctx: HouseCtx, x: number, y: number): boolean {
  if (!inside(s, x, y)) return false;
  const t = y * ctx.W + x;
  if (ctx.ring.has(t)) return false;
  if (s.terrain.tiles[t] !== LAND || ctx.houses.has(t) || ctx.road.has(t)) return false;
  const f = frontOf(s, x, y);
  if (!f || !inside(s, f.x, f.y)) return false;
  const ft = f.y * ctx.W + f.x;
  if (ctx.houses.has(ft) || ctx.ring.has(ft)) return false;
  if (s.terrain.tiles[ft] !== LAND && !ctx.road.has(ft)) return false;
  return true;
}

/** best house tile within R of centre: compact (near the centre), lining streets the player already built, and
 *  continuing an existing row. Deterministic apart from a small tie-break jitter. */
function bestHouseSpot(s: GameState, ctx: HouseCtx, centre: TilePos, R: number): TilePos | null {
  let best: TilePos | null = null, bestScore = -Infinity;
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > R) continue;
      const x = centre.x + dx, y = centre.y + dy;
      if (!houseSpotOK(s, ctx, x, y)) continue;
      const f = frontOf(s, x, y)!;
      let score = -d;
      if (ctx.road.has(f.y * ctx.W + f.x)) score += 2.5;        // a street the player built: houses line it
      for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (ctx.houses.has((y + ay) * ctx.W + (x + ax))) { score += 0.6; break; } // continue a row
      }
      score += Math.random() * 0.3;
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
  }
  return best;
}

/** place one house of colour c. From the third colour on, HOOD_MIX_CHANCE of houses settle in the NEAREST other
 *  neighbourhood (mixed streets mean crossing traffic); otherwise in its own neighbourhood, growing outward.
 *  emitEvent=false is used by the seed city (no spawn events). Returns true if placed. */
function placeHouseFor(s: GameState, c: ColorId, emitEvent = true): boolean {
  const own = s.hoods[c] ?? ensureHood(s, c);
  if (!own) return false;
  const ctx = houseCtx(s);
  const centres: TilePos[] = [];
  const others = s.hoods.filter((h, i): h is TilePos => h !== null && i !== c);
  if (others.length >= 2 && Math.random() < HOOD_MIX_CHANCE) {
    centres.push(others.reduce((a, h) => (Math.hypot(h.x - own.x, h.y - own.y) < Math.hypot(a.x - own.x, a.y - own.y) ? h : a)));
  }
  centres.push(own);
  for (const centre of centres) {
    const tile = bestHouseSpot(s, ctx, centre, centre === own ? HOOD_MAX_RADIUS : 5);
    if (tile && placeHouse(s, tile.y * ctx.W + tile.x, c).ok) return houseEmitted(s, emitEvent);
  }
  const tile = nearestLegalHouseTile(s, ctx, own);
  if (tile && placeHouse(s, tile.y * ctx.W + tile.x, c).ok) return houseEmitted(s, emitEvent);
  return false;
}

function houseEmitted(s: GameState, emitEvent: boolean): true {
  if (emitEvent) {
    const h = s.houses[s.houses.length - 1];
    emit({ type: 'spawnHouse', houseId: h.id });
  }
  return true;
}

/** legal house tile nearest to `centre` (scans the playable bounds). null if none */
function nearestLegalHouseTile(s: GameState, ctx: HouseCtx, centre: TilePos): TilePos | null {
  const b = s.bounds;
  let best: TilePos | null = null;
  let bestD = Infinity;
  for (let y = b.y0; y < b.y1; y++) {
    for (let x = b.x0; x < b.x1; x++) {
      const d = Math.hypot(x - centre.x, y - centre.y);
      if (d >= bestD) continue;
      if (!houseSpotOK(s, ctx, x, y)) continue;
      best = { x, y };
      bestD = d;
    }
  }
  return best;
}

/** build one house for the most-behind colour (deficit = target - houses, ties random).
 *  'none' = no colour is below target; 'nospace' = colours below target but nothing fits */
function buildOneHouse(s: GameState): 'placed' | 'nospace' | 'none' {
  const deficits: { c: ColorId; d: number }[] = [];
  for (const c of coloursInPlay(s)) {
    const d = targetOf(s, c) - housesOf(s, c);
    if (d > 0) deficits.push({ c, d });
  }
  if (deficits.length === 0) return 'none';
  deficits.sort((a, b) => b.d - a.d || Math.random() - 0.5);
  for (const { c } of deficits) if (placeHouseFor(s, c)) return 'placed';
  return 'nospace';
}

function maxDeficit(s: GameState): number {
  let m = 0;
  for (const c of coloursInPlay(s)) m = Math.max(m, targetOf(s, c) - housesOf(s, c));
  return m;
}

/** colour for an EXTRA mall (all scheduled colours are in play): the colour with the fewest malls, oldest first */
function pickExtraMallColour(s: GameState): ColorId {
  const inPlay = coloursInPlay(s);
  let best = Infinity;
  let pickC: ColorId = inPlay[0] ?? 0;
  for (const c of inPlay) {
    const n = mallCountOf(s, c);
    if (n < best) { best = n; pickC = c; }
  }
  return pickC;
}

/** true if footprint (x,y,w,h) keeps MALL_GAP (Chebyshev) from every other mall footprint tile */
function farFromMalls(s: GameState, x: number, y: number, w: number, h: number): boolean {
  for (const d of s.destinations) {
    const gx = Math.max(d.x - (x + w - 1), x - (d.x + d.w - 1), 0);
    const gy = Math.max(d.y - (y + h - 1), y - (d.y + d.h - 1), 0);
    if (Math.max(gx, gy) < MALL_GAP) return false;
  }
  return true;
}

/** true if a 3x3 lot at (x,y) is within HOOD_RADIUS of a hood centre or within 2 tiles of any house */
function lotCrowdsHomes(s: GameState, x: number, y: number): boolean {
  for (const h of s.hoods) {
    if (!h) continue;
    const gx = Math.max(x - h.x, h.x - (x + 2), 0), gy = Math.max(y - h.y, h.y - (y + 2), 0);
    if (Math.hypot(gx, gy) <= HOOD_RADIUS) return true;
  }
  for (const h of s.houses) {
    if (h.x >= x - 2 && h.x <= x + 4 && h.y >= y - 2 && h.y <= y + 4) return true;
  }
  return false;
}

/** v5 mall spot for colour c. Distance from its own neighbourhood grows with the colour's mall count (first mall
 *  6..10 tiles away, later ones further), lots keep MALL_GAP from other malls and stay clear of homes. With 3+
 *  colours, spots toward the city centre score higher, so routes start to cross. null if no room. */
function findMallSpot(s: GameState, color: ColorId): { x: number; y: number; vertical: boolean } | null {
  // strict rules first; if the city is packed, relax the distance band, then scan every lot
  return findMallSpotTier(s, color, 0) ?? findMallSpotTier(s, color, 1) ?? findMallSpotTier(s, color, 2);
}

function findMallSpotTier(s: GameState, color: ColorId, tier: 0 | 1 | 2): { x: number; y: number; vertical: boolean } | null {
  const own = s.hoods[color];
  if (!own) return null;
  const b = s.bounds;
  const W = s.terrain.width;
  const n = mallCountOf(s, color);
  const lo = tier === 0 ? Math.min(6 + 2 * n, 12) : tier === 1 ? 5 : 0;
  const hi = tier === 0 ? Math.min(10 + 3 * n, 19) : tier === 1 ? 26 : Infinity;
  const xMax = b.x1 - MALL_SIZE, yMax = b.y1 - MALL_SIZE;
  if (xMax < b.x0 || yMax < b.y0) return null;
  const centre = cityCentre(s);
  const crossing = coloursInPlay(s).length >= 3;
  let best: { x: number; y: number; vertical: boolean } | null = null, bestScore = -Infinity;
  let valid = 0;
  const tries = tier === 2 ? (xMax - b.x0 + 1) * (yMax - b.y0 + 1) * 2 : MALL_TRIES;
  for (let t = 0; t < tries && valid < MALL_SAMPLES; t++) {
    // tiers 0-1 sample at random; tier 2 scans every lot position in both orientations
    const k = t >> 1, cols = xMax - b.x0 + 1;
    const x = tier === 2 ? b.x0 + (k % cols) : randInt(b.x0, xMax);
    const y = tier === 2 ? b.y0 + Math.floor(k / cols) : randInt(b.y0, yMax);
    const vertical = tier === 2 ? (t & 1) === 1 : Math.random() < 0.5;
    if (!canPlaceMall(s, y * W + x, vertical)) continue;
    if (!farFromMalls(s, x, y, MALL_SIZE, MALL_SIZE)) continue;
    const dh = Math.hypot(x + 1.5 - (own.x + 0.5), y + 1.5 - (own.y + 0.5));
    if (dh < lo || dh > hi) continue;
    if (tier < 2 ? lotCrowdsHomes(s, x, y) : s.houses.some((h) => h.x >= x - 1 && h.x <= x + 3 && h.y >= y - 1 && h.y <= y + 3)) continue;
    valid++;
    let nearest = MALL_SPREAD_CAP;
    for (const d of s.destinations) nearest = Math.min(nearest, Math.hypot(d.x - x, d.y - y));
    let score = nearest - Math.abs(dh - (lo + hi) / 2) * 0.4 + Math.random() * 0.8;
    if (crossing) score -= Math.hypot(x + 1.5 - centre.x, y + 1.5 - centre.y) * 0.35;
    if (score > bestScore) { bestScore = score; best = { x, y, vertical }; }
  }
  return best;
}

/** open the planned mall (at its announced lot, or the best valid alternative if the player built over it).
 *  A new colour also gets its first two houses right away. false = no room (plan kept, map grows). */
function openPlanned(s: GameState): boolean {
  const g = s.growth;
  const p = g.plan;
  if (!p) return true;
  const W = s.terrain.width;
  let spot: { x: number; y: number; vertical: boolean } | null = { x: p.x, y: p.y, vertical: p.vertical };
  g.plan = null; // so placement checks no longer reserve it
  if (!canPlaceMall(s, spot.y * W + spot.x, spot.vertical) || !farFromMalls(s, spot.x, spot.y, MALL_SIZE, MALL_SIZE)) {
    spot = findMallSpot(s, p.color);
  }
  if (!spot || !placeDestination(s, spot.y * W + spot.x, p.color, spot.vertical).ok) { g.plan = p; return false; }
  const d = s.destinations[s.destinations.length - 1];
  g.lastMallTick = g.ticks;
  emit({ type: 'spawnDest', destId: d.id });
  if (p.newColour) for (let i = 0; i < 2; i++) placeHouseFor(s, p.color);
  return true;
}

/** announce the next mall when the schedule says one is due within PLAN_LEAD_TICKS:
 *  a NEW colour at COLOUR_TICKS[k], otherwise (from EXTRA_MALL_FROM_TICK) an extra mall every MALL_EVERY_TICKS
 *  once houses have caught up. Returns false if there was no room (caller grows the map). */
function planNext(s: GameState): boolean {
  const g = s.growth;
  if (g.plan) return true;
  const inPlay = coloursInPlay(s);
  const lead = g.ticks + PLAN_LEAD_TICKS;
  let color: ColorId | null = null, newColour = false, due = 0;
  if (inPlay.length < MAX_COLORS && lead >= COLOUR_TICKS[inPlay.length]) {
    for (let c = 0; c < MAX_COLORS; c++) if (!inPlay.includes(c as ColorId)) { color = c as ColorId; break; }
    newColour = true;
    due = Math.max(lead, COLOUR_TICKS[inPlay.length]);
  } else if (inPlay.length > 0 && lead >= Math.max(EXTRA_MALL_FROM_TICK, g.lastMallTick + MALL_EVERY_TICKS)) {
    const caughtUp = inPlay.every((c) => housesOf(s, c) >= CATCHUP * targetOf(s, c));
    if (!caughtUp) return true;
    color = pickExtraMallColour(s);
    due = lead;
  }
  if (color === null) return true;
  const fresh = newColour && !s.hoods[color];
  if (newColour && !ensureHood(s, color)) return false;
  const spot = findMallSpot(s, color);
  if (!spot) { if (fresh) s.hoods[color] = null; return false; }
  g.plan = { x: spot.x, y: spot.y, vertical: spot.vertical, color, dueTick: due, newColour };
  emit({ type: 'mallPlanned', color, newColour });
  return true;
}

// ------------------------------------------------------------ growth ----
/** v3: after the bounds grew, water/hills now inside with 0 bridges/tunnels -> free pieces (once per expansion) */
function grantRevealGifts(s: GameState): void {
  if (s.settings.unlimited) return;
  const info = terrainInfo(s);
  if (info.water > 0 && s.inventory.bridges === 0) {
    s.inventory.bridges += REVEAL_GIFT_BRIDGES;
    emit({ type: 'gift', key: 'bridges', amount: REVEAL_GIFT_BRIDGES });
  }
  if (info.hills > 0 && s.inventory.tunnels === 0) {
    s.inventory.tunnels += REVEAL_GIFT_TUNNELS;
    emit({ type: 'gift', key: 'tunnels', amount: REVEAL_GIFT_TUNNELS });
  }
}

/** grow bounds by EXPAND_STEP per side, clamped to the map. returns true if it changed */
function expandBounds(s: GameState): boolean {
  const W = s.terrain.width, H = s.terrain.height;
  const b = s.bounds;
  const x0 = Math.max(0, b.x0 - EXPAND_STEP.x);
  const y0 = Math.max(0, b.y0 - EXPAND_STEP.y);
  const x1 = Math.min(W, b.x1 + EXPAND_STEP.x);
  const y1 = Math.min(H, b.y1 + EXPAND_STEP.y);
  if (x0 === b.x0 && y0 === b.y0 && x1 === b.x1 && y1 === b.y1) return false;
  b.x0 = x0; b.y0 = y0; b.x1 = x1; b.y1 = y1;
  s.roads.rev++;
  emit({ type: 'mapExpanded' });
  grantRevealGifts(s);
  return true;
}

/** stalled tick: only houses toward target (no malls, no expansion; the planned mall waits) */
function buildHousesOnly(s: GameState): void {
  const res = buildOneHouse(s);
  if (res === 'placed' && maxDeficit(s) >= 3) buildOneHouse(s);
}

/** v5 growing tick: open the announced mall when due, one house (two if a colour is far behind), announce the next
 *  mall, and grow the map every EXPAND_EVERY_TICKS (or right away when something did not fit). */
function growthTick(s: GameState): void {
  const g = s.growth;
  g.ticks++;
  if (g.ticks % 6 === 0) g.week++;
  let noSpace = false;

  if (g.plan && g.ticks >= g.plan.dueTick && !openPlanned(s)) noSpace = true;

  const n = HOUSES_PER_TICK_V5 + (maxDeficit(s) >= 3 ? 1 : 0);
  for (let i = 0; i < n; i++) {
    const res = buildOneHouse(s);
    if (res === 'none') break;
    if (res === 'nospace') { noSpace = true; break; }
  }

  if (!planNext(s)) noSpace = true;

  if (noSpace || g.ticks % EXPAND_EVERY_TICKS === 0) expandBounds(s);
}

/** deliveries -> levelProgress, level up; overload -> level down (endless only) */
function updateMalls(s: GameState, dt: number): void {
  const t = s.time.t;
  const classic = s.settings.gameMode === 'classic';
  const seen = new Map<number, number>();
  for (const d of s.destinations) {
    const prev = lastServed.get(d.id);
    const inc = prev === undefined ? 0 : d.served - prev;
    if (inc > 0) d.levelProgress += inc;
    seen.set(d.id, d.served);

    // level up (houses follow the v4 target, no direct spawn)
    if (d.level < MALL_LEVELS.length && d.levelProgress >= levelCfg(d).next) {
      d.level++;
      d.levelProgress = 0;
      d.capacity = levelCfg(d).cap;
      d.levelChangedAt = t;
      emit({ type: 'mallLevelUp', destId: d.id, level: d.level });
    }

    // overload -> level down: Endless only (v3 behaviour); Classic never downgrades
    if (classic) {
      d.overloadTime = 0;
      continue;
    }
    d.overloadTime = d.stress > 0.8 ? d.overloadTime + dt : Math.max(0, d.overloadTime - dt * 2);
    if (d.overloadTime >= MALL_DOWNGRADE_SEC && d.level > 1) {
      d.level--;
      d.capacity = levelCfg(d).cap;
      d.pins = Math.max(d.assigned, Math.min(d.pins, d.capacity)); // never drop shoppers a car is already fetching
      d.levelProgress = 0;
      d.overloadTime = 0;
      d.levelChangedAt = t;
      emit({ type: 'mallLevelDown', destId: d.id, level: d.level });
    }
  }
  lastServed = seen;
}

/** v4 Classic game over. A FULL mall (pins >= capacity) accumulates overflowTime (decays at 2x when not
 *  full). Warnings fire once per crossing of GAME_OVER_WARN_AT going down. At GAME_OVER_SEC the game ends.
 *  Endless: overflowTime stays 0. Returns true if the game just ended. */
function updateOverflow(s: GameState, dt: number): boolean {
  const classic = s.settings.gameMode === 'classic';
  for (const d of s.destinations) {
    if (!classic) {
      d.overflowTime = 0;
      warnNext.delete(d.id);
      continue;
    }
    if (d.pins >= d.capacity) d.overflowTime += dt;
    else d.overflowTime = Math.max(0, d.overflowTime - 2 * dt);
    if (d.overflowTime <= 0) {
      d.overflowTime = 0;
      warnNext.delete(d.id);
      continue;
    }
    const remaining = GAME_OVER_SEC - d.overflowTime;
    let k = warnNext.get(d.id) ?? 0;
    while (k < GAME_OVER_WARN_AT.length && remaining <= GAME_OVER_WARN_AT[k]) {
      emit({ type: 'overflowWarning', destId: d.id, secondsLeft: remaining });
      k++;
    }
    warnNext.set(d.id, k);
    if (d.overflowTime >= GAME_OVER_SEC) {
      s.gameOver = { at: s.time.t, destId: d.id, deliveries: s.stats.deliveries, week: s.growth.week };
      emit({ type: 'gameOver', destId: d.id });
      return true;
    }
  }
  return false;
}

/** v3 mall alerts: rise immediately (emit on each rise), fall only after ALERT_HOLD_SEC of the
 *  condition being false (hysteresis via alertHold). */
function updateAlerts(s: GameState, dt: number): void {
  for (const d of s.destinations) {
    const target = d.pins >= d.capacity ? 2 : d.pins >= MALL_WARN_FRAC * d.capacity ? 1 : 0;
    const alert = d.alert ?? 0;
    if (target >= alert) {
      alertHold.delete(d.id);
      if (target > alert) {
        d.alert = target as 1 | 2;
        emit({ type: 'mallAlert', destId: d.id, level: target as 1 | 2 });
      }
    } else {
      const held = (alertHold.get(d.id) ?? 0) + dt;
      if (held >= ALERT_HOLD_SEC) {
        d.alert = target as 0 | 1 | 2;
        alertHold.delete(d.id);
      } else {
        alertHold.set(d.id, held);
      }
    }
  }
}

/** true if some UNCONNECTED house's straight line to its nearest same-colour mall door crosses a tile of `kind` */
function hasUnlinkedAcross(s: GameState, kind: number): boolean {
  const W = s.terrain.width;
  for (const h of s.houses) {
    if (conn.get(h.id)) continue;
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (const d of s.destinations) {
      if (d.color !== h.color) continue;
      for (const door of d.doors) {
        const dd = (door.x - h.x) ** 2 + (door.y - h.y) ** 2;
        if (dd < bestD) { bestD = dd; best = door; }
      }
    }
    if (!best) continue;
    for (const p of lineTiles(h.x, h.y, best.x, best.y)) {
      if (s.terrain.tiles[p.y * W + p.x] === kind) return true;
    }
  }
  return false;
}

/** v3 contextual milestone pool: roads/motorway/roundabout always; bridges only with water in bounds,
 *  tunnels only with hills in bounds. Returns 2 options (bridges/tunnels forced when needed). */
function milestoneOptions(s: GameState): UpgradeOption[] {
  const info = terrainInfo(s);
  const pool: UpgradeOption[] = [
    { key: 'roads', amount: 15, label: '15 extra roads' },
    { key: 'motorways', amount: 1, label: 'Motorway' },
    { key: 'roundabouts', amount: 1, label: 'Roundabout' },
  ];
  if (info.water > 0) pool.push({ key: 'bridges', amount: 3, label: '3 Bridges' });
  if (info.hills > 0) pool.push({ key: 'tunnels', amount: 2, label: '2 Tunnels' });

  const forced: InventoryKey[] = [];
  if (info.water > 0 && s.inventory.bridges < 2 && hasUnlinkedAcross(s, WATER)) forced.push('bridges');
  if (info.hills > 0 && s.inventory.tunnels < 2 && hasUnlinkedAcross(s, HILL)) forced.push('tunnels');

  const forcedOpts = forced.map((k) => ({ ...pool.find((o) => o.key === k)! }));
  if (forcedOpts.length >= 2) return [forcedOpts[0], forcedOpts[1]];
  if (forcedOpts.length === 1) {
    const rest = pool.filter((o) => o.key !== forced[0]);
    return [forcedOpts[0], { ...pick(rest) }];
  }
  const n = pool.length;
  const a = randInt(0, n - 1);
  let b = randInt(0, n - 2);
  if (b >= a) b++;
  return [{ ...pool[a] }, { ...pool[b] }];
}

/** apply the start-city inventory rule: no water in bounds -> 0 bridges, no hills -> 0 tunnels */
function applyStartInventory(s: GameState): void {
  if (s.settings.unlimited) return;
  const info = terrainInfo(s);
  if (info.water === 0) s.inventory.bridges = 0;
  if (info.hills === 0) s.inventory.tunnels = 0;
}

// ------------------------------------------------------------- exports ----
/** v5 start city: colour 0's neighbourhood near the left of the start bounds, its first mall 6..10 tiles away,
 *  MALL_LEVELS[0].homes houses on the street grid. Zeroes bridges/tunnels when the start bounds have no water/hills. */
export function seedInitialCity(state: GameState): void {
  const W = state.terrain.width;
  const hood = ensureHood(state, 0);
  if (!hood) { applyStartInventory(state); return; }
  const spot = findMallSpot(state, 0);
  if (spot) {
    placeDestination(state, spot.y * W + spot.x, 0, spot.vertical);
    for (let i = 0; i < MALL_LEVELS[0].homes; i++) {
      if (!placeHouseFor(state, 0, false)) break;
    }
  }
  state.growth.lastMallTick = 0;
  applyStartInventory(state);
}

/** demand pins, stress, malls/levels, classic game over, efficiency/stats sampling, growth ticks, milestones */
export function updateGrowth(state: GameState, dt: number): void {
  bindState(state);
  if (state.gameOver) return; // Classic game over: the sim is stopped
  const g = state.growth;
  const st = state.stats;

  refreshConn(state, dt);

  // (b) pins: only CONNECTED malls generate demand; soft cap capacity*1.5
  const intensity = cityIntensity(state);
  const ease = Math.min(1, dt / RATE_EASE_SEC);
  for (const d of state.destinations) {
    const L = levelCfg(d);
    d.capacity = L.cap;
    if (!d.connected) { d.demandAcc = 0; continue; }
    // v5: the rate eases toward its target, so a new mall warms up and a level-up raises demand gradually
    d.rate = (d.rate || 0) + (L.rate * intensity - (d.rate || 0)) * ease;
    d.demandAcc += d.rate * dt;
    while (d.demandAcc >= 1 && d.pins < d.capacity * 1.5) { d.pins++; d.demandAcc--; }
    d.demandAcc = Math.min(1, d.demandAcc);
  }

  // (c) stress
  for (const d of state.destinations) {
    const target = clamp((d.pins - d.capacity) / (d.capacity * 0.5), 0, 1);
    const prev = d.stress;
    d.stress += (target - d.stress) * Math.min(1, dt * 0.5);
    if (prev < 0.5 && d.stress >= 0.5) emit({ type: 'stressed', destId: d.id });
  }

  // (c2) mall levels (deliveries, level up, Endless overload downgrade)
  updateMalls(state, dt);

  // (c2b) v4 Classic overflow / game over
  if (updateOverflow(state, dt)) return;

  // (c3) v3 mall alerts (warning / critical, with hysteresis)
  updateAlerts(state, dt);

  // (d) efficiency
  const nDest = state.destinations.length;
  let avgStress = 0;
  if (nDest > 0) {
    for (const d of state.destinations) avgStress += d.stress;
    avgStress /= nDest;
  }
  const total = state.houses.length + nDest;
  const unc = total > 0 ? Math.min(1, unconnectedCount / total) : 0;
  const tripPen = clamp((st.avgTrip - 20) / 30, 0, 1); // v4: realistic speeds -> 20 s trips are normal
  const effTarget = 100 - 60 * avgStress - 45 * unc - 25 * tripPen;
  st.efficiency = clamp(st.efficiency + (effTarget - st.efficiency) * Math.min(1, dt * 0.4), 0, 100);
  st.bestEfficiency = Math.max(st.bestEfficiency, st.efficiency);

  // (e) sampling
  sampleAcc += dt;
  while (sampleAcc >= STATS_SAMPLE_SEC) {
    sampleAcc -= STATS_SAMPLE_SEC;
    st.history.push(Math.round(st.efficiency));
    st.throughputHistory.push((st.deliveries - lastDeliveries) * 60 / STATS_SAMPLE_SEC);
    lastDeliveries = st.deliveries;
  }
  if (st.history.length > STATS_HISTORY) st.history.splice(0, st.history.length - STATS_HISTORY);
  if (st.throughputHistory.length > STATS_HISTORY) st.throughputHistory.splice(0, st.throughputHistory.length - STATS_HISTORY);

  // (f) pause / resume status, every frame
  const enabled = state.settings.growthEnabled;
  if (!enabled) g.status = 'paused';
  else if (g.status === 'paused') g.status = 'growing';
  if (enabled && g.status === 'growing') g.age = (g.age || 0) + dt;

  g.timer -= dt * state.settings.growthRate;
  if (g.timer <= 0) {
    g.timer = GROWTH_INTERVAL;
    if (!enabled) {
      g.status = 'paused';
    } else if (st.efficiency < GROWTH_MIN_EFFICIENCY) {
      if (g.status !== 'stalled') emit({ type: 'stalled' });
      g.status = 'stalled';
      // v4: houses are the malls' supply, so they keep catching up with their target even while stalled
      // (a stall only blocks new malls and map growth) — otherwise a struggling city can never recover
      buildHousesOnly(state);
    } else {
      if (g.status === 'stalled') emit({ type: 'growthResumed' });
      g.status = 'growing';
      growthTick(state);
    }
  }

  // (g) milestones (god mode has everything: skipped)
  if (!state.settings.unlimited && !state.pendingUpgrade && st.deliveries >= g.nextMilestone) {
    state.pendingUpgrade = { options: milestoneOptions(state) };
    g.milestoneIndex++;
    const last = MILESTONES[MILESTONES.length - 1];
    g.nextMilestone = MILESTONES[g.milestoneIndex] ?? (last + 700 * (g.milestoneIndex - MILESTONES.length + 1));
    emit({ type: 'milestone', deliveries: st.deliveries });
  }
}

/** apply state.pendingUpgrade.options[index] (+ WEEKLY_ROADS roads), clear pendingUpgrade */
export function applyUpgrade(state: GameState, index: number): void {
  const ch = state.pendingUpgrade;
  if (!ch) return;
  const opt = ch.options[index];
  if (!opt) return;
  state.inventory[opt.key] += opt.amount;
  state.inventory.roads += WEEKLY_ROADS;
  state.pendingUpgrade = null;
}
