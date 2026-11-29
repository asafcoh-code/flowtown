// OWNER: worker "growth" (v4). Keep exported signatures EXACTLY. Helpers may be added.
import type { Bounds, ColorId, Destination, GameState, InventoryKey, TilePos, Terrain, UpgradeOption } from '../types';
import { WATER, HILL, LAND } from '../types';
import {
  GROWTH_INTERVAL, GROWTH_MIN_EFFICIENCY,
  STATS_SAMPLE_SEC, STATS_HISTORY, MILESTONES, WEEKLY_ROADS,
  MALL_LEVELS, MALL_DOWNGRADE_SEC, MALL_WARN_FRAC, EXPAND_EVERY_TICKS, EXPAND_STEP,
  MALL_EVERY_TICKS, HOOD_RADIUS, HOOD_MIX_CHANCE, MALL_HOOD_DIST, MAX_COLORS,
  GAME_OVER_SEC, GAME_OVER_WARN_AT,
} from '../config';
import { emit } from '../core/events';
import { idx, posOf, inBounds, tileAt, DIRS8, lineTiles } from '../core/grid';
import { findPath, getGraph } from '../world/roads';
import { canPlaceHouse, canPlaceMall, placeHouse, placeDestination } from '../world/buildings';

const GRACE_SEC = 30;
const CONN_REFRESH_SEC = 1;
const MALL_SIZE = 3;          // v4 malls are 3 x 3
const MALL_GAP = 5;           // min Chebyshev distance between mall lot tiles
const MALL_SAMPLES = 80;      // valid candidate spots evaluated for a new mall
const MALL_TRIES = 3000;      // random draws for a new mall
const MALL_SPREAD_CAP = 20;   // distance from other malls is capped at this when scoring spread
const HOUSE_SAMPLES = 60;     // valid candidate tiles evaluated for a new house
const HOUSE_TRIES = 1200;     // random draws for a new house
const HOUSES_PER_TICK = 2;    // max houses built per growing tick (most-behind colour first)
const HOOD_MAX_RADIUS = 8;    // a full hood grows its radius up to this
const HOOD_SPACING = [9, 6] as const; // preferred / relaxed min distance between hood centres
const CATCHUP = 0.8;          // a new mall waits until every colour has this fraction of its target houses
const ALERT_HOLD_SEC = 2;     // a mall alert only lowers after its condition has been false this long
const REVEAL_GIFT_BRIDGES = 2;
const REVEAL_GIFT_TUNNELS = 1;

// ------------------------------------------------------- module state -----
// Reset whenever a different GameState object is passed in.
let cur: GameState | null = null;
let sampleAcc = 0;
let lastDeliveries = 0;
let ticks = 0;
let growingTicks = 0;
let ticksSinceMall = 0;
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
  ticks = 0;
  growingTicks = 0;
  ticksSinceMall = 0;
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
/** nearest LAND tile to (x,y) inside the playable bounds (spiral search). null if none */
function nearestLand(s: GameState, x: number, y: number): TilePos | null {
  const b = s.bounds;
  const maxR = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const tx = x + dx, ty = y + dy;
        if (inside(s, tx, ty) && tileAt(s.terrain, tx, ty) === LAND) return { x: tx, y: ty };
      }
    }
  }
  return null;
}

/** hood centre for colour c; chosen the first time the colour enters play. Spread >= 9 tiles from other
 *  hood centres when possible (relaxed to 6). Returns null only if the bounds have no land at all. */
function ensureHood(s: GameState, c: ColorId): TilePos | null {
  const have = s.hoods[c];
  if (have) return have;
  const b = s.bounds;
  const others = s.hoods.filter((h): h is TilePos => h !== null);
  const cands: { p: TilePos; md: number }[] = [];
  for (let t = 0; t < 600 && cands.length < 80; t++) {
    const x = randInt(b.x0, b.x1 - 1), y = randInt(b.y0, b.y1 - 1);
    if (!inside(s, x, y) || tileAt(s.terrain, x, y) !== LAND) continue;
    const md = others.length ? Math.min(...others.map((o) => Math.hypot(o.x - x, o.y - y))) : Infinity;
    cands.push({ p: { x, y }, md });
  }
  let chosen: TilePos | null = null;
  for (const need of HOOD_SPACING) {
    const ok = cands.filter((k) => k.md >= need);
    if (ok.length) { chosen = pick(ok).p; break; }
  }
  if (!chosen && cands.length) {
    chosen = cands.reduce((a, k) => (k.md > a.md ? k : a)).p;
  }
  if (!chosen) {
    chosen = nearestLand(s, Math.floor((b.x0 + b.x1) / 2), Math.floor((b.y0 + b.y1) / 2));
  }
  if (!chosen) return null;
  s.hoods[c] = chosen;
  return chosen;
}

