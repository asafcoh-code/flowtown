// OWNER: worker "terrain". Implement the body. Keep the exported signature EXACTLY.
import { LAND, WATER, HILL } from '../types';
import type { Terrain, ThemeId, TileKind } from '../types';
import { makeRng, makeNoise2D } from '../core/rng';
import type { Rng } from '../core/rng';

const DIRS4: ReadonlyArray<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const TAU = Math.PI * 2;

interface Ctx {
  w: number;
  h: number;
  tiles: number[];
  rng: Rng;
  nz: (x: number, y: number) => number;
  nz2: (x: number, y: number) => number;
}

/** Map centre safe zone: 9 wide x 7 tall. */
function inSafe(x: number, y: number, w: number, h: number): boolean {
  return Math.abs(x - Math.floor(w / 2)) <= 4 && Math.abs(y - Math.floor(h / 2)) <= 3;
}
function safeIdx(i: number, w: number, h: number): boolean {
  return inSafe(i % w, Math.floor(i / w), w, h);
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const smooth = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

/** Frame: "along" runs the long way of a river/sea, "across" is the perpendicular coordinate. */
interface Frame { horiz: boolean; L: number; A: number; idx: (a: number, c: number) => number; }
function makeFrame(horiz: boolean, w: number, h: number): Frame {
  return horiz
    ? { horiz, L: w, A: h, idx: (a, c) => c * w + a }
    : { horiz, L: h, A: w, idx: (a, c) => a * w + c };
}

function neighbourIdx(i: number, d: [number, number], w: number, h: number): number {
  const x = (i % w) + d[0];
  const y = Math.floor(i / w) + d[1];
  if (x < 0 || y < 0 || x >= w || y >= h) return -1;
  return y * w + x;
}

/** Organic blob growth: repeatedly extend a random member by a random orthogonal neighbour. */
function grow(ctx: Ctx, seed: number, size: number, value: TileKind, canUse: (i: number) => boolean): number {
  const { tiles, rng, w, h } = ctx;
  const members = [seed];
  tiles[seed] = value;
  let guard = size * 40;
  while (members.length < size && guard-- > 0) {
    const m = members[Math.floor(rng() * members.length)];
    const n = neighbourIdx(m, DIRS4[Math.floor(rng() * 4)], w, h);
    if (n >= 0 && canUse(n)) {
      tiles[n] = value;
      members.push(n);
    }
  }
  return members.length;
}

function pickSeed(ctx: Ctx, pred: (i: number) => boolean, tries = 2000): number {
  const N = ctx.w * ctx.h;
  for (let t = 0; t < tries; t++) {
    const i = Math.floor(ctx.rng() * N);
    if (pred(i)) return i;
  }
  return -1;
}

function addClusters(ctx: Ctx, count: number, budget: number, value: TileKind, canUse: (i: number) => boolean): void {
  for (let k = 0; k < count; k++) {
    const size = Math.max(4, Math.round((budget / count) * (0.8 + 0.4 * ctx.rng())));
    const seed = pickSeed(ctx, canUse);
    if (seed < 0) return;
    grow(ctx, seed, size, value, canUse);
  }
}

/**
 * Paint a river of ~bw tiles across along the centreline. Each column is bw rows tall and is
 * merged with the previous column's span, so consecutive columns always share an orthogonal
 * edge (4-connected). This keeps the clean-up pass from cutting diagonal sections.
 */
function paintInto(mask: Uint8Array, fr: Frame, centre: (a: number) => number, bw: number): void {
  let prevLo = -1, prevHi = -1;
  for (let a = 0; a < fr.L; a++) {
    const c = centre(a);
    const lo = Math.round(c - bw / 2);
    const hi = lo + bw - 1;
    const top = Math.max(0, prevLo < 0 ? lo : Math.min(lo, prevLo));
    const bottom = Math.min(fr.A - 1, prevLo < 0 ? hi : Math.max(hi, prevHi));
    for (let k = top; k <= bottom; k++) mask[fr.idx(a, k)] = 1;
    prevLo = lo;
    prevHi = hi;
  }
}

function applyMask(ctx: Ctx, mask: Uint8Array, value: TileKind): void {
  for (let i = 0; i < mask.length; i++) if (mask[i]) ctx.tiles[i] = value;
}

function landFree(ctx: Ctx): (i: number) => boolean {
  return (i) => ctx.tiles[i] === LAND && !safeIdx(i, ctx.w, ctx.h);
}

// ------------------------------------------------------------------ meadow ----
function genMeadow(ctx: Ctx): void {
  const { w, h, rng, nz } = ctx;
  const horiz = rng() < 0.5;
  const fr = makeFrame(horiz, w, h);
  const hzAcross = horiz ? 3 : 4;
  const d = hzAcross + 3; // min distance of river centre from map centre across the safe zone
  const cA = Math.floor(fr.A / 2);
  const maxOff = Math.max(d, Math.floor(fr.A / 2) - 5);
  const off = clamp(6 + Math.floor(rng() * 7), d, maxOff); // 6..12 tiles from centre
  const sign = rng() < 0.5 ? -1 : 1;
  const bw = rng() < 0.5 ? 2 : 3;
  const ph = rng() * TAU;
  const period = fr.L * (0.4 + rng() * 0.3);
  const centre = (a: number): number => {
    let dev = sign * off
      + 2 * Math.sin((TAU * a) / period + ph)
      + 1.5 * (nz(a * 0.08, 2.5) * 2 - 1);
    if (sign * dev < d) dev = sign * d;
    return clamp(cA + dev, 2, fr.A - 3);
  };
  const mask = new Uint8Array(w * h);
  paintInto(mask, fr, centre, bw);
  applyMask(ctx, mask, WATER);

  addClusters(ctx, 2 + Math.floor(rng() * 3), 0.04 * w * h, HILL, landFree(ctx));
}

// ------------------------------------------------------------------ coast ----
function genCoast(ctx: Ctx): void {
  const { w, h, rng, nz, tiles } = ctx;
  const N = w * h;
  const bottom = rng() < 0.5;
  const L = bottom ? w : h;       // along the shoreline
  const D = bottom ? h : w;       // depth dimension (distance from the sea edge)
  const frac = 0.17 + rng() * 0.02;

  const raw: number[] = [];
  for (let a = 0; a < L; a++) {
    raw.push(4 * (nz(a * 0.12, 3.1) - 0.5) + 1.5 * (nz(a * 0.45, 8.7) - 0.5));
  }
  const mean = raw.reduce((s, v) => s + v, 0) / L;
  const prof = raw.map((v) => clamp(Math.round(v - mean + frac * D), 1, D - 4));

  const along = (i: number): number => (bottom ? i % w : Math.floor(i / w));
  const dep = (i: number): number => (bottom ? h - 1 - Math.floor(i / w) : w - 1 - (i % w));
  const seaPos = (a: number, dd: number): number => (bottom ? (h - 1 - dd) * w + a : a * w + (w - 1 - dd));

  for (let a = 0; a < L; a++) {
    for (let dd = 0; dd < prof[a]; dd++) tiles[seaPos(a, dd)] = WATER;
  }

  // 1-2 small islands, 3-5 tiles offshore
  const nIslands = 1 + Math.floor(rng() * 2);
  for (let k = 0; k < nIslands; k++) {
    let seed = -1;
    for (let t = 0; t < 600 && seed < 0; t++) {
      const a = Math.floor(rng() * L);
      const dd = prof[a] - 4 - Math.floor(rng() * 3);
      if (dd < 1) continue;
      const s = seaPos(a, dd);
      if (tiles[s] === WATER) seed = s;
    }
    if (seed < 0) continue;
    const size = 3 + Math.floor(rng() * 6);
    grow(ctx, seed, size, LAND, (i) => {
      if (tiles[i] !== WATER) return false;
      const dd = dep(i);
      return dd >= 1 && dd <= prof[along(i)] - 3;
    });
  }

  // ~3% inland hills
  const inlandFree = (i: number): boolean =>
    tiles[i] === LAND && !safeIdx(i, w, h) && dep(i) >= prof[along(i)] + 3;
  addClusters(ctx, 2, 0.03 * N, HILL, inlandFree);
}

// -------------------------------------------------------------- highlands ----
function genHighlands(ctx: Ctx): void {
  const { w, h, nz, nz2, tiles } = ctx;
  const N = w * h;
  const field = new Float64Array(N);
  const cand: number[] = [];
  for (let i = 0; i < N; i++) {
    const x = i % w, y = Math.floor(i / w);
    field[i] = nz(x * 0.13, y * 0.13) * 0.7 + nz2(x * 0.31 + 5.5, y * 0.31) * 0.3;
    if (tiles[i] === LAND && !safeIdx(i, w, h)) cand.push(i);
  }
  // Top ~13.5% of the noise field becomes hills (organic blobs).
  const sorted = cand.map((i) => field[i]).sort((p, q) => p - q);
  const thr = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.865))];
  for (const i of cand) if (field[i] >= thr) tiles[i] = HILL;

  // 2 lakes, 6-20 tiles each
  const free = landFree(ctx);
  for (let k = 0; k < 2; k++) {
    const seed = pickSeed(ctx, free);
    if (seed < 0) break;
    grow(ctx, seed, 6 + Math.floor(ctx.rng() * 15), WATER, free);
  }
}

