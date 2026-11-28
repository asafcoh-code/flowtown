// Flowtown renderer: soft pastel flat style on Canvas 2D.
// All world drawing happens in tile units after a camera transform.
import type { GameState, UIState, RoadEdge, Car, House, Destination, SpecialKind, Bounds, TilePos, Camera } from '../types';
import { WATER, HILL } from '../types';
import { THEMES, BUILDING_COLORS, BUILDING_COLORS_DARK, FONT } from '../config';
import type { ThemePalette } from '../config';
import { onEvent } from '../core/events';

export interface Renderer {
  /** draw one frame. now = performance.now()/1000 (real seconds, for ambient animation) */
  render(state: GameState, ui: UIState, now: number): void;
  /** call when the window resizes (handles devicePixelRatio) */
  resize(): void;
}

const TAU = Math.PI * 2;
const TILE_PX = 32;               // terrain cache resolution (px per tile)
const BRIDGE_EDGE = '#56728a';    // blue-grey bridge outline
const MOTOR_EDGE = '#343b45';
const MOTOR_FILL = '#7d8591';
const TUNNEL_PORTAL = 'rgba(35,40,50,0.85)';
const GREEN_HEX = '#4cb07a';
const AMBER_HEX = '#f2b33d';
const HEAT_BUCKETS = 8;
const SLOT_COLS = 8;          // shoppers per queue row (8 keeps a full L5 mall to 2 rows)
const QUEUE_DX = 0.15;        // horizontal spacing in the queue
const QUEUE_DY = 0.22;        // row spacing in the queue
const INSET_PX = 28;          // off-screen alert chip inset from viewport edge
const ANIM_MAX = 200;
const HOP_SEC = 0.5;          // pickup hop duration
const FLOAT_SEC = 0.9;        // "+1" float duration (after hop)
const DROP_SEC = 0.4;         // dropoff house pulse
const LEVEL_SEC = 1.4;        // level-up label duration
const STRESS_LO = '#f2b33d';
const STRESS_HI = '#e5484d';
const ISLAND = '#9ccf8f';
const RED_HEX = '#e5484d';
const FRAC = [0.55, 0.68, 0.8, 0.9, 1.0] as const;   // mall building size per level
const MALL_MARGIN = 0.3;                              // apron margin around the building
const PIN_MAX = 18;
const CAR_DIMS: [number, number][] = [[0.42, 0.24], [0.5, 0.25], [0.56, 0.28]]; // hatch, sedan, van (length x width)
const CAR_WINDOW = 'rgba(30,40,55,0.75)';
const CAR_TAIL_OFF = '#b33';
const CAR_TAIL_ON = '#ff3b30';
const CAR_HEAD = '#fff6d5';

// ------------------------------------------------------------ colour utils ----
type RGB = [number, number, number];
const rgbMemo = new Map<string, RGB>();
function rgbOf(hex: string): RGB {
  let c = rgbMemo.get(hex);
  if (c) return c;
  const n = parseInt(hex.slice(1), 16);
  c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  rgbMemo.set(hex, c);
  return c;
}
/** mix two #rrggbb colours (t = share of b) -> css rgb() */
function mixHex(a: string, b: string, t: number): string {
  const A = rgbOf(a), B = rgbOf(b);
  const r = Math.round(A[0] + (B[0] - A[0]) * t);
  const g = Math.round(A[1] + (B[1] - A[1]) * t);
  const bl = Math.round(A[2] + (B[2] - A[2]) * t);
  return `rgb(${r},${g},${bl})`;
}
function alphaHex(hex: string, a: number): string {
  const c = rgbOf(hex);
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
}

// per-colour strings, computed once
const ROOF = BUILDING_COLORS.map((c) => mixHex(c, '#ffffff', 0.35));
const ROOF_HI = BUILDING_COLORS.map((c) => mixHex(c, '#ffffff', 0.22));
const LOT = BUILDING_COLORS.map((c) => mixHex(c, '#ffffff', 0.5));
const CABIN = BUILDING_COLORS.map((c) => mixHex(c, '#000000', 0.18));
const TAB = BUILDING_COLORS.map((c) => mixHex(c, '#000000', 0.3));
const STRESS_STEPS = 20;
const STRESS_COL = Array.from({ length: STRESS_STEPS + 1 }, (_, i) => mixHex(STRESS_LO, STRESS_HI, i / STRESS_STEPS));

