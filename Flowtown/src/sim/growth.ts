// OWNER: worker "growth". Keep exported signatures EXACTLY. Helpers may be added.
import type { ColorId, GameState, Terrain, UpgradeOption } from '../types';
import {
  PIN_RATE_PER_HOUSE, GROWTH_INTERVAL, GROWTH_MIN_EFFICIENCY, HOUSES_PER_DEST,
  STATS_SAMPLE_SEC, STATS_HISTORY, MILESTONES, WEEKLY_ROADS,
} from '../config';
import { emit } from '../core/events';
import { idx, posOf, inBounds, DIRS8 } from '../core/grid';
import { findPath } from '../world/roads';
import { canPlaceHouse, canPlaceDest, placeHouse, placeDestination } from '../world/buildings';

const GRACE_SEC = 30;
const CONN_REFRESH_SEC = 2;

const MILESTONE_POOL: UpgradeOption[] = [
  { key: 'bridges', amount: 3, label: '3 Bridges' },
  { key: 'tunnels', amount: 2, label: '2 Tunnels' },
  { key: 'motorways', amount: 1, label: 'Motorway' },
  { key: 'roundabouts', amount: 1, label: 'Roundabout' },
  { key: 'lights', amount: 2, label: '2 Traffic lights' },
  { key: 'roads', amount: 15, label: '15 extra roads' },
];

// ------------------------------------------------------- module state -----
// Reset whenever a different GameState object is passed in.
let cur: GameState | null = null;
let sampleAcc = 0;
let lastDeliveries = 0;
let ticks = 0;
let connValid = false;
let connRev = -1;
let connAcc = 0;
let conn = new Map<number, boolean>();
let unconnectedCount = 0;

function bindState(s: GameState): void {
  if (cur === s) return;
  cur = s;
  sampleAcc = 0;
  lastDeliveries = s.stats.deliveries;
  ticks = 0;
  connValid = false;
  connRev = -1;
  connAcc = 0;
  conn = new Map();
  unconnectedCount = 0;
}

// ------------------------------------------------------------- helpers ----
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
/** random integer in [lo, hi] */
const randInt = (lo: number, hi: number): number => lo + Math.floor(Math.random() * (hi - lo + 1));