// ------------------------------------------------------------------ delta ----
function genDelta(ctx: Ctx): void {
  const { w, h, rng } = ctx;
  const N = w * h;
  const horiz = rng() < 0.5;
  const fr = makeFrame(horiz, w, h);
  const hzAlong = horiz ? 4 : 3;  // safe zone half-size along the river direction
  const hzAcross = horiz ? 3 : 4; // safe zone half-size across
  const d = hzAcross + 3;
  const cA = Math.floor(fr.A / 2);
  const mid = Math.floor(fr.L / 2);
  const aR = mid - hzAlong;       // branches must be fully past the safe zone column at aR..
  const sA = Math.max(2, Math.min(mid - 12, aR - 3)); // split point (trunk ends here)
  const eA = clamp(cA + Math.floor(rng() * 7) - 3, 2, fr.A - 3); // trunk entry

  // Branch offsets: all keep |offset| >= d so they never cross the safe zone.
  const offs: number[] = [-d, d];
  if (rng() < 0.5) {
    if (cA + 2 * d <= fr.A - 3) offs.push(2 * d);
    else if (cA - 2 * d >= 2) offs.push(-2 * d);
  }
  const farC = offs.map((o) => clamp(cA + o + Math.sign(o) * rng() * 3, 2, fr.A - 3));

  const trunk = (a: number): number => eA + (cA - eA) * smooth(a / sA);
  const branch = (k: number, a: number): number => {
    if (a <= sA) return trunk(a);
    if (a <= aR) return cA + offs[k] * smooth((a - sA) / (aR - sA));
    const base = cA + offs[k];
    const u = clamp((a - aR) / (fr.L - 1 - aR), 0, 1);
    return base + (farC[k] - base) * u;
  };

  // Pick branch width (2..4) whose water share is closest to 18%.
  const target = 0.18 * N;
  let bestMask: Uint8Array | null = null;
  let bestDiff = Infinity;
  for (const bw of [2, 3, 4]) {
    const mask = new Uint8Array(N);
    for (let k = 0; k < offs.length; k++) {
      paintInto(mask, fr, (a) => branch(k, a), bw);
    }
    let count = 0;
    for (let i = 0; i < N; i++) count += mask[i];
    const diff = Math.abs(count - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestMask = mask;
    }
  }
  if (bestMask) applyMask(ctx, bestMask, WATER);

  addClusters(ctx, 1 + Math.floor(rng() * 2), 0.02 * N, HILL, landFree(ctx));
}