/** true if any tile of a 3x3 lot at (x,y) is within HOOD_RADIUS of any hood centre */
function lotNearHood(x: number, y: number, hoods: TilePos[]): boolean {
  for (const h of hoods) {
    for (let dy = 0; dy < MALL_SIZE; dy++) {
      for (let dx = 0; dx < MALL_SIZE; dx++) {
        if (Math.hypot(x + dx - h.x, y + dy - h.y) <= HOOD_RADIUS) return true;
      }
    }
  }
  return false;
}

/** per-placement lookup sets for house validity */
interface HouseCtx { W: number; houses: Set<number>; road: Set<number>; ring: Set<number>; }

function houseCtx(s: GameState): HouseCtx {
  const W = s.terrain.width, H = s.terrain.height;
  const houses = new Set<number>();
  for (const h of s.houses) houses.add(h.y * W + h.x);
  const ring = new Set<number>(); // mall lots plus every tile touching a lot (8-adjacent)
  for (const d of s.destinations) {
    for (let y = d.y - 1; y <= d.y + d.h; y++) {
      for (let x = d.x - 1; x <= d.x + d.w; x++) {
        if (x >= 0 && y >= 0 && x < W && y < H) ring.add(y * W + x);
      }
    }
  }
  return { W, houses, road: roadTouched(s), ring };
}

/** v4 house rules: canPlaceHouse, inside bounds, not inside/touching a mall lot, no house 8-adjacent
 *  (one-tile gap). Beside a road is fine (neighbourhoods grow along their streets). */
function houseSpotOK(s: GameState, ctx: HouseCtx, x: number, y: number): boolean {
  if (!inside(s, x, y)) return false;
  const t = y * ctx.W + x;
  if (ctx.ring.has(t)) return false;
  // v4.1: same rule as canPlaceHouse (land, no building, no road on the tile) but with the prebuilt sets —
  // canPlaceHouse scans every road edge, and this runs for every tile of the map when a hood is full
  if (s.terrain.tiles[t] !== LAND || ctx.houses.has(t) || ctx.road.has(t)) return false;
  for (const [dx, dy] of DIRS8) {
    const nx = x + dx, ny = y + dy;
    if (!inBounds(nx, ny, s.terrain)) continue;
    const nt = ny * ctx.W + nx;
    if (ctx.houses.has(nt)) return false; // v4.0: houses may sit beside streets (never on them)
  }
  return true;
}

/** sample up to HOUSE_SAMPLES valid tiles within radius R of centre; return the best by
 *  score = neighbours(houses within 3 tiles) * 1.0 - distanceToCentre * 0.15 + random * 0.5 */
function sampleHouseSpot(s: GameState, ctx: HouseCtx, centre: TilePos, R: number): TilePos | null {
  let best: TilePos | null = null;
  let bestScore = -Infinity;
  let valid = 0;
  for (let t = 0; t < HOUSE_TRIES && valid < HOUSE_SAMPLES; t++) {
    const dx = randInt(-R, R), dy = randInt(-R, R);
    const d = Math.hypot(dx, dy);
    if (d > R) continue;
    const x = centre.x + dx, y = centre.y + dy;
    if (!houseSpotOK(s, ctx, x, y)) continue;
    valid++;
    let n = 0;
    for (let ny = y - 3; ny <= y + 3; ny++) {
      for (let nx = x - 3; nx <= x + 3; nx++) {
        if (nx === x && ny === y) continue;
        if (!inBounds(nx, ny, s.terrain)) continue;
        if (ctx.houses.has(ny * ctx.W + nx)) n++;
      }
    }
    const score = n * 1.0 - d * 0.15 + Math.random() * 0.5;
    if (score > bestScore) { bestScore = score; best = { x, y }; }
  }
  return best;
}

