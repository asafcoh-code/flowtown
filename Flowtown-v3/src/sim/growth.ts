// OWNER: worker "growth". Keep exported signatures EXACTLY. Helpers may be added.
import type { ColorId, Destination, GameState, InventoryKey, Terrain, UpgradeOption } from '../types';
import { WATER, HILL } from '../types';
import {
  GROWTH_INTERVAL, GROWTH_MIN_EFFICIENCY, HOUSES_PER_DEST,
  STATS_SAMPLE_SEC, STATS_HISTORY, MILESTONES, WEEKLY_ROADS,
  MALL_LEVELS, MALL_DOWNGRADE_SEC, MALL_WARN_FRAC, FOREIGN_HOUSE_CHANCE, EXPAND_EVERY_TICKS, EXPAND_STEP,
} from '../config';
import { emit } from '../core/events';
import { idx, posOf, inBounds, DIRS8, lineTiles } from '../core/grid';
import { findPath } from '../world/roads';
import { canPlaceHouse, canPlaceMall, placeHouse, placeDestination } from '../world/buildings';

const GRACE_SEC = 30;
const CONN_REFRESH_SEC = 2;
const MALL_GAP = 5;          // min Chebyshev distance between mall footprint tiles
const MALL_TARGET_DIST = 8;  // preferred distance from a new mall centre to the nearest mall centre
const MALL_SAMPLES = 60;     // valid candidate spots evaluated for a new mall
const ALERT_HOLD_SEC = 2;    // a mall alert only lowers after its condition has been false this long
const REVEAL_GIFT_BRIDGES = 2;
const REVEAL_GIFT_TUNNELS = 1;

// ------------------------------------------------------- module state -----
// Reset whenever a different GameState object is passed in.
let cur: GameState | null = null;
let sampleAcc = 0;
let lastDeliveries = 0;
let ticks = 0;
let growingTicks = 0;
let connValid = false;
let connRev = -1;
let connAcc = 0;
let conn = new Map<number, boolean>();
let unconnectedCount = 0;
let lastServed = new Map<number, number>();
let alertHold = new Map<number, number>(); // destId -> seconds its alert condition has been false