/** connectivity cache: recomputed when roads.rev changes or every CONN_REFRESH_SEC */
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
    const doorIdx = idx(d.door.x, d.door.y, W);
    for (const h of s.houses) {
      if (h.color !== d.color) continue;
      if (map.get(h.id) && map.get(d.id)) continue;
      if (findPath(s, idx(h.x, h.y, W), doorIdx) !== null) {
        map.set(h.id, true);
        map.set(d.id, true);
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

/** spawn one house of `color` within radius 9 of one of its destinations. */
function spawnHouseNear(s: GameState, color: ColorId): boolean {
  const dests = s.destinations.filter((d) => d.color === color);
  if (dests.length === 0) return false;
  const d = dests[randInt(0, dests.length - 1)];
  const W = s.terrain.width;
  const cx = d.x + 1, cy = d.y + 1; // footprint centre (corner point)
  const roads = roadTouched(s);
  for (let t = 0; t < 80; t++) {
    const tx = d.x + 1 + randInt(-9, 9);
    const ty = d.y + 1 + randInt(-9, 9);
    if (!inBounds(tx, ty, s.terrain)) continue;
    const dist = Math.hypot(tx + 0.5 - cx, ty + 0.5 - cy);
    if (dist < 3 || dist > 9) continue;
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

/** colour whose destination has the fewest houses per destination (random among ties) */
function pickColour(s: GameState): ColorId | null {
  const houseCnt = [0, 0, 0, 0, 0, 0];
  const destCnt = [0, 0, 0, 0, 0, 0];
  for (const h of s.houses) houseCnt[h.color]++;
  for (const d of s.destinations) destCnt[d.color]++;
  let best = Infinity;
  let cands: ColorId[] = [];
  for (let c = 0; c < 6; c++) {
    if (destCnt[c] === 0) continue;
    const ratio = houseCnt[c] / destCnt[c];
    if (ratio < best) { best = ratio; cands = [c as ColorId]; }
    else if (ratio === best) cands.push(c as ColorId);
  }
  if (cands.length === 0) return null;
  return cands[randInt(0, cands.length - 1)];
}

function spawnDestination(s: GameState): void {
  const W = s.terrain.width, H = s.terrain.height;
  // colour: next unused, else random existing
  const used = new Set(s.destinations.map((d) => d.color));
  let color: ColorId | null = null;
  for (let c = 0; c < 6; c++) if (!used.has(c as ColorId)) { color = c as ColorId; break; }
  if (color === null) {
    if (s.destinations.length === 0) return;
    color = s.destinations[randInt(0, s.destinations.length - 1)].color;
  }
  // centroid of all buildings
  let sx = 0, sy = 0, n = 0;
  for (const h of s.houses) { sx += h.x; sy += h.y; n++; }
  for (const d of s.destinations) { sx += d.x; sy += d.y; n++; }
  const ccx = n ? sx / n : W / 2, ccy = n ? sy / n : H / 2;

  const minX = 3, maxX = W - 5, minY = 3, maxY = H - 5;
  let found = -1;
  for (const R of [16, 32, Math.max(W, H)]) {
    for (let t = 0; t < 200 && found < 0; t++) {
      const tx = Math.round(ccx + randInt(-R, R));
      const ty = Math.round(ccy + randInt(-R, R));
      if (tx < minX || tx > maxX || ty < minY || ty > maxY) continue;
      if (s.destinations.some((d) => Math.hypot(d.x - tx, d.y - ty) < 6)) continue;
      const tile = ty * W + tx;
      if (canPlaceDest(s, tile)) found = tile;
    }
    if (found >= 0) break;
  }
  if (found < 0) return;
  if (!placeDestination(s, found, color).ok) return;
  const d = s.destinations[s.destinations.length - 1];
  emit({ type: 'spawnDest', destId: d.id });
  spawnHouseNear(s, color);
}

/** one growth tick while growing: houses, week counter, maybe a destination */
function growthSpawn(s: GameState): void {
  ticks++;
  if (ticks % 6 === 0) s.growth.week++;
  const count = ticks % 3 === 0 ? 2 : 1;
  for (let i = 0; i < count; i++) {
    const c = pickColour(s);
    if (c === null) break;
    spawnHouseNear(s, c);
  }
  if (s.houses.length >= s.destinations.length * HOUSES_PER_DEST) spawnDestination(s);
}

// ------------------------------------------------------------- exports ----
/** Place the starting city (1 destination + 2 houses of the same colour near the map centre). */
export function seedInitialCity(state: GameState): void {
  const W = state.terrain.width, H = state.terrain.height;
  const cx = Math.floor(W / 2), cy = Math.floor(H / 2);

  // destination: search outward from top-left = centre - 1
  let destTile = -1;
  for (let r = 0; r <= 12 && destTile < 0; r++) {
    for (let dy = -r; dy <= r && destTile < 0; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx - 1 + dx, y = cy - 1 + dy;
        if (!inBounds(x, y, state.terrain)) continue;
        if (canPlaceDest(state, idx(x, y, W))) { destTile = idx(x, y, W); break; }
      }
    }
  }
  if (destTile < 0) return;
  placeDestination(state, destTile, 0);
  const d = state.destinations[0];
  const dcx = d.x + 1, dcy = d.y + 1;

  // two houses at distance 4..6, on different sides (>= 90 deg apart)
  const base = Math.random() * Math.PI * 2;
  const angles = [base, base + Math.PI / 2 + Math.random() * Math.PI];
  for (const ang0 of angles) {
    for (let t = 0; t < 300; t++) {
      const a = ang0 + (Math.random() - 0.5) * 0.6;
      const r = 4 + Math.random() * 2;
      const tx = Math.floor(dcx + r * Math.cos(a));
      const ty = Math.floor(dcy + r * Math.sin(a));
      if (!inBounds(tx, ty, state.terrain)) continue;
      const dist = Math.hypot(tx + 0.5 - dcx, ty + 0.5 - dcy);
      if (dist < 4 || dist > 6) continue;
      if (placeHouse(state, ty * W + tx, 0).ok) break;
    }
  }
}

/** demand pins, stress, efficiency/stats sampling, growth ticks, milestones */
export function updateGrowth(state: GameState, dt: number): void {
  bindState(state);
  const g = state.growth;
  const st = state.stats;

  refreshConn(state, dt);

  // (b) pins
  const houseCnt = [0, 0, 0, 0, 0, 0];
  for (const h of state.houses) houseCnt[h.color]++;
  for (const d of state.destinations) {
    if (!conn.get(d.id)) continue;
    d.demandAcc += PIN_RATE_PER_HOUSE * Math.max(1, houseCnt[d.color]) * dt;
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

  // (d) efficiency
  const nDest = state.destinations.length;
  let avgStress = 0;
  if (nDest > 0) {
    for (const d of state.destinations) avgStress += d.stress;
    avgStress /= nDest;
  }
  const total = state.houses.length + nDest;
  const unc = total > 0 ? Math.min(1, unconnectedCount / total) : 0;
  const tripPen = clamp((st.avgTrip - 20) / 40, 0, 1);
  const effTarget = 100 - 60 * avgStress - 45 * unc - 15 * tripPen;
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
      growthSpawn(state);
    }
  }

  // (g) milestones (god mode has everything: skipped)
  if (!state.settings.unlimited && !state.pendingUpgrade && st.deliveries >= g.nextMilestone) {
    const n = MILESTONE_POOL.length;
    const a = randInt(0, n - 1);
    let b = randInt(0, n - 2);
    if (b >= a) b++;
    state.pendingUpgrade = { options: [{ ...MILESTONE_POOL[a] }, { ...MILESTONE_POOL[b] }] };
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