/** place one house of colour c inside its hood (HOOD_RADIUS, growing to HOOD_MAX_RADIUS if full).
 *  With HOOD_MIX_CHANCE the house first tries another colour's hood; then its own hood; then, only if
 *  its own hood is completely full (roads + house gaps), any other colour's hood (spillover) so one
 *  packed neighbourhood cannot freeze growth for everyone.
 *  emitEvent=false is used by the seed city (no spawn events). Returns true if placed. */
function placeHouseFor(s: GameState, c: ColorId, emitEvent = true): boolean {
  const own = ensureHood(s, c);
  if (!own) return false;
  const others = s.hoods.filter((h, i): h is TilePos => h !== null && i !== c);
  const centres: TilePos[] = [];
  if (others.length && Math.random() < HOOD_MIX_CHANCE) centres.push(clampToBounds(s.bounds, pick(others)));
  centres.push(clampToBounds(s.bounds, own));
  const ctx = houseCtx(s);
  for (const centre of centres) {
    for (let R = HOOD_RADIUS; R <= HOOD_MAX_RADIUS; R++) {
      const tile = sampleHouseSpot(s, ctx, centre, R);
      if (!tile) continue;
      if (placeHouse(s, tile.y * ctx.W + tile.x, c).ok) return houseEmitted(s, emitEvent);
    }
  }
  // own hood is packed: the neighbourhood grows OUTWARD from its own centre (keeps colours clustered),
  // rather than spilling into other colours' neighbourhoods.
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

/** colour for a new mall: a new colour while fewer than MAX_COLORS are in play, otherwise the colour
 *  with the fewest malls (it reuses that colour's hood). */
function pickMallColour(s: GameState): ColorId {
  const inPlay = coloursInPlay(s);
  if (inPlay.length < MAX_COLORS) {
    for (let c = 0; c < MAX_COLORS; c++) {
      if (!inPlay.includes(c as ColorId)) return c as ColorId;
    }
  }
  if (inPlay.length === 0) return 0;
  let best = Infinity;
  let cands: ColorId[] = [];
  for (const c of inPlay) {
    const n = mallCountOf(s, c);
    if (n < best) { best = n; cands = [c]; }
    else if (n === best) cands.push(c);
  }
  return pick(cands);
}

/** true if footprint (x,y,w,h) keeps MALL_GAP (Chebyshev) from every other mall footprint tile */
function farFromMalls(s: GameState, x: number, y: number, w: number, h: number): boolean {
  for (const d of s.destinations) {
    for (let ty = y; ty < y + h; ty++) {
      for (let tx = x; tx < x + w; tx++) {
        for (let dy = d.y; dy < d.y + d.h; dy++) {
          for (let dx = d.x; dx < d.x + d.w; dx++) {
            if (Math.max(Math.abs(tx - dx), Math.abs(ty - dy)) < MALL_GAP) return false;
          }
        }
      }
    }
  }
  return true;
}

/** v4 scattered mall of colour c: random orientation, lot inside bounds, every lot tile >= MALL_GAP from
 *  other malls, centre MALL_HOOD_DIST[0..1] from hoods[c], no lot tile within HOOD_RADIUS of ANY hood.
 *  Scores up to MALL_SAMPLES valid spots by distance from other malls (prefer spread). false if no room. */
function spawnMall(s: GameState, color: ColorId): boolean {
  const own = ensureHood(s, color);
  if (!own) return false;
  const b = s.bounds;
  const W = s.terrain.width;
  const hoods = s.hoods.filter((h): h is TilePos => h !== null);
  const xMax = b.x1 - MALL_SIZE, yMax = b.y1 - MALL_SIZE;
  if (xMax < b.x0 || yMax < b.y0) return false;
  const vertical = Math.random() < 0.5;

  let best = -Infinity;
  let bestTile = -1;
  let valid = 0;
  for (let t = 0; t < MALL_TRIES && valid < MALL_SAMPLES; t++) {
    const x = randInt(b.x0, xMax), y = randInt(b.y0, yMax);
    const tile = y * W + x;
    if (!canPlaceMall(s, tile, vertical)) continue;
    if (!farFromMalls(s, x, y, MALL_SIZE, MALL_SIZE)) continue;
    const dh = Math.hypot(x + 1.5 - (own.x + 0.5), y + 1.5 - (own.y + 0.5));
    if (dh < MALL_HOOD_DIST[0] || dh > MALL_HOOD_DIST[1]) continue;
    if (lotNearHood(x, y, hoods)) continue;
    valid++;
    let nearest = MALL_SPREAD_CAP;
    for (const d of s.destinations) {
      const c = mallCentre(d);
      nearest = Math.min(nearest, Math.hypot(c.x - (x + 1.5), c.y - (y + 1.5)));
    }
    const score = nearest + Math.random() * 0.5;
    if (score > best) { best = score; bestTile = tile; }
  }
  if (bestTile < 0) return false;
  if (!placeDestination(s, bestTile, color, vertical).ok) return false;
  const d = s.destinations[s.destinations.length - 1];
  emit({ type: 'spawnDest', destId: d.id });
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

/** stalled tick: only houses toward target (no malls, no expansion) */
function buildHousesOnly(s: GameState): void {
  for (let i = 0; i < HOUSES_PER_TICK; i++) {
    const res = buildOneHouse(s);
    if (res !== 'placed') break;
  }
}

/** one growth tick while growing: houses toward target, maybe a mall, map expansion */
function growthTick(s: GameState): void {
  ticks++;
  growingTicks++;
  ticksSinceMall++;
  if (ticks % 6 === 0) s.growth.week++;

  let noSpace = false;

  // houses: up to HOUSES_PER_TICK, most-behind colour first
  for (let i = 0; i < HOUSES_PER_TICK; i++) {
    const res = buildOneHouse(s);
    if (res === 'none') break;
    if (res === 'nospace') { noSpace = true; break; }
  }

  // malls: every MALL_EVERY_TICKS growing ticks, once every colour in play has caught up with its target
  const caughtUp = coloursInPlay(s).every((c) => housesOf(s, c) >= CATCHUP * targetOf(s, c));
  if (s.destinations.length === 0 || (ticksSinceMall >= MALL_EVERY_TICKS && caughtUp)) {
    if (spawnMall(s, pickMallColour(s))) ticksSinceMall = 0;
    else noSpace = true;
  }

  if (noSpace || growingTicks % EXPAND_EVERY_TICKS === 0) expandBounds(s);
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

/** seed search score for a 3x3 horizontal lot at (mx,my) 6..9 tiles right of the hood; null if unusable */
function seedLotOK(state: GameState, hood: TilePos, mx: number, my: number): number | null {
  const dist = Math.hypot(mx + 1.5 - (hood.x + 0.5), my + 1.5 - (hood.y + 0.5));
  if (dist < MALL_HOOD_DIST[0] || dist > 9) return null;
  if (!canPlaceMall(state, my * state.terrain.width + mx, false)) return null;
  if (lotNearHood(mx, my, [hood])) return null;
  return Math.abs(my - hood.y) + Math.abs(dist - 7.5) * 0.2 + Math.random() * 0.1;
}

// ------------------------------------------------------------- exports ----
/** v4 start city: colour 0 hood at the left-centre of the start bounds; its mall 6..9 tiles to the right;
 *  MALL_LEVELS[0].homes houses in the hood. Zeroes bridges/tunnels when the start bounds have no water/hills
 *  (unless god mode). */
export function seedInitialCity(state: GameState): void {
  const W = state.terrain.width;
  const b = state.bounds;
  const cy = Math.floor((b.y0 + b.y1) / 2);

  const hood = nearestLand(state, b.x0 + 4, cy);
  if (!hood) { applyStartInventory(state); return; }
  state.hoods[0] = hood;

  let bestTile = -1;
  let bestScore = Infinity;
  for (let my = hood.y - 3; my <= hood.y + 3; my++) {
    for (let mx = hood.x + 4; mx <= hood.x + 11; mx++) {
      const score = seedLotOK(state, hood, mx, my);
      if (score !== null && score < bestScore) { bestScore = score; bestTile = my * W + mx; }
    }
  }
  if (bestTile >= 0) {
    placeDestination(state, bestTile, 0, false);
    for (let i = 0; i < MALL_LEVELS[0].homes; i++) {
      if (!placeHouseFor(state, 0, false)) break;
    }
  }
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
  for (const d of state.destinations) {
    const L = levelCfg(d);
    d.capacity = L.cap;
    if (!d.connected) { d.demandAcc = 0; continue; }
    d.demandAcc += L.rate * dt;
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