// -------------------------------------------------------------- math utils ----
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clampRange = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const num = (v: unknown, d: number): number => (typeof v === 'number' && isFinite(v) ? v : d);
function easeOutBack(x: number): number {
  const c1 = 1.70158, c3 = c1 + 1;
  const t = x - 1;
  return 1 + c3 * t * t * t + c1 * t * t;
}
function easeOutCubic(x: number): number {
  const t = 1 - x;
  return 1 - t * t * t;
}
function mallLevel(l: unknown): number {
  const v = Math.floor(num(l, 1));
  return v >= 1 && v <= FRAC.length ? v : 1;
}
/** cheap deterministic hash for tile indices */
function hash(i: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// ------------------------------------------------------------ v3 helpers ----
const GREEN_RGB = rgbOf(GREEN_HEX);
const AMBER_RGB = rgbOf(AMBER_HEX);
const RED_RGB = rgbOf(RED_HEX);
/** congestion colour: green (<0.15) -> amber (~0.45) -> red (>=0.8) */
function heatColor(c: number): string {
  const v = clamp01(c);
  let a: RGB = GREEN_RGB, b: RGB = GREEN_RGB, t = 0;
  if (v < 0.15) { a = GREEN_RGB; b = GREEN_RGB; }
  else if (v < 0.45) { a = GREEN_RGB; b = AMBER_RGB; t = (v - 0.15) / 0.3; }
  else if (v < 0.8) { a = AMBER_RGB; b = RED_RGB; t = (v - 0.45) / 0.35; }
  else { a = RED_RGB; b = RED_RGB; }
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const gg = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r},${gg},${bl})`;
}
const HEAT_BUCKET_COL: string[] = Array.from({ length: HEAT_BUCKETS }, (_, k) => heatColor((k + 0.5) / HEAT_BUCKETS));
function easeInOut(x: number): number {
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}
/** tiny person icon (head + rounded body), feet at (x,y). Adds to the current path. */
function personPath(g: CanvasRenderingContext2D, x: number, y: number): void {
  circSub(g, x, y - 0.19, 0.055);
  rrSub(g, x - 0.045, y - 0.13, 0.09, 0.11, 0.03);
}
function fillPerson(g: CanvasRenderingContext2D, x: number, y: number, fill: string): void {
  g.beginPath();
  personPath(g, x, y);
  g.fillStyle = fill;
  g.fill();
  g.strokeStyle = '#ffffff';
  g.lineWidth = 0.015;
  g.stroke();
}
/** striped awning along a horizontal edge (y = top of the strip) */
function awning(g: CanvasRenderingContext2D, col: string, x: number, y: number, w: number, h: number, n: number): void {
  const sw = (w - 0.16) / n;
  for (let k = 0; k < n; k++) {
    g.fillStyle = k % 2 === 0 ? col : '#ffffff';
    g.fillRect(x + 0.08 + k * sw, y - 0.02, sw, h);
  }
}
/** 5-point star sub-path */
function starPath(g: CanvasRenderingContext2D, cx: number, cy: number, R: number, r: number): void {
  for (let k = 0; k < 10; k++) {
    const rad = k % 2 === 0 ? R : r;
    const a = -Math.PI / 2 + (k * Math.PI) / 5;
    const px = cx + Math.cos(a) * rad, py = cy + Math.sin(a) * rad;
    if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
}
/** per-level mall illustration inside the building box (lvl 1..5) */
function drawMallArt(g: CanvasRenderingContext2D, lvl: number, ci: number, col: string, dark: string,
  bx: number, by: number, bw: number, bh: number, cx: number, cy: number): void {
  const ri = 0.08;
  const rx = bx + ri, ry = by + ri, rw = bw - 2 * ri, rh = bh - 2 * ri;
  if (lvl === 1) {
    // corner shop: striped awning on the front (bottom) edge + tiny door
    awning(g, col, bx, by + bh, bw, 0.12, 6);
    fillRR(g, bx + bw - 0.32, by + bh - 0.2, 0.12, 0.14, 0.02, 'rgba(40,30,20,0.4)');
  } else if (lvl === 2) {
    // store: darker sign band with three white dots, awning stripe
    fillRR(g, rx, ry, rw, 0.16, 0.03, dark);
    g.beginPath();
    for (let k = -1; k <= 1; k++) circSub(g, cx + k * 0.1, ry + 0.08, 0.025);
    g.fillStyle = '#ffffff';
    g.fill();
    awning(g, col, bx, by + bh, bw, 0.12, 8);
  } else if (lvl === 3) {
    // shopping centre: two connected blocks, skylight lines, rooftop AC units
    const split = bx + bw * 0.52;
    fillRR(g, split + 0.03, ry + 0.02, bx + bw - 0.1 - (split + 0.03), rh - 0.04, 0.06, ROOF_HI[ci]);
    g.strokeStyle = 'rgba(0,0,0,0.12)';
    g.lineWidth = 0.02;
    g.beginPath();
    g.moveTo(split, ry);
    g.lineTo(split, ry + rh);
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.7)';
    g.lineWidth = 0.02;
    g.beginPath();
    for (let x = bx + 0.14; x < split - 0.1; x += 0.2) {
      g.moveTo(x, ry + 0.12);
      g.lineTo(x, ry + rh - 0.12);
    }
    g.stroke();
    g.fillStyle = '#cfc7b3';
    g.beginPath();
    for (let x = split + 0.12; x < bx + bw - 0.22; x += 0.22) g.rect(x, ry + rh - 0.2, 0.1, 0.1);
    g.fill();
  } else if (lvl === 4) {
    // mall: roof tier, central glass atrium with grid lines, antenna with flag
    fillRR(g, bx + 0.22, by + 0.22, bw - 0.44, bh - 0.44, 0.1, ROOF_HI[ci]);
    strokeRR(g, bx + 0.22, by + 0.22, bw - 0.44, bh - 0.44, 0.1, 'rgba(0,0,0,0.08)', 0.02);
    const aw = bw * 0.42, ah = bh * 0.42, ax = cx - aw / 2, ay = cy - ah / 2;
    fillRR(g, ax, ay, aw, ah, 0.08, 'rgba(214,236,244,0.95)');
    g.strokeStyle = 'rgba(110,140,160,0.6)';
    g.lineWidth = 0.015;
    g.beginPath();
    for (let k = 1; k <= 2; k++) {
      const gx = ax + (aw * k) / 3, gy = ay + (ah * k) / 3;
      g.moveTo(gx, ay + 0.03);
      g.lineTo(gx, ay + ah - 0.03);
      g.moveTo(ax + 0.03, gy);
      g.lineTo(ax + aw - 0.03, gy);
    }
    g.stroke();
    const flagX = bx + bw - 0.25;
    g.strokeStyle = dark;
    g.lineWidth = 0.025;
    g.beginPath();
    g.moveTo(flagX, by + 0.1);
    g.lineTo(flagX, by - 0.3);
    g.stroke();
    g.fillStyle = col;
    g.beginPath();
    g.moveTo(flagX, by - 0.3);
    g.lineTo(flagX + 0.2, by - 0.25);
    g.lineTo(flagX, by - 0.2);
    g.closePath();
    g.fill();
  } else {
    // mega mall: two tiers, glass dome with highlight, corner towers, rooftop sign with star
    fillRR(g, bx + 0.22, by + 0.22, bw - 0.44, bh - 0.44, 0.1, ROOF_HI[ci]);
    strokeRR(g, bx + 0.22, by + 0.22, bw - 0.44, bh - 0.44, 0.1, 'rgba(0,0,0,0.08)', 0.02);
    const tw = 0.14;
    const towers: [number, number][] = [
      [bx + 0.1, by + 0.1], [bx + bw - 0.1 - tw, by + 0.1],
      [bx + 0.1, by + bh - 0.1 - tw], [bx + bw - 0.1 - tw, by + bh - 0.1 - tw],
    ];
    for (const [tx, ty] of towers) fillRR(g, tx, ty, tw, tw, 0.03, dark);
    const dr = Math.min(bw, bh) * 0.24;
    g.beginPath();
    circSub(g, cx, cy, dr);
    g.fillStyle = 'rgba(220,240,248,0.95)';
    g.fill();
    g.strokeStyle = dark;
    g.lineWidth = 0.02;
    g.stroke();
    g.beginPath();
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 0.05;
    g.arc(cx, cy, dr * 0.6, Math.PI * 1.1, Math.PI * 1.4);
    g.stroke();
    fillRR(g, cx - 0.26, by - 0.14, 0.52, 0.22, 0.05, '#ffffff');
    g.beginPath();
    starPath(g, cx, by - 0.03, 0.08, 0.034);
    g.fillStyle = col;
    g.fill();
  }
}
/** world-space alert visuals for one mall: alert 1 amber glow, alert 2 red ring + bouncing badge */
function drawMallAlert(g: CanvasRenderingContext2D, d: Destination, now: number): void {
  const alert = d.alert;
  if (alert !== 1 && alert !== 2) return;
  const fx = num(d.x, 0), fy = num(d.y, 0);
  const fw = num(d.w, 3) > 0 ? num(d.w, 3) : 3;
  const fh = num(d.h, 2) > 0 ? num(d.h, 2) : 2;
  const p = 0.24;
  const pulse = 0.5 + 0.5 * Math.sin(TAU * 1.2 * now);
  g.lineCap = 'round';
  if (alert === 1) {
    const a = 0.3 + 0.35 * pulse;
    g.strokeStyle = `rgba(242,163,61,${(a * 0.35).toFixed(3)})`;
    g.lineWidth = 0.34;
    g.beginPath();
    rrSub(g, fx - p, fy - p, fw + 2 * p, fh + 2 * p, 0.5);
    g.stroke();
    g.strokeStyle = `rgba(242,163,61,${a.toFixed(3)})`;
    g.lineWidth = 0.12;
    g.beginPath();
    rrSub(g, fx - p, fy - p, fw + 2 * p, fh + 2 * p, 0.5);
    g.stroke();
  } else {
    const a = 0.55 + 0.45 * pulse;
    g.strokeStyle = `rgba(229,72,77,${(a * 0.3).toFixed(3)})`;
    g.lineWidth = 0.34;
    g.beginPath();
    rrSub(g, fx - p, fy - p, fw + 2 * p, fh + 2 * p, 0.5);
    g.stroke();
    g.strokeStyle = `rgba(229,72,77,${a.toFixed(3)})`;
    g.lineWidth = 0.12;
    g.beginPath();
    rrSub(g, fx - p, fy - p, fw + 2 * p, fh + 2 * p, 0.5);
    g.stroke();
    // bouncing "!" badge above the mall (0.12 tiles, 2 Hz)
    const bounce = 0.12 * (0.5 + 0.5 * Math.sin(TAU * 2 * now));
    // top-right corner, so it never covers the count pill above the mall centre
    const bcx = fx + fw + 0.12, bcy = fy - 0.12 - bounce;
    g.beginPath();
    circSub(g, bcx, bcy, 0.32);
    g.fillStyle = RED_HEX;
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 0.03;
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = `bold 0.4px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('!', bcx, bcy + 0.02);
    g.textAlign = 'start';
    g.textBaseline = 'alphabetic';
  }
  g.lineCap = 'round';
}
/** screen-space arrow chips at the viewport edge for alerting malls whose centre is off-screen */
function drawOffscreenAlerts(g: CanvasRenderingContext2D, dests: Destination[], cam: Camera, vw: number, vh: number, now: number): void {
  const z = Math.max(0.0001, cam.zoom);
  const hx = vw / 2 - INSET_PX, hy = vh / 2 - INSET_PX;
  if (!(hx > 0 && hy > 0)) return;
  for (const d of dests) {
    const alert = d.alert;
    if (alert !== 1 && alert !== 2) continue;
    const fw = num(d.w, 3) > 0 ? num(d.w, 3) : 3;
    const fh = num(d.h, 2) > 0 ? num(d.h, 2) : 2;
    const wx = num(d.x, 0) + fw / 2, wy = num(d.y, 0) + fh / 2;
    const sx = (wx - cam.x) * z + vw / 2, sy = (wy - cam.y) * z + vh / 2;
    if (!isFinite(sx) || !isFinite(sy)) continue;
    if (sx >= 0 && sx <= vw && sy >= 0 && sy <= vh) continue;
    const dx = sx - vw / 2, dy = sy - vh / 2;
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-6)) continue;
    const ux = dx / len, uy = dy / len;
    const t = Math.min(
      Math.abs(dx) > 1e-6 ? hx / Math.abs(dx) : Infinity,
      Math.abs(dy) > 1e-6 ? hy / Math.abs(dy) : Infinity,
    );
    if (!isFinite(t)) continue;
    const px = vw / 2 + dx * t, py = vh / 2 + dy * t;
    const red = alert === 2;
    const col = red ? RED_HEX : AMBER_HEX;
    const r = (red ? 15 : 11) * (red ? 1 + 0.06 * Math.sin(TAU * 2 * now) : 1);
    // arrow pointing toward the mall
    const tipX = px + ux * (r + 8), tipY = py + uy * (r + 8);
    const bX = px + ux * (r - 3), bY = py + uy * (r - 3);
    const nX = -uy * 7, nY = ux * 7;
    g.beginPath();
    g.moveTo(tipX, tipY);
    g.lineTo(bX + nX, bY + nY);
    g.lineTo(bX - nX, bY - nY);
    g.closePath();
    g.fillStyle = col;
    g.fill();
    // chip with "!"
    g.beginPath();
    g.arc(px, py, r, 0, TAU);
    g.fillStyle = col;
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = `bold ${Math.round(r * 1.3)}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('!', px, py + 0.5);
  }
  g.textAlign = 'start';
  g.textBaseline = 'alphabetic';
}

// ------------------------------------------------------------- path helpers ----
/** rounded rect sub-path (no beginPath) */
function rrSub(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function circSub(g: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  g.moveTo(cx + r, cy);
  g.arc(cx, cy, r, 0, TAU);
}
function fillRR(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string): void {
  g.fillStyle = fill;
  g.beginPath();
  rrSub(g, x, y, w, h, r);
  g.fill();
}
function strokeRR(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, stroke: string, lw: number): void {
  g.strokeStyle = stroke;
  g.lineWidth = lw;
  g.beginPath();
  rrSub(g, x, y, w, h, r);
  g.stroke();
}
/** one path with a straight segment per edge (tile centres) */
function pathEdges(g: CanvasRenderingContext2D, list: RoadEdge[], W: number): void {
  g.beginPath();
  for (const e of list) {
    const ax = (e.a % W) + 0.5, ay = Math.floor(e.a / W) + 0.5;
    const bx = (e.b % W) + 0.5, by = Math.floor(e.b / W) + 0.5;
    g.moveTo(ax, ay);
    g.lineTo(bx, by);
  }
}
function pathNodes(g: CanvasRenderingContext2D, nodes: Iterable<number>, W: number, r: number): void {
  g.beginPath();
  for (const n of nodes) {
    circSub(g, (n % W) + 0.5, Math.floor(n / W) + 0.5, r);
  }
}

/** smooth blob for a terrain kind: circle per tile + bridging rects to same-kind neighbours */
function blobPath(g: CanvasRenderingContext2D, tiles: number[], W: number, H: number, kind: number, expand: number): void {
  const r = 0.5 + expand;
  g.beginPath();
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] !== kind) continue;
    const x = i % W, y = (i - x) / W;
    const cx = x + 0.5, cy = y + 0.5;
    circSub(g, cx, cy, r);
    const right = x + 1 < W && tiles[i + 1] === kind;
    const down = y + 1 < H && tiles[i + W] === kind;
    if (right) g.rect(cx, cy - r, 1, 2 * r);
    if (down) g.rect(cx - r, cy, 2 * r, 1);
    if (right && down && tiles[i + W + 1] === kind) g.rect(cx, cy, 1, 1);
  }
  g.fill();
}

/** entrance tab on the outer edge of a door tile (outward = away from footprint along long axis) */
function drawTab(g: CanvasRenderingContext2D, tx: number, ty: number, fx: number, fy: number, fw: number, fh: number, fill: string): void {
  const ddx = tx + 0.5, ddy = ty + 0.5;
  let dx = 0, dy = 0;
  if (fw > fh) dx = (tx - fx) === 0 ? -1 : 1;
  else dy = (ty - fy) === 0 ? -1 : 1;
  const tw = dx !== 0 ? 0.14 : 0.3, th = dy !== 0 ? 0.14 : 0.3;
  const ex = ddx + dx * 0.5, ey = ddy + dy * 0.5;
  const rx = dx > 0 ? ex : dx < 0 ? ex - tw : ddx - tw / 2;
  const ry = dy > 0 ? ey : dy < 0 ? ey - th : ddy - th / 2;
  fillRR(g, rx, ry, tw, th, 0.04, fill);
}

// --------------------------------------------------------------- renderer ----
interface TerrainCache { canvas: HTMLCanvasElement | null; key: string; }
interface PinState { count: number; from: number; popAt: number; level: number; fromFrac: number; }
/** queued event animation; t0 = real seconds (performance.now()/1000) when the event arrived */
interface Anim {
  kind: 'pickup' | 'dropoff' | 'levelUp';
  t0: number; id: number; color: number;
  x: number; y: number;      // event position (door / house centre)
  lx: number; ly: number;    // last known car position (pickup)
  level: number;
}

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  const maybeCtx = canvas.getContext('2d');
  if (!maybeCtx) return { render() {}, resize() {} };
  const ctx: CanvasRenderingContext2D = maybeCtx;
  const doc: Document = canvas.ownerDocument ?? document;

  const terrain: TerrainCache = { canvas: null, key: '' };
  const pinState = new Map<number, PinState>();
  const deg = { rev: -1, edges: null as RoadEdge[] | null, map: new Map<number, number>() };
  /** displayed (eased) playable bounds, tile units */
  let shown: Bounds | null = null;
  let lastNow = -1;

  // event animations (pickup hops, dropoff pulses, level-up bursts), capped at ANIM_MAX
  const anims: Anim[] = [];
  const realNow = (): number => (typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000);
  const animDur = (a: Anim): number => (a.kind === 'pickup' ? HOP_SEC + FLOAT_SEC : a.kind === 'dropoff' ? DROP_SEC : LEVEL_SEC);
  const pushAnim = (a: Anim): void => {
    if (anims.length >= ANIM_MAX) anims.shift();
    anims.push(a);
  };
  // subscribed once per renderer
  onEvent((e) => {
    const t0 = realNow();
    if (e.type === 'pickup') {
      if (!isFinite(e.x) || !isFinite(e.y)) return;
      pushAnim({ kind: 'pickup', t0, id: e.carId, color: e.color, x: e.x, y: e.y, lx: e.x, ly: e.y, level: 0 });
    } else if (e.type === 'dropoff') {
      if (!isFinite(e.x) || !isFinite(e.y)) return;
      pushAnim({ kind: 'dropoff', t0, id: e.houseId, color: e.color, x: e.x, y: e.y, lx: e.x, ly: e.y, level: 0 });
    } else if (e.type === 'mallLevelUp') {
      pushAnim({ kind: 'levelUp', t0, id: e.destId, color: 0, x: 0, y: 0, lx: 0, ly: 0, level: e.level });
    }
  });

  function dpr(): number {
    return (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  }

  function resize(): void {
    const d = dpr();
    const w = Math.max(1, Math.round(canvas.clientWidth * d));
    const h = Math.max(1, Math.round(canvas.clientHeight * d));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }

  /** degree of every tile in the road graph, recomputed only when roads change */
  function degrees(state: GameState): Map<number, number> {
    const edges = state.roads.edges ?? [];
    if (deg.rev !== state.roads.rev || deg.edges !== edges) {
      const m = new Map<number, number>();
      for (const e of edges) {
        m.set(e.a, (m.get(e.a) ?? 0) + 1);
        m.set(e.b, (m.get(e.b) ?? 0) + 1);
      }
      deg.map = m;
      deg.rev = state.roads.rev;
      deg.edges = edges;
    }
    return deg.map;
  }

  /** static terrain (land, checker, water and hill blobs) cached at TILE_PX per tile */
  function ensureTerrain(state: GameState, theme: ThemePalette): HTMLCanvasElement {
    const t = state.terrain;
    const W = t.width, H = t.height;
    let sum = 0;
    for (let i = 0; i < t.tiles.length; i++) sum += t.tiles[i] * ((i % 997) + 1);
    const key = `${state.theme}|${W}x${H}|${sum}`;
    if (terrain.canvas && terrain.key === key) return terrain.canvas;

    const c = doc.createElement('canvas');
    c.width = W * TILE_PX;
    c.height = H * TILE_PX;
    const g = c.getContext('2d');
    if (!g) return c;
    g.setTransform(TILE_PX, 0, 0, TILE_PX, 0, 0);
    const tiles = t.tiles;

    // Smooth organic terrain: blur a per-kind tile mask, then threshold it per pixel
    // (metaball style). Thresholds give an outline, body and contour lines.
    g.setTransform(1, 0, 0, 1, 0, 0);
    const PW = W * TILE_PX, PH = H * TILE_PX;
    const field = (kind: number): Uint8ClampedArray => {
      const PAD = 3 * TILE_PX;
      const m = doc.createElement('canvas');
      m.width = PW + PAD * 2; m.height = PH + PAD * 2;
      const mg = m.getContext('2d')!;
      mg.fillStyle = '#000';
      // extend edge tiles outward so shapes don't fade at the map border
      for (let y = -3; y < H + 3; y++) {
        for (let x = -3; x < W + 3; x++) {
          const cx = Math.min(W - 1, Math.max(0, x)), cy = Math.min(H - 1, Math.max(0, y));
          if (tiles[cy * W + cx] === kind) mg.fillRect(PAD + x * TILE_PX, PAD + y * TILE_PX, TILE_PX, TILE_PX);
        }
      }
      const b = doc.createElement('canvas');
      b.width = m.width; b.height = m.height;
      const bg = b.getContext('2d')!;
      bg.filter = `blur(${Math.round(TILE_PX * 0.38)}px)`;
      bg.drawImage(m, 0, 0);
      const data = bg.getImageData(PAD, PAD, PW, PH).data;
      const out = new Uint8ClampedArray(PW * PH);
      for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3];
      return out;
    };
    const fw = field(WATER), fh = field(HILL);
    const img = g.createImageData(PW, PH);
    const px = img.data;
    const L = rgbOf(theme.land), LA = rgbOf(theme.landAlt);
    const WE = rgbOf(theme.waterEdge), WB = rgbOf(theme.water);
    const HE = rgbOf(theme.hillEdge), HB = rgbOf(theme.hill);
    const WD: RGB = [WB[0] * 0.9 + WE[0] * 0.1, WB[1] * 0.9 + WE[1] * 0.1, WB[2] * 0.93 + WE[2] * 0.07];
    const ss = (e0: number, e1: number, x: number): number => { const t2 = clamp01((x - e0) / (e1 - e0)); return t2 * t2 * (3 - 2 * t2); };
    const band = (c: number, wdt: number, x: number): number => ss(c - wdt, c, x) - ss(c, c + wdt, x);
    for (let y = 0; y < PH; y++) {
      for (let x = 0; x < PW; x++) {
        const i = y * PW + x;
        // very soft large-scale land tone variation (no visible grid)
        const v = 0.5 + 0.5 * Math.sin(x * 0.011 + Math.sin(y * 0.007) * 2.1) * Math.cos(y * 0.013 - x * 0.004);
        let r = L[0] + (LA[0] - L[0]) * v * 0.6, gg = L[1] + (LA[1] - L[1]) * v * 0.6, bb = L[2] + (LA[2] - L[2]) * v * 0.6;
        const a = fw[i] / 255;
        if (a > 0.3) {
          const e = ss(0.38, 0.42, a), body = ss(0.47, 0.51, a), deep = ss(0.7, 0.95, a) * 0.8;
          r += (WE[0] - r) * e; gg += (WE[1] - gg) * e; bb += (WE[2] - bb) * e;
          r += (WB[0] - r) * body; gg += (WB[1] - gg) * body; bb += (WB[2] - bb) * body;
          r += (WD[0] - r) * deep; gg += (WD[1] - gg) * deep; bb += (WD[2] - bb) * deep;
        }
        const hA = fh[i] / 255;
        if (hA > 0.3) {
          const e = ss(0.38, 0.42, hA), body = ss(0.47, 0.51, hA);
          const contour = (band(0.7, 0.025, hA) + band(0.9, 0.022, hA)) * 0.55;
          r += (HE[0] - r) * e; gg += (HE[1] - gg) * e; bb += (HE[2] - bb) * e;
          r += (HB[0] - r) * body; gg += (HB[1] - gg) * body; bb += (HB[2] - bb) * body;
          r += (HE[0] - r) * contour; gg += (HE[1] - gg) * contour; bb += (HE[2] - bb) * contour;
        }
        const o = i * 4;
        px[o] = r; px[o + 1] = gg; px[o + 2] = bb; px[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);

    terrain.canvas = c;
    terrain.key = key;
    return c;
  }

  /** mall body: apron, bays, entrance tabs, building (grows with level), roof details, pins, stress ring */
  function drawMall(g: CanvasRenderingContext2D, d: Destination, ps: PinState, time: number, now: number, theme: ThemePalette, frac: number, count: number, showLabel: boolean): void {
    const cap = Math.max(0, Math.floor(num(d.capacity, 0)));
    const ci = BUILDING_COLORS[d.color] ? d.color : 0;
    const col = BUILDING_COLORS[ci];
    const dark = BUILDING_COLORS_DARK[ci];
    const fx = num(d.x, 0), fy = num(d.y, 0);
    const fw = num(d.w, 3) > 0 ? num(d.w, 3) : 3;
    const fh = num(d.h, 2) > 0 ? num(d.h, 2) : 2;
    const cx = fx + fw / 2, cy = fy + fh / 2;
    const lvl = mallLevel(d.level);
    const doors = Array.isArray(d.doors) ? d.doors : [];

    // apron (full footprint, lighter tone)
    fillRR(g, fx + 0.02, fy + 0.02, fw - 0.04, fh - 0.04, 0.3, LOT[ci]);
    strokeRR(g, fx + 0.02, fy + 0.02, fw - 0.04, fh - 0.04, 0.3, 'rgba(90,70,40,0.12)', 0.03);
    // painted bay boxes on both doors
    g.strokeStyle = 'rgba(255,255,255,0.8)';
    g.lineWidth = 0.03;
    g.beginPath();
    for (const dr of doors) rrSub(g, dr.x + 0.14, dr.y + 0.14, 0.72, 0.72, 0.06);
    g.stroke();

    // stress ring: rounded rect around footprint, swept clockwise by stress
    const stress = clamp01(num(d.stress, 0));
    const p = 0.14, rr = 0.42;
    const rw = fw + 2 * p, rh = fh + 2 * p;
    g.lineCap = 'round';
    g.lineWidth = 0.1;
    g.strokeStyle = 'rgba(90,70,40,0.08)';
    g.beginPath();
    rrSub(g, fx - p, fy - p, rw, rh, rr);
    g.stroke();
    if (stress > 0.02) {
      const L = 2 * (rw - 2 * rr) + 2 * (rh - 2 * rr) + TAU * rr;
      g.setLineDash([stress * L, L]);
      g.strokeStyle = STRESS_COL[Math.round(stress * STRESS_STEPS)];
      g.globalAlpha = stress > 0.7 ? 0.75 + 0.25 * Math.sin(now * 4) : 1;
      g.beginPath();
      rrSub(g, fx - p, fy - p, rw, rh, rr);
      g.stroke();
      g.globalAlpha = 1;
      g.setLineDash([]);
    }

    // building geometry (centred in footprint minus apron margin)
    const bw = (fw - 2 * MALL_MARGIN) * frac, bh = (fh - 2 * MALL_MARGIN) * frac;
    const bx = cx - bw / 2, by = cy - bh / 2, br = 0.16;
    fillRR(g, bx + 0.05, by + 0.07, bw, bh, br, theme.shadow);
    fillRR(g, bx, by, bw, bh, br, col);
    strokeRR(g, bx, by, bw, bh, br, dark, 0.035);
    const ri = 0.08;
    fillRR(g, bx + ri, by + ri, bw - 2 * ri, bh - 2 * ri, br * 0.7, ROOF[ci]);
    drawMallArt(g, lvl, ci, col, dark, bx, by, bw, bh, cx, cy);

    // shoppers: neat queue on the forecourt (rows of SLOT_COLS, first row at the bottom edge).
    // empty slots up to capacity are hollow dashed markers; pins above capacity are red.
    // v3.0 polish: shoppers are drawn 1.6x larger on a light "waiting area" card at the front of the
    // mall, and the count is a coloured pill above the mall (green ok / amber busy / red full).
    const PS = 1.6;                                   // person scale
    const dx = QUEUE_DX * PS, dy = QUEUE_DY * PS;
    const shown = Math.min(count, PIN_MAX);
    const total = Math.min(PIN_MAX, Math.max(cap, shown));
    const rows = Math.max(1, Math.ceil(total / SLOT_COLS));
    const cardW = Math.min(fw - 0.12, Math.min(SLOT_COLS, total) * dx + 0.16);
    const cardH = rows * dy + 0.1;
    const cardY = fy + fh - 0.06 - cardH;
    fillRR(g, cx - cardW / 2, cardY, cardW, cardH, 0.1, 'rgba(255,252,244,0.88)');
    strokeRR(g, cx - cardW / 2, cardY, cardW, cardH, 0.1, 'rgba(90,70,40,0.22)', 0.02);
    const baseY = fy + fh - 0.1;
    const rowLen = (k: number): number => Math.min(SLOT_COLS, total - Math.floor(k / SLOT_COLS) * SLOT_COLS);
    const slotX = (k: number): number => cx + ((k % SLOT_COLS) - (rowLen(k) - 1) / 2) * dx;
    const slotY = (k: number): number => baseY - Math.floor(k / SLOT_COLS) * dy;
    if (shown < cap) {
      g.beginPath();
      for (let k = shown; k < cap && k < PIN_MAX; k++) circSub(g, slotX(k), slotY(k) - 0.12 * PS, 0.065 * PS);
      g.strokeStyle = 'rgba(90,70,40,0.45)';
      g.lineWidth = 0.022;
      g.setLineDash([0.05, 0.05]);
      g.stroke();
      g.setLineDash([]);
    }
    for (let k = 0; k < shown; k++) {
      const pop = k >= ps.from ? easeOutBack(clamp01((now - ps.popAt) / 0.35)) : 1;
      if (!(pop > 0.001)) continue;
      const fill = k >= cap ? RED_HEX : dark;
      g.save();
      g.translate(slotX(k), slotY(k));
      g.scale(pop * PS, pop * PS);
      fillPerson(g, 0, 0, fill);
      g.restore();
    }
    {
      // count pill above the mall, always visible (bigger when zoomed out so it stays readable)
      const alert = d.alert ?? 0;
      const pillBg = alert === 2 ? RED_HEX : alert === 1 ? '#e39a2c' : 'rgba(60,52,40,0.78)';
      const fs = showLabel ? 0.24 : 0.36;
      const text = `${count}/${cap}`;
      g.font = `bold ${fs}px ${FONT}`;
      const tw = g.measureText(text).width;
      const pw = tw + fs * 1.6, ph = fs * 1.45;
      const py = fy - ph - 0.08;
      fillRR(g, cx - pw / 2, py, pw, ph, ph / 2, pillBg);
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, cx, py + ph / 2 + fs * 0.04);
      g.textAlign = 'start';
      g.textBaseline = 'alphabetic';
    }

    // level pips (one dot per level) at bottom centre of roof
    g.fillStyle = '#ffffff';
    g.beginPath();
    for (let k = 0; k < lvl; k++) circSub(g, cx + (k - (lvl - 1) / 2) * 0.13, by + bh - 0.12, 0.042);
    g.fill();

    // entrance tabs on the outer edge of both door tiles
    for (const dr of doors) drawTab(g, dr.x, dr.y, fx, fy, fw, fh, TAB[ci]);
  }

  /** ghost footprint (god placement / move). rel = door offsets from top-left */
  function drawGhost(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rel: TilePos[], ci: number, alpha: number): void {
    g.save();
    g.globalAlpha = alpha;
    fillRR(g, x + 0.02, y + 0.02, w - 0.04, h - 0.04, 0.3, BUILDING_COLORS[ci] ?? BUILDING_COLORS[0]);
    for (const r of rel) drawTab(g, x + r.x, y + r.y, x, y, w, h, TAB[ci] ?? TAB[0]);
    g.restore();
  }

  function render(state: GameState, ui: UIState, now: number): void {
    const vw = canvas.clientWidth, vh = canvas.clientHeight;
    if (vw <= 0 || vh <= 0) return;
    const d = dpr();
    if (canvas.width !== Math.max(1, Math.round(vw * d)) || canvas.height !== Math.max(1, Math.round(vh * d))) resize();

    const g: CanvasRenderingContext2D = ctx;
    g.setTransform(d, 0, 0, d, 0, 0);

    const theme: ThemePalette = THEMES[state.theme] ?? THEMES.meadow;
    const t = state.terrain;
    const W = t.width, H = t.height;
    const tiles = t.tiles;
    const cam = ui.camera;
    const z = Math.max(0.0001, cam.zoom);
    const cache = ensureTerrain(state, theme);

    // eased displayed bounds (expansion animates)
    const tgt = state.bounds ?? { x0: 0, y0: 0, x1: W, y1: H };
    const tb: Bounds = { x0: num(tgt.x0, 0), y0: num(tgt.y0, 0), x1: num(tgt.x1, W), y1: num(tgt.y1, H) };
    const nowS = isFinite(now) ? now : 0;
    const dt = lastNow < 0 ? 0 : clampRange(nowS - lastNow, 0, 0.1);
    lastNow = nowS;
    if (!shown || !isFinite(shown.x0 + shown.y0 + shown.x1 + shown.y1)) {
      shown = { ...tb };
    } else {
      const f = Math.min(1, dt * 3);
      shown.x0 += (tb.x0 - shown.x0) * f;
      shown.y0 += (tb.y0 - shown.y0) * f;
      shown.x1 += (tb.x1 - shown.x1) * f;
      shown.y1 += (tb.y1 - shown.y1) * f;
    }
    const B = shown;
    const bx0 = clampRange(B.x0, 0, W), by0 = clampRange(B.y0, 0, H);
    const bx1 = clampRange(B.x1, 0, W), by1 = clampRange(B.y1, 0, H);
    const inB = (x: number, y: number): boolean => x >= B.x0 && x < B.x1 && y >= B.y0 && y < B.y1;

    // background outside the map
    g.fillStyle = mixHex(theme.land, '#000000', 0.10);
    g.fillRect(0, 0, vw, vh);

    g.save();
    g.translate(vw / 2, vh / 2);
    g.scale(z, z);
    g.translate(-cam.x, -cam.y);

    // visible world rect (tile units)
    const hw = vw / (2 * z), hh = vh / (2 * z);
    const vx0 = cam.x - hw, vx1 = cam.x + hw, vy0 = cam.y - hh, vy1 = cam.y + hh;

    // soft drop shadow (fake, layered translucent rounded rects)
    for (let k = 0; k < 5; k++) {
      const s = (5 - k) * 0.28;
      fillRR(g, -s, -s + 0.22, W + 2 * s, H + 2 * s, 0.6 + s, 'rgba(40,40,70,0.035)');
    }

    // map rect with rounded corners
    g.save();
    g.beginPath();
    rrSub(g, 0, 0, W, H, 0.6);
    g.clip();
    g.drawImage(cache, 0, 0, W, H);
    g.restore();

    // faint grid when zoomed in
    if (cam.zoom > 22) {
      g.strokeStyle = theme.grid;
      g.lineWidth = 1 / z;
      g.beginPath();
      const xa = Math.max(0, Math.floor(vx0)), xb = Math.min(W, Math.ceil(vx1));
      const ya = Math.max(0, Math.floor(vy0)), yb = Math.min(H, Math.ceil(vy1));
      for (let x = xa; x <= xb; x++) { g.moveTo(x, Math.max(0, vy0)); g.lineTo(x, Math.min(H, vy1)); }
      for (let y = ya; y <= yb; y++) { g.moveTo(Math.max(0, vx0), y); g.lineTo(Math.min(W, vx1), y); }
      g.stroke();
    }

    // water shimmer: a few wavy strokes on ~1/6 of water tiles
    const sx0 = Math.max(0, Math.floor(vx0)), sx1 = Math.min(W - 1, Math.ceil(vx1));
    const sy0 = Math.max(0, Math.floor(vy0)), sy1 = Math.min(H - 1, Math.ceil(vy1));
    g.strokeStyle = 'rgba(255,255,255,0.32)';
    g.lineWidth = 0.035;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    for (let y = sy0; y <= sy1; y++) {
      for (let x = sx0; x <= sx1; x++) {
        const i = y * W + x;
        if (tiles[i] !== WATER) continue;
        const h = hash(i);
        if (h % 6 !== 0) continue;
        const bx = x + 0.22, ex = x + 0.78;
        const by = y + 0.3 + ((h >>> 4) % 5) * 0.08;
        const ph = nowS * 0.9 + (h % 628) / 100;
        for (let k = 0; k <= 8; k++) {
          const u = k / 8;
          const px = bx + (ex - bx) * u;
          const py = by + Math.sin(ph + u * 5.5) * 0.035;
          if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
      }
    }
    g.stroke();

    // ---------------------------------------------------------- roads ----
    const edges = state.roads.edges ?? [];
    const degMap = degrees(state);
    const normal: RoadEdge[] = [], bridges: RoadEdge[] = [], tunnels: RoadEdge[] = [], motor: RoadEdge[] = [];
    const nodes = new Set<number>();
    for (const e of edges) {
      if (e.kind === 'motorway') { motor.push(e); continue; }
      nodes.add(e.a);
      nodes.add(e.b);
      const ta = tiles[e.a], tb2 = tiles[e.b];
      if (ta === WATER || tb2 === WATER) bridges.push(e);
      else if (ta === HILL || tb2 === HILL) tunnels.push(e);
      else normal.push(e);
    }
    const roadAll = normal.concat(bridges, tunnels);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    // pass 1: shadow (offset, no node circles: round caps already give joints)
    g.save();
    g.translate(0.05, 0.08);
    g.strokeStyle = theme.shadow;
    g.lineWidth = 0.72;
    pathEdges(g, roadAll, W);
    g.stroke();
    g.restore();

    // pass 2: outline
    g.lineWidth = 0.72;
    g.strokeStyle = theme.roadEdge;
    pathEdges(g, normal.concat(tunnels), W);
    g.stroke();
    g.strokeStyle = BRIDGE_EDGE;
    pathEdges(g, bridges, W);
    g.stroke();
    g.fillStyle = theme.roadEdge;
    pathNodes(g, nodes, W, 0.36);
    g.fill();

    // pass 3: asphalt fill
    g.lineWidth = 0.58;
    g.strokeStyle = theme.road;
    pathEdges(g, normal, W);
    g.stroke();
    g.strokeStyle = mixHex(theme.road, '#000000', 0.12);
    pathEdges(g, tunnels, W);
    g.stroke();
    g.strokeStyle = theme.bridge;
    pathEdges(g, bridges, W);
    g.stroke();
    g.fillStyle = theme.road;
    pathNodes(g, nodes, W, 0.29);
    g.fill();

    // junction patches (lighter) at degree >= 3 nodes
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.beginPath();
    degMap.forEach((dg, n) => {
      if (dg >= 3 && nodes.has(n)) circSub(g, (n % W) + 0.5, Math.floor(n / W) + 0.5, 0.26);
    });
    g.fill();

    // bridge rails
    if (bridges.length) {
      g.strokeStyle = 'rgba(255,255,255,0.75)';
      g.lineWidth = 0.05;
      g.lineCap = 'butt';
      g.beginPath();
      for (const e of bridges) {
        const ax = (e.a % W) + 0.5, ay = Math.floor(e.a / W) + 0.5;
        const bx = (e.b % W) + 0.5, by = Math.floor(e.b / W) + 0.5;
        const dx = bx - ax, dy = by - ay;
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * 0.2, ny = (dx / len) * 0.2;
        g.moveTo(ax + nx, ay + ny); g.lineTo(bx + nx, by + ny);
        g.moveTo(ax - nx, ay - ny); g.lineTo(bx - nx, by - ny);
      }
      g.stroke();
      g.lineCap = 'round';
    }

    // tunnel portals: dark half-disc at the land end, bulging toward the hill
    if (tunnels.length) {
      g.fillStyle = TUNNEL_PORTAL;
      g.beginPath();
      for (const e of tunnels) {
        const ta = tiles[e.a], tb3 = tiles[e.b];
        if ((ta === HILL) === (tb3 === HILL)) continue; // only one hill end
        const hillIdx = ta === HILL ? e.a : e.b;
        const landIdx = ta === HILL ? e.b : e.a;
        const lx = (landIdx % W) + 0.5, ly = Math.floor(landIdx / W) + 0.5;
        const hx = (hillIdx % W) + 0.5, hy = Math.floor(hillIdx / W) + 0.5;
        const mx = lx + (hx - lx) * 0.5, my = ly + (hy - ly) * 0.5;
        const ang = Math.atan2(hy - ly, hx - lx);
        g.moveTo(mx, my);
        g.arc(mx, my, 0.3, ang - Math.PI / 2, ang + Math.PI / 2);
        g.closePath();
      }
      g.fill();
    }

    // centre dashes on plain roads when zoomed in; skipped within 0.3 tiles of junctions
    if (cam.zoom > 18 && normal.length) {
      g.strokeStyle = 'rgba(255,240,200,0.55)';
      g.lineWidth = 0.04;
      g.lineCap = 'butt';
      g.setLineDash([0.22, 0.26]);
      g.beginPath();
      for (const e of normal) {
        const ax = (e.a % W) + 0.5, ay = Math.floor(e.a / W) + 0.5;
        const bx = (e.b % W) + 0.5, by = Math.floor(e.b / W) + 0.5;
        const len = Math.hypot(bx - ax, by - ay);
        if (!(len > 0.01)) continue;
        const ux = (bx - ax) / len, uy = (by - ay) / len;
        const s0 = (degMap.get(e.a) ?? 0) >= 3 ? 0.3 : 0;
        const s1 = (degMap.get(e.b) ?? 0) >= 3 ? 0.3 : 0;
        if (len - s0 - s1 <= 0.02) continue;
        g.moveTo(ax + ux * s0, ay + uy * s0);
        g.lineTo(bx - ux * s1, by - uy * s1);
      }
      g.stroke();
      g.setLineDash([]);
      g.lineCap = 'round';
    }

    // ----------------------------------------------------- motorways ----
    if (motor.length) {
      g.save();
      g.translate(0.18, 0.28);
      g.strokeStyle = theme.shadow;
      g.lineWidth = 0.9;
      pathEdges(g, motor, W);
      g.stroke();
      g.restore();

      g.lineWidth = 0.9;
      g.strokeStyle = MOTOR_EDGE;
      pathEdges(g, motor, W);
      g.stroke();

      const ramps = new Set<number>();
      for (const e of motor) { ramps.add(e.a); ramps.add(e.b); }
      g.fillStyle = MOTOR_EDGE;
      pathNodes(g, ramps, W, 0.45);
      g.fill();

      g.lineWidth = 0.74;
      g.strokeStyle = MOTOR_FILL;
      pathEdges(g, motor, W);
      g.stroke();
      g.fillStyle = MOTOR_FILL;
      pathNodes(g, ramps, W, 0.37);
      g.fill();

      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 0.06;
      g.setLineDash([0.35, 0.35]);
      pathEdges(g, motor, W);
      g.stroke();
      g.setLineDash([]);
    }

    // ------------------------------------------------------ specials ----
    const specials: Record<string, SpecialKind> = state.roads.specials ?? {};
    for (const key of Object.keys(specials)) {
      const i = Number(key);
      if (!(i >= 0 && i < tiles.length)) continue;
      const x = i % W, y = Math.floor(i / W);
      const cx = x + 0.5, cy = y + 0.5;
      const alpha = (degMap.get(i) ?? 0) >= 3 ? 1 : 0.45;
      g.save();
      g.globalAlpha = alpha;
      if (specials[key] === 'roundabout') {
        g.fillStyle = theme.roadEdge;
        g.beginPath(); circSub(g, cx, cy, 0.66); g.fill();
        g.fillStyle = theme.road;
        g.beginPath(); circSub(g, cx, cy, 0.62); g.fill();
        g.fillStyle = ISLAND;
        g.beginPath(); circSub(g, cx, cy, 0.25); g.fill();
        g.strokeStyle = 'rgba(255,255,255,0.8)';
        g.lineWidth = 0.05;
        g.setLineDash([0.12, 0.14]);
        g.beginPath(); circSub(g, cx, cy, 0.42); g.stroke();
        g.setLineDash([]);
      }
      g.restore();
    }

    // ----------------------------------------------------- buildings ----
    const time = state.time.t;
    // expire finished animations; dropoff pulses scale their house (1 -> 1.15 -> 1)
    const pulse = new Map<number, number>();
    for (let i = anims.length - 1; i >= 0; i--) {
      const a = anims[i];
      const el = nowS - a.t0;
      if (!(el < animDur(a)) || el < -1) { anims.splice(i, 1); continue; }
      if (a.kind === 'dropoff' && el >= 0) pulse.set(a.id, 1 + 0.15 * Math.sin(Math.PI * clamp01(el / DROP_SEC)));
    }
    for (const h of (state.houses ?? []) as House[]) {
      const s = easeOutBack(clamp01((time - h.bornAt) / 0.6));
      if (!(s > 0.001)) continue;
      const ci = h.color;
      const col = BUILDING_COLORS[ci] ?? BUILDING_COLORS[0];
      const dark = BUILDING_COLORS_DARK[ci] ?? BUILDING_COLORS_DARK[0];
      g.save();
      const pk = pulse.get(h.id) ?? 1;
      g.translate(h.x + 0.5, h.y + 0.5);
      g.scale(s * pk, s * pk);
      fillRR(g, -0.38 + 0.06, -0.38 + 0.1, 0.76, 0.76, 0.16, theme.shadow);
      fillRR(g, -0.38, -0.38, 0.76, 0.76, 0.16, col);
      strokeRR(g, -0.38, -0.38, 0.76, 0.76, 0.16, dark, 0.035);
      // gable roof
      g.fillStyle = ROOF[ci] ?? ROOF[0];
      g.strokeStyle = dark;
      g.lineWidth = 0.03;
      g.beginPath();
      g.moveTo(-0.3, -0.04);
      g.lineTo(0, -0.27);
      g.lineTo(0.3, -0.04);
      g.closePath();
      g.fill();
      g.stroke();
      // car slots
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.beginPath();
      circSub(g, -0.16, 0.22, 0.045);
      circSub(g, 0.16, 0.22, 0.045);
      g.fill();
      g.restore();
    }

    const dests = (state.destinations ?? []) as Destination[];
    const seenDest = new Set<number>();
    for (const d of dests) {
      seenDest.add(d.id);
      const lvl = mallLevel(d.level);
      const target = FRAC[lvl - 1];
      const count = Math.max(0, Math.floor(num(d.pins, 0)));
      let ps = pinState.get(d.id);
      if (!ps) {
        ps = { count, from: count, popAt: -1e9, level: lvl, fromFrac: target };
        pinState.set(d.id, ps);
      } else {
        if (count > ps.count) {
          ps.from = ps.count;
          ps.popAt = now;
          ps.count = count;
        } else if (count < ps.count) {
          ps.count = count;
          ps.from = count;
        }
        if (ps.level !== lvl) {
          ps.fromFrac = FRAC[ps.level - 1];
          ps.level = lvl;
        }
      }
      const s = easeOutBack(clamp01((time - num(d.bornAt, 0)) / 0.6));
      if (s > 0.001) {
        // grow/shrink animation of the building over 0.8 s after a level change
        const el = Math.max(0, time - num(d.levelChangedAt, -1e9));
        const frac = ps.fromFrac + (target - ps.fromFrac) * easeOutCubic(clamp01(el / 0.8));
        const fw = num(d.w, 3) > 0 ? num(d.w, 3) : 3;
        const fh = num(d.h, 2) > 0 ? num(d.h, 2) : 2;
        const cx = num(d.x, 0) + fw / 2, cy = num(d.y, 0) + fh / 2;
        g.save();
        g.translate(cx, cy);
        g.scale(s, s);
        g.translate(-cx, -cy);
        drawMall(g, d, ps, time, now, theme, frac, count, cam.zoom > 20);
        g.restore();
      }
    }
    for (const id of Array.from(pinState.keys())) if (!seenDest.has(id)) pinState.delete(id);
    for (const d of dests) drawMallAlert(g, d, nowS);

    // ------------------------------------------------------- heatmap ----
    if (ui.heatmap && state.stats && state.stats.heat) {
      const heat = state.stats.heat;
      // dim the whole map, then re-stroke every road edge coloured by congestion on top
      g.fillStyle = 'rgba(40,35,25,0.35)';
      g.fillRect(0, 0, W, H);
      const roadB: RoadEdge[][] = Array.from({ length: HEAT_BUCKETS }, () => []);
      const motB: RoadEdge[][] = Array.from({ length: HEAT_BUCKETS }, () => []);
      for (const e of edges) {
        const c = Math.max(num(heat[e.a], 0), num(heat[e.b], 0));
        const k = Math.min(HEAT_BUCKETS - 1, Math.max(0, Math.floor(clamp01(c) * HEAT_BUCKETS)));
        (e.kind === 'motorway' ? motB : roadB)[k].push(e);
      }
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (let k = 0; k < HEAT_BUCKETS; k++) {
        if (roadB[k].length) {
          g.strokeStyle = HEAT_BUCKET_COL[k];
          g.lineWidth = 0.5;
          pathEdges(g, roadB[k], W);
          g.stroke();
        }
        if (motB[k].length) {
          g.strokeStyle = HEAT_BUCKET_COL[k];
          g.lineWidth = 0.7;
          pathEdges(g, motB[k], W);
          g.stroke();
        }
      }
    }

    // ---------------------------------------------------------- cars ----
    // cars unloading at the same door park side by side in separate bays (bay k is shifted along
    // the door's cross axis), otherwise they would be drawn on top of each other
    const bayIdx = new Map<number, number>();
    {
      const perDoor = new Map<string, number>();
      for (const c of (state.cars ?? []) as Car[]) {
        if (c.phase !== 'atDest') continue;
        const k = `${c.destId}:${c.doorIdx}`;
        const n = perDoor.get(k) ?? 0;
        perDoor.set(k, n + 1);
        bayIdx.set(c.id, n);
      }
    }
    for (const c of (state.cars ?? []) as Car[]) {
      const a = isFinite(c.angle) ? c.angle : 0;
      const sn = Math.sin(a), cs = Math.cos(a);
      // lane offset 0.14 tiles to the right of heading (screen y is down)
      const bay = bayIdx.get(c.id) ?? 0;
      const bayShift = bay === 0 ? 0 : (bay % 2 === 1 ? -1 : 1) * Math.ceil(bay / 2) * 0.3;
      const px = c.x - sn * (0.14 + bayShift), py = c.y + cs * (0.14 + bayShift);
      if (!isFinite(px) || !isFinite(py)) continue;
      const v = c.variant === 1 || c.variant === 2 ? c.variant : 0;
      const L = CAR_DIMS[v][0], Wd = CAR_DIMS[v][1];
      const ci = BUILDING_COLORS[c.color] ? c.color : 0;
      const col = BUILDING_COLORS[ci];
      const dark = BUILDING_COLORS_DARK[ci];
      const parked = c.phase === 'atDest';
      const braking = !!c.braking && !parked;
      const alpha = parked ? 0.8 : 1;

      // soft shadow, offset (0.04, 0.06)
      g.save();
      g.globalAlpha = alpha;
      g.translate(px + 0.04, py + 0.06);
      g.rotate(a);
      fillRR(g, -L / 2, -Wd / 2, L, Wd, 0.08, 'rgba(30,30,50,0.18)');
      g.restore();

      g.save();
      g.globalAlpha = alpha;
      g.translate(px, py);
      g.rotate(a);
      // body
      fillRR(g, -L / 2, -Wd / 2, L, Wd, 0.08, col);
      strokeRR(g, -L / 2, -Wd / 2, L, Wd, 0.08, dark, 0.03);
      // cabin / roof
      if (v === 2) fillRR(g, -0.44 * L, -0.4 * Wd, 0.64 * L, 0.8 * Wd, 0.06, CABIN[ci]);
      else fillRR(g, -0.2 * L, -0.34 * Wd, 0.36 * L, 0.68 * Wd, 0.07, CABIN[ci]);
      // windshield (front) and rear window (not on vans)
      const fx1 = v === 2 ? 0.2 : 0.16;
      g.fillStyle = CAR_WINDOW;
      g.beginPath();
      g.moveTo(fx1 * L, -0.3 * Wd);
      g.lineTo((fx1 + 0.1) * L, -0.22 * Wd);
      g.lineTo((fx1 + 0.1) * L, 0.22 * Wd);
      g.lineTo(fx1 * L, 0.3 * Wd);
      g.closePath();
      if (v !== 2) {
        g.moveTo(-0.2 * L, -0.28 * Wd);
        g.lineTo(-0.28 * L, -0.2 * Wd);
        g.lineTo(-0.28 * L, 0.2 * Wd);
        g.lineTo(-0.2 * L, 0.28 * Wd);
        g.closePath();
      }
      g.fill();
      // brake glow + tail lights
      if (braking) {
        g.fillStyle = 'rgba(255,59,48,0.25)';
        g.beginPath();
        circSub(g, -0.5 * L, 0, 0.14);
        g.fill();
      }
      g.fillStyle = braking ? CAR_TAIL_ON : CAR_TAIL_OFF;
      g.beginPath();
      circSub(g, -0.5 * L + 0.04, -0.3 * Wd, 0.035);
      circSub(g, -0.5 * L + 0.04, 0.3 * Wd, 0.035);
      g.fill();
      // headlights
      g.fillStyle = CAR_HEAD;
      g.beginPath();
      circSub(g, 0.5 * L - 0.04, -0.3 * Wd, 0.035);
      circSub(g, 0.5 * L - 0.04, 0.3 * Wd, 0.035);
      g.fill();
      g.restore();
    }

    // ------------------------------------------------ event animations ----
    if (anims.length) {
      let carMap: Map<number, Car> | null = null;
      for (const a of anims) {
        const el = nowS - a.t0;
        const aci = BUILDING_COLORS[a.color] ? a.color : 0;
        if (a.kind === 'pickup') {
          // person hops from the door to the car (last known position if the car is gone)
          if (!carMap) {
            carMap = new Map<number, Car>();
            for (const c of (state.cars ?? []) as Car[]) carMap.set(c.id, c);
          }
          const car = carMap.get(a.id);
          if (car && isFinite(car.x) && isFinite(car.y)) { a.lx = car.x; a.ly = car.y; }
          if (el < HOP_SEC) {
            const hu = clamp01(el / HOP_SEC);
            const e = easeInOut(hu);
            const px = a.x + (a.lx - a.x) * e;
            const py = a.y + (a.ly - a.y) * e - Math.sin(Math.PI * hu) * 0.6;
            fillPerson(g, px, py, BUILDING_COLORS_DARK[aci]);
          } else {
            const fu = clamp01((el - HOP_SEC) / FLOAT_SEC);
            const ty = a.ly - 0.3 - 0.6 * easeOutCubic(fu);
            g.font = `bold 0.28px ${FONT}`;
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.globalAlpha = 1 - fu;
            g.strokeStyle = '#ffffff';
            g.lineWidth = 0.05;
            g.lineJoin = 'round';
            g.strokeText('+1', a.lx, ty);
            g.fillStyle = BUILDING_COLORS[aci];
            g.fillText('+1', a.lx, ty);
            g.globalAlpha = 1;
            g.textAlign = 'start';
            g.textBaseline = 'alphabetic';
          }
        } else if (a.kind === 'dropoff') {
          // white ring expanding from the house
          const u = clamp01(el / DROP_SEC);
          g.strokeStyle = `rgba(255,255,255,${(0.9 * (1 - u)).toFixed(3)})`;
          g.lineWidth = 0.02 + 0.05 * (1 - u);
          g.beginPath();
          circSub(g, a.x, a.y, 0.3 + 0.6 * easeOutCubic(u));
          g.stroke();
        } else {
          // level-up burst: expanding ring, 10 particles, "Level N" label rising above the mall
          const dd = dests.find((b) => b.id === a.id);
          if (!dd) continue;
          const fw = num(dd.w, 3) > 0 ? num(dd.w, 3) : 3;
          const fh = num(dd.h, 2) > 0 ? num(dd.h, 2) : 2;
          const mx = num(dd.x, 0) + fw / 2, top = num(dd.y, 0);
          const mc = BUILDING_COLORS[dd.color] ? dd.color : 0;
          const col = BUILDING_COLORS[mc];
          const u = clamp01(el / 0.9);
          const eu = easeOutCubic(u);
          g.strokeStyle = alphaHex(col, 0.6 * (1 - u));
          g.lineWidth = 0.12 * (1 - u) + 0.03;
          g.beginPath();
          circSub(g, mx, top + fh / 2, 0.5 + 1.2 * eu);
          g.stroke();
          g.fillStyle = alphaHex(col, 1 - u);
          g.beginPath();
          for (let k = 0; k < 10; k++) {
            const ang = (k * TAU) / 10 + Math.sin(k * 12.9898) * 0.2;
            const rad = 0.3 + 0.9 * eu;
            circSub(g, mx + Math.cos(ang) * rad, top + fh / 2 + Math.sin(ang) * rad, 0.07 * (1 - 0.5 * u));
          }
          g.fill();
          const lu = clamp01(el / LEVEL_SEC);
          g.globalAlpha = clamp01(lu < 0.6 ? 1 : (1 - lu) / 0.4);
          g.font = `bold 0.34px ${FONT}`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          const ly = top - 0.35 - easeOutCubic(lu);
          const label = `Level ${a.level}`;
          g.strokeStyle = '#ffffff';
          g.lineWidth = 0.07;
          g.lineJoin = 'round';
          g.strokeText(label, mx, ly);
          g.fillStyle = BUILDING_COLORS_DARK[mc];
          g.fillText(label, mx, ly);
          g.globalAlpha = 1;
          g.textAlign = 'start';
          g.textBaseline = 'alphabetic';
        }
      }
      g.globalAlpha = 1;
    }

    // ------------------------------------------- bounds fog and frame ----
    {
      const bw = bx1 - bx0, bh = by1 - by0;
      const land = rgbOf(theme.land);
      const fogCol = `rgba(${Math.round(land[0] * 0.88)},${Math.round(land[1] * 0.88)},${Math.round(land[2] * 0.88)},0.62)`;
      g.fillStyle = fogCol;
      g.beginPath();
      g.rect(0, 0, W, H);
      if (bw > 0 && bh > 0) g.rect(bx0, by0, bw, bh);
      g.fill('evenodd');
      if (bw > 0 && bh > 0) {
        // soft inner shadow along the bounds edge
        const shadowAlpha = [0.1, 0.06, 0.03];
        for (let k = 0; k < shadowAlpha.length; k++) {
          const ins = 0.03 + k * 0.05;
          g.strokeStyle = `rgba(60,40,20,${shadowAlpha[k]})`;
          g.lineWidth = 0.05;
          g.beginPath();
          rrSub(g, bx0 + ins, by0 + ins, bw - 2 * ins, bh - 2 * ins, 0.4);
          g.stroke();
        }
        // rounded frame
        g.strokeStyle = 'rgba(90,70,40,0.35)';
        g.lineWidth = 0.06;
        g.beginPath();
        rrSub(g, bx0, by0, bw, bh, 0.4);
        g.stroke();
      }
    }

    // -------------------------------------------------------- overlays ----
    const hov = ui.hoverTile;
    if (hov && inB(hov.x, hov.y)) {
      const hx = hov.x, hy = hov.y;
      const tool = ui.tool;
      g.save();
      if (tool === 'god-dest') {
        const vert = !!ui.godVertical;
        const gw = vert ? 2 : 3, gh = vert ? 3 : 2;
        const rel: TilePos[] = vert ? [{ x: 0, y: 0 }, { x: 1, y: 2 }] : [{ x: 0, y: 1 }, { x: 2, y: 0 }];
        drawGhost(g, hx, hy, gw, gh, rel, ui.godColor, 0.5);
      } else if (tool === 'god-house') {
        g.globalAlpha = 0.5;
        fillRR(g, hx + 0.12, hy + 0.12, 0.76, 0.76, 0.16, BUILDING_COLORS[ui.godColor] ?? BUILDING_COLORS[0]);
      } else if (tool === 'god-water') {
        fillRR(g, hx, hy, 1, 1, 0.1, alphaHex(theme.water, 0.5));
      } else if (tool === 'god-hill') {
        fillRR(g, hx, hy, 1, 1, 0.1, alphaHex(theme.hill, 0.6));
      } else if (tool === 'god-land') {
        fillRR(g, hx, hy, 1, 1, 0.1, 'rgba(255,255,255,0.4)');
      }
      g.restore();
      if (tool === 'god-dest') {
        const vert = !!ui.godVertical;
        const gw = vert ? 2 : 3, gh = vert ? 3 : 2;
        strokeRR(g, hx + 0.04, hy + 0.04, gw - 0.08, gh - 0.08, 0.3, 'rgba(0,0,0,0.25)', 0.05);
      } else {
        strokeRR(g, hx + 0.04, hy + 0.04, 0.92, 0.92, 0.14, 'rgba(0,0,0,0.25)', 0.05);
      }
    }

    // ghost of the building being moved (god-move)
    if (ui.moving && hov && inB(hov.x, hov.y)) {
      if (ui.moving.kind === 'house') {
        const h = (state.houses ?? []).find((b) => b.id === ui.moving!.id);
        if (h) {
          g.save();
          g.globalAlpha = 0.6;
          fillRR(g, hov.x + 0.12, hov.y + 0.12, 0.76, 0.76, 0.16, BUILDING_COLORS[h.color] ?? BUILDING_COLORS[0]);
          g.restore();
        }
      } else {
        const dd = (state.destinations ?? []).find((b) => b.id === ui.moving!.id);
        if (dd) {
          const fw = num(dd.w, 3) > 0 ? num(dd.w, 3) : 3;
          const fh = num(dd.h, 2) > 0 ? num(dd.h, 2) : 2;
          const rel: TilePos[] = (dd.doors ?? []).map((dr) => ({ x: dr.x - dd.x, y: dr.y - dd.y }));
          drawGhost(g, hov.x, hov.y, fw, fh, rel, dd.color, 0.6);
        }
      }
    }

    // road / motorway previews
    if (ui.preview && ui.preview.length) {
      g.save();
      g.globalAlpha = 0.5;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const p of ui.preview) {
        const isMotor = p.kind === 'motorway';
        g.strokeStyle = p.ok ? (isMotor ? MOTOR_FILL : theme.road) : RED_HEX;
        g.lineWidth = isMotor ? 0.74 : 0.58;
        g.beginPath();
        g.moveTo((p.a % W) + 0.5, Math.floor(p.a / W) + 0.5);
        g.lineTo((p.b % W) + 0.5, Math.floor(p.b / W) + 0.5);
        g.stroke();
      }
      g.restore();
    }

    // motorway start marker (pulsing)
    if (ui.motorwayStart !== null && ui.motorwayStart !== undefined) {
      const si = ui.motorwayStart;
      const sx = (si % W) + 0.5, sy = Math.floor(si / W) + 0.5;
      const pulse = 0.5 + 0.5 * Math.sin(nowS * 5);
      g.strokeStyle = alphaHex(theme.ui, 0.35 + 0.35 * pulse);
      g.lineWidth = 0.07;
      g.beginPath();
      circSub(g, sx, sy, 0.42 + 0.08 * pulse);
      g.stroke();
    }

    // selected building ring
    if (ui.selected) {
      if (ui.selected.kind === 'house') {
        const h = (state.houses ?? []).find((b) => b.id === ui.selected!.id);
        if (h) {
          const pulse = 0.5 + 0.5 * Math.sin(nowS * 3);
          const r = 0.62 + 0.04 * pulse;
          g.strokeStyle = alphaHex(theme.ui, 0.55);
          g.lineWidth = 0.06;
          g.beginPath();
          circSub(g, h.x + 0.5, h.y + 0.5, r);
          g.stroke();
        }
      } else {
        const dd = dests.find((b) => b.id === ui.selected!.id);
        if (dd) {
          const pulse = 0.5 + 0.5 * Math.sin(nowS * 3);
          const p = 0.12 + 0.04 * pulse;
          const fw = num(dd.w, 3) > 0 ? num(dd.w, 3) : 3;
          const fh = num(dd.h, 2) > 0 ? num(dd.h, 2) : 2;
          g.strokeStyle = alphaHex(theme.ui, 0.55);
          g.lineWidth = 0.06;
          g.beginPath();
          rrSub(g, dd.x - p, dd.y - p, fw + 2 * p, fh + 2 * p, 0.45);
          g.stroke();
        }
      }
    }

    g.restore(); // end world transform

    // screen space: off-screen alert arrows, then vignette
    g.setTransform(d, 0, 0, d, 0, 0);
    drawOffscreenAlerts(g, dests, cam, vw, vh, nowS);
    const vg = g.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.45, vw / 2, vh / 2, Math.max(vw, vh) * 0.75);
    vg.addColorStop(0, 'rgba(40,40,60,0)');
    vg.addColorStop(1, 'rgba(40,40,60,0.10)');
    g.fillStyle = vg;
    g.fillRect(0, 0, vw, vh);
  }

  return { render, resize };
}