function bindState(s: GameState): void {
  if (cur === s) return;
  cur = s;
  sampleAcc = 0;
  lastDeliveries = s.stats.deliveries;
  ticks = 0;
  growingTicks = 0;
  connValid = false;
  connRev = -1;
  connAcc = 0;
  conn = new Map();
  unconnectedCount = 0;
  lastServed = new Map();
  alertHold = new Map();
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

/** config row for the mall's current level */
function levelCfg(d: Destination) {
  return MALL_LEVELS[clamp(d.level - 1, 0, MALL_LEVELS.length - 1)];
}

const mallCentre = (d: Destination): { x: number; y: number } => ({ x: d.x + d.w / 2, y: d.y + d.h / 2 });

/** connectivity cache: recomputed when roads.rev changes or every CONN_REFRESH_SEC.
 *  A house is connected if it has a path to a door of any same-colour mall;
 *  a mall is connected if any same-colour house has a path to any of its doors. */
function refreshConn(s: GameState, dt: number): void {
  connAcc += dt;
  if (connValid && connRev === s.roads.rev && connAcc < CONN_REFRESH_SEC) return;
  connValid = true;
  connRev = s.roads.rev;
  connAcc = 0;
  const W = s.terrain.width;
  const map = new Map<number, boolean>();
  for (const h of s.houses) map.set(h.id, false);
  for (const d of s.destinations) map.set(d.id, false);
  for (const d of s.destinations) {
    for (const door of d.doors) {
      const doorIdx = idx(door.x, door.y, W);
      for (const h of s.houses) {
        if (h.color !== d.color) continue;
        if (map.get(h.id) && map.get(d.id)) continue;
        if (findPath(s, idx(h.x, h.y, W), doorIdx) !== null) {
          map.set(h.id, true);
          map.set(d.id, true);
        }
      }
    }
  }
  conn = map;
  let unc = 0;
  const check = (id: number, bornAt: number) => {
    if (!map.get(id) && s.time.t - bornAt >= GRACE_SEC) unc++;
  };
  for (const h of s.houses) check(h.id, h.bornAt);
  for (const d of s.destinations) check(d.id, d.bornAt);
  unconnectedCount = unc;
}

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

/** spawn one house of `color`.
 *  Normally: with FOREIGN_HOUSE_CHANCE 3..10 tiles from a random mall of a DIFFERENT colour,
 *  otherwise 3..12 tiles from a random mall of its own colour.
 *  If `anchor` is given (a mall of this colour), always 3..12 tiles from that mall. */
function spawnHouseNear(s: GameState, color: ColorId, anchor?: Destination): boolean {
  const W = s.terrain.width;
  const own = s.destinations.filter((d) => d.color === color);
  const foreign = s.destinations.filter((d) => d.color !== color);
  if (!anchor && own.length === 0) return false;
  const roads = roadTouched(s);
  for (let t = 0; t < 120; t++) {
    let m: Destination;
    let rMin: number, rMax: number;
    if (anchor) { m = anchor; rMin = 3; rMax = 12; }
    else if (foreign.length > 0 && Math.random() < FOREIGN_HOUSE_CHANCE) { m = pick(foreign); rMin = 3; rMax = 10; }
    else { m = pick(own); rMin = 3; rMax = 12; }
    const c = mallCentre(m);
    const a = Math.random() * Math.PI * 2;
    const r = rMin + Math.random() * (rMax - rMin);
    const tx = Math.floor(c.x + r * Math.cos(a));
    const ty = Math.floor(c.y + r * Math.sin(a));
    if (!inside(s, tx, ty)) continue;
    const dist = Math.hypot(tx + 0.5 - c.x, ty + 0.5 - c.y);
    if (dist < rMin || dist > rMax) continue;
    const tile = ty * W + tx;
    if (!canPlaceHouse(s, tile)) continue;
    if (nearRoad(roads, tile, s.terrain)) continue;
    if (placeHouse(s, tile, color).ok) {
      const h = s.houses[s.houses.length - 1];
      emit({ type: 'spawnHouse', houseId: h.id });
      return true;
    }
  }
  return false;
}

/** colour whose malls have the fewest houses relative to their total level (random among ties) */
function pickColour(s: GameState): ColorId | null {
  const houseCnt = [0, 0, 0, 0, 0, 0];
  const levelSum = [0, 0, 0, 0, 0, 0];
  const mallCnt = [0, 0, 0, 0, 0, 0];
  for (const h of s.houses) houseCnt[h.color]++;
  for (const d of s.destinations) { levelSum[d.color] += d.level; mallCnt[d.color]++; }
  let best = Infinity;
  let cands: ColorId[] = [];
  for (let c = 0; c < 6; c++) {
    if (mallCnt[c] === 0 || levelSum[c] === 0) continue;
    const ratio = houseCnt[c] / levelSum[c];
    if (ratio < best) { best = ratio; cands = [c as ColorId]; }
    else if (ratio === best) cands.push(c as ColorId);
  }
  if (cands.length === 0) return null;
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

/** place a new mall anywhere in bounds (random orientation), preferring spots between clusters */
function spawnMall(s: GameState): void {
  const b = s.bounds;
  const W = s.terrain.width;
  const used = new Set(s.destinations.map((d) => d.color));
  let color: ColorId | null = null;
  for (let c = 0; c < 6; c++) if (!used.has(c as ColorId)) { color = c as ColorId; break; }
  if (color === null) color = randInt(0, 5) as ColorId;

  const vertical = Math.random() < 0.5;
  const w = vertical ? 2 : 3, h = vertical ? 3 : 2;
  const xMax = b.x1 - w, yMax = b.y1 - h;
  if (xMax < b.x0 || yMax < b.y0) return;

  let best = -Infinity;
  let bestTile = -1;
  let valid = 0;
  for (let t = 0; t < 1200 && valid < MALL_SAMPLES; t++) {
    const x = randInt(b.x0, xMax), y = randInt(b.y0, yMax);
    const tile = y * W + x;
    if (!canPlaceMall(s, tile, vertical)) continue;
    if (!farFromMalls(s, x, y, w, h)) continue;
    valid++;
    const cx = x + w / 2, cy = y + h / 2;
    let nearest = Infinity;
    for (const d of s.destinations) {
      const c = mallCentre(d);
      nearest = Math.min(nearest, Math.hypot(c.x - cx, c.y - cy));
    }
    const score = nearest === Infinity ? 0 : -Math.abs(nearest - MALL_TARGET_DIST);
    if (score > best) { best = score; bestTile = tile; }
  }
  if (bestTile < 0) return; // no room: the map will grow first
  if (!placeDestination(s, bestTile, color, vertical).ok) return;
  const d = s.destinations[s.destinations.length - 1];
  emit({ type: 'spawnDest', destId: d.id });
  spawnHouseNear(s, color, d);
}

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

/** one growth tick while growing: houses, week counter, maybe a mall, map expansion */
function growthTick(s: GameState): void {
  ticks++;
  growingTicks++;
  if (ticks % 6 === 0) s.growth.week++;
  const count = ticks % 3 === 0 ? 2 : 1;
  let attempted = 0, placed = 0;
  for (let i = 0; i < count; i++) {
    const c = pickColour(s);
    if (c === null) break;
    attempted++;
    if (spawnHouseNear(s, c)) placed++;
  }
  if (s.houses.length >= s.destinations.length * HOUSES_PER_DEST) spawnMall(s);

  const noSpace = attempted > 0 && placed === 0;
  if (noSpace || growingTicks % EXPAND_EVERY_TICKS === 0) expandBounds(s);
}

/** deliveries -> levelProgress, level up, overload -> level down */
function updateMalls(s: GameState, dt: number): void {
  const t = s.time.t;
  const seen = new Map<number, number>();
  for (const d of s.destinations) {
    const prev = lastServed.get(d.id);
    const inc = prev === undefined ? 0 : d.served - prev;
    if (inc > 0) d.levelProgress += inc;
    seen.set(d.id, d.served);

    // level up
    if (d.level < MALL_LEVELS.length && d.levelProgress >= levelCfg(d).next) {
      const oldCfg = levelCfg(d);
      d.level++;
      d.levelProgress = 0;
      d.capacity = levelCfg(d).cap;
      d.levelChangedAt = t;
      emit({ type: 'mallLevelUp', destId: d.id, level: d.level });
      for (let i = 0; i < oldCfg.houses; i++) spawnHouseNear(s, d.color, d);
    }

    // overload -> level down
    d.overloadTime = d.stress > 0.8 ? d.overloadTime + dt : Math.max(0, d.overloadTime - dt * 2);
    if (d.overloadTime >= MALL_DOWNGRADE_SEC && d.level > 1) {
      d.level--;
      d.capacity = levelCfg(d).cap;
      d.pins = Math.min(d.pins, d.capacity);
      d.levelProgress = 0;
      d.overloadTime = 0;
      d.levelChangedAt = t;
      emit({ type: 'mallLevelDown', destId: d.id, level: d.level });
    }
  }
  lastServed = seen;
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
/** Place the starting city: one horizontal mall of colour 0 near the bounds centre + 2 houses at 3..5 tiles.
 *  v3: zeroes bridges/tunnels when the start bounds have no water/hills (unless god mode). */
export function seedInitialCity(state: GameState): void {
  const W = state.terrain.width, H = state.terrain.height;
  const b = state.bounds;
  const cx = Math.floor((b.x0 + b.x1) / 2), cy = Math.floor((b.y0 + b.y1) / 2);

  // mall: spiral search around the bounds centre
  let found = -1;
  for (let r = 0; r <= 12 && found < 0; r++) {
    for (let dy = -r; dy <= r && found < 0; dy++) {
      for (let dx = -r; dx <= r && found < 0; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx - 1 + dx, y = cy - 1 + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        if (canPlaceMall(state, idx(x, y, W), false)) found = idx(x, y, W);
      }
    }
  }
  if (found < 0) { applyStartInventory(state); return; }
  placeDestination(state, found, 0, false);
  const d = state.destinations[state.destinations.length - 1];
  const c = mallCentre(d);

  // two houses at distance 3..5, on different sides (>= 90 deg apart)
  const base = Math.random() * Math.PI * 2;
  const angles = [base, base + Math.PI / 2 + Math.random() * Math.PI];
  for (const ang0 of angles) {
    for (let t = 0; t < 300; t++) {
      const a = ang0 + (Math.random() - 0.5) * 0.6;
      const r = 3 + Math.random() * 2;
      const tx = Math.floor(c.x + r * Math.cos(a));
      const ty = Math.floor(c.y + r * Math.sin(a));
      if (!inside(state, tx, ty)) continue;
      const dist = Math.hypot(tx + 0.5 - c.x, ty + 0.5 - c.y);
      if (dist < 3 || dist > 5) continue;
      if (placeHouse(state, ty * W + tx, d.color).ok) break;
    }
  }
  applyStartInventory(state);
}

/** demand pins, stress, malls/levels, efficiency/stats sampling, growth ticks, milestones */
export function updateGrowth(state: GameState, dt: number): void {
  bindState(state);
  const g = state.growth;
  const st = state.stats;

  refreshConn(state, dt);

  // (b) pins: only connected malls generate demand; soft cap capacity*1.5
  for (const d of state.destinations) {
    const L = levelCfg(d);
    d.capacity = L.cap;
    if (!conn.get(d.id)) continue;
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

  // (c2) mall levels (deliveries, level up, overload downgrade)
  updateMalls(state, dt);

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
  const tripPen = clamp((st.avgTrip - 10) / 20, 0, 1);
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