// --------------------------------------------------------------- finalize ----
function finalize(ctx: Ctx): void {
  const { w, h, tiles } = ctx;
  const N = w * h;

  // 1. centre safe zone is always land
  for (let i = 0; i < N; i++) if (safeIdx(i, w, h)) tiles[i] = LAND;

  // 2. clean-up: isolated water/hill (fewer than 2 orthogonal same-kind neighbours) -> land
  const snap = tiles.slice();
  for (let i = 0; i < N; i++) {
    const k = snap[i];
    if (k === LAND) continue;
    let same = 0;
    for (const d of DIRS4) {
      const n = neighbourIdx(i, d, w, h);
      if (n >= 0 && snap[n] === k) same++;
    }
    if (same < 2) tiles[i] = LAND;
  }

  // 3. guarantee >= 65% land (only triggers on unusual sizes)
  let nonLand = 0;
  for (let i = 0; i < N; i++) if (tiles[i] !== LAND) nonLand++;
  const maxNonLand = Math.floor(N * 0.35);
  if (nonLand > maxNonLand) {
    const cx = (w - 1) / 2, cy = (h - 1) / 2;
    const cands: number[] = [];
    for (let i = 0; i < N; i++) if (tiles[i] !== LAND) cands.push(i);
    const distOf = (i: number): number => Math.hypot((i % w) - cx, Math.floor(i / w) - cy);
    cands.sort((p, q) => distOf(q) - distOf(p));
    for (const i of cands) {
      if (nonLand <= maxNonLand) break;
      tiles[i] = LAND;
      nonLand--;
    }
  }
}

/**
 * Deterministically generate a map for (seed, theme). tiles[i] is 0 land / 1 water / 2 hill.
 * See the worker brief for theme rules.
 */
export function generateTerrain(seed: number, theme: ThemeId, width: number, height: number): Terrain {
  const w = width, h = height;
  let th = 0;
  for (let k = 0; k < theme.length; k++) th = (Math.imul(th, 31) + theme.charCodeAt(k)) | 0;
  const mixed = (Math.imul(seed | 0, 0x9e3779b1) ^ th) >>> 0;
  const rng = makeRng(mixed);
  const nzSeed = Math.floor(rng() * 1e9);
  const ctx: Ctx = {
    w,
    h,
    tiles: new Array<number>(w * h).fill(LAND),
    rng,
    nz: makeNoise2D(nzSeed),
    nz2: makeNoise2D(nzSeed + 101),
  };

  switch (theme) {
    case 'coast': genCoast(ctx); break;
    case 'highlands': genHighlands(ctx); break;
    case 'delta': genDelta(ctx); break;
    case 'meadow':
    default: genMeadow(ctx); break;
  }

  finalize(ctx);
  return { width: w, height: h, tiles: ctx.tiles };
}
