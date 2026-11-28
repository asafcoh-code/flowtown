// Flowtown renderer: soft pastel flat style on Canvas 2D.
// All world drawing happens in tile units after a camera transform.
import type { GameState, UIState, RoadEdge, Car, House, Destination, SpecialKind } from '../types';
import { LAND, WATER, HILL } from '../types';
import { THEMES, BUILDING_COLORS, BUILDING_COLORS_DARK } from '../config';
import type { ThemePalette } from '../config';

export interface Renderer {
  /** draw one frame. now = performance.now()/1000 (real seconds, for ambient animation) */
  render(state: GameState, ui: UIState, now: number): void;
  /** call when the window resizes (handles devicePixelRatio) */
  resize(): void;
}

const TAU = Math.PI * 2;
const TILE_PX = 32;               // terrain cache resolution (px per tile)
const BRIDGE_EDGE = '#56728a';    // blue-grey bridge outline
const MOTOR_EDGE = '#3f4650';
const MOTOR_FILL = '#8a929e';
const TUNNEL_PORTAL = 'rgba(35,40,50,0.85)';
const HEAT_RED: [number, number, number] = [229, 72, 77];
const STRESS_LO = '#f2b33d';
const STRESS_HI = '#e5484d';
const LIGHT_OFF = '#5a5f68';
const LIGHT_ON = ['#5fd38a', '#f5b841', '#f0605c'] as const; // green, amber, red
const LIGHT_BODY = '#3a3f48';
const ISLAND = '#9ccf8f';
const RED_HEX = '#e5484d';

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

const ROOF = BUILDING_COLORS.map((c) => mixHex(c, '#ffffff', 0.35));
const LOT = BUILDING_COLORS.map((c) => mixHex(c, '#ffffff', 0.5));

// -------------------------------------------------------------- math utils ----
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
function easeOutBack(x: number): number {
  const c1 = 1.70158, c3 = c1 + 1;
  const t = x - 1;
  return 1 + c3 * t * t * t + c1 * t * t;
}
/** cheap deterministic hash for tile indices */
function hash(i: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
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

// --------------------------------------------------------------- renderer ----
interface TerrainCache { canvas: HTMLCanvasElement | null; key: string; }
interface PinState { count: number; from: number; popAt: number; }

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  const maybeCtx = canvas.getContext('2d');
  if (!maybeCtx) return { render() {}, resize() {} };
  const ctx: CanvasRenderingContext2D = maybeCtx;
  const doc: Document = canvas.ownerDocument ?? document;

  const terrain: TerrainCache = { canvas: null, key: '' };
  const pinState = new Map<number, PinState>();
  const deg = { rev: -1, edges: null as RoadEdge[] | null, map: new Map<number, number>() };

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

    // background outside the map
    g.fillStyle = mixHex(theme.land, '#000000', 0.06);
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
        const ph = now * 0.9 + (h % 628) / 100;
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
      const ta = tiles[e.a], tb = tiles[e.b];
      if (ta === WATER || tb === WATER) bridges.push(e);
      else if (ta === HILL || tb === HILL) tunnels.push(e);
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

    // pass 3: fill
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
        const ta = tiles[e.a], tb = tiles[e.b];
        if ((ta === HILL) === (tb === HILL)) continue; // only one hill end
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

    // optional centre dashes on plain roads when zoomed in
    if (cam.zoom > 26 && normal.length) {
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 0.04;
      g.lineCap = 'butt';
      g.setLineDash([0.22, 0.26]);
      pathEdges(g, normal, W);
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
      } else {
        const bx = x + 0.8, by = y + 0.2;
        fillRR(g, bx - 0.11, by - 0.19, 0.22, 0.38, 0.06, LIGHT_BODY);
        const ph = now % 4.5;
        const active = ph < 2 ? 0 : ph < 2.5 ? 1 : 2;
        for (let k = 0; k < 3; k++) {
          g.fillStyle = k === active ? LIGHT_ON[k] : LIGHT_OFF;
          g.beginPath();
          circSub(g, bx, by - 0.12 + k * 0.12, 0.045);
          g.fill();
        }
      }
      g.restore();
    }

    // ----------------------------------------------------- buildings ----
    const time = state.time.t;
    for (const h of (state.houses ?? []) as House[]) {
      const s = easeOutBack(clamp01((time - h.bornAt) / 0.6));
      if (!(s > 0.001)) continue;
      const ci = h.color;
      const col = BUILDING_COLORS[ci] ?? BUILDING_COLORS[0];
      const dark = BUILDING_COLORS_DARK[ci] ?? BUILDING_COLORS_DARK[0];
      g.save();
      g.translate(h.x + 0.5, h.y + 0.5);
      g.scale(s, s);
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
      const s = easeOutBack(clamp01((time - d.bornAt) / 0.6));
      const col = BUILDING_COLORS[d.color] ?? BUILDING_COLORS[0];
      const dark = BUILDING_COLORS_DARK[d.color] ?? BUILDING_COLORS_DARK[0];
      const count = Math.max(0, Math.floor(d.pins || 0));
      let ps = pinState.get(d.id);
      if (!ps) {
        ps = { count, from: count, popAt: -1e9 };
        pinState.set(d.id, ps);
      } else if (count > ps.count) {
        ps.from = ps.count;
        ps.popAt = now;
        ps.count = count;
      } else if (count < ps.count) {
        ps.count = count;
        ps.from = count;
      }

      if (s > 0.001) {
        const cx = d.x + 1, cy = d.y + 1;
        g.save();
        g.translate(cx, cy);
        g.scale(s, s);
        // body + shadow
        fillRR(g, -0.93 + 0.06, -0.93 + 0.1, 1.86, 1.86, 0.3, theme.shadow);
        fillRR(g, -0.93, -0.93, 1.86, 1.86, 0.3, col);
        strokeRR(g, -0.93, -0.93, 1.86, 1.86, 0.3, dark, 0.05);
        // parking lot inset
        fillRR(g, -0.75, -0.75, 1.5, 1.5, 0.22, LOT[d.color] ?? LOT[0]);
        // faint stall lines
        g.strokeStyle = 'rgba(0,0,0,0.07)';
        g.lineWidth = 0.025;
        g.beginPath();
        for (const sx of [-0.335, 0, 0.335]) { g.moveTo(sx, -0.7); g.lineTo(sx, 0.7); }
        g.stroke();
        // entrance tab on the door tile edge (faces up or down, outside footprint)
        const ly = d.door.y - d.y;
        const lx = d.door.x - d.x;
        const cxTab = lx === 0 ? -0.5 : 0.5;
        const up = ly === 0;
        const edgeY = up ? -1 : 1;
        const tabY = up ? edgeY - 0.14 : edgeY - 0.02;
        fillRR(g, cxTab - 0.11, tabY, 0.22, 0.16, 0.05, theme.roadEdge);
        // pins (popped in for new arrivals)
        const shown = Math.min(count, 16);
        for (let k = 0; k < shown; k++) {
          const pop = k >= ps.from ? easeOutBack(clamp01((now - ps.popAt) / 0.35)) : 1;
          if (!(pop > 0.001)) continue;
          const px = -0.5 + (k % 4) * 0.333;
          const py = -0.45 + Math.floor(k / 4) * 0.35;
          g.save();
          g.translate(px, py);
          g.scale(pop, pop);
          g.beginPath();
          circSub(g, 0, 0, 0.09);
          g.fillStyle = '#ffffff';
          g.fill();
          g.strokeStyle = dark;
          g.lineWidth = 0.03;
          g.stroke();
          g.restore();
        }
        // stress ring
        const stress = clamp01(d.stress || 0);
        if (stress > 0.02) {
          g.lineCap = 'round';
          g.lineWidth = 0.12;
          g.strokeStyle = 'rgba(0,0,0,0.06)';
          g.beginPath();
          g.arc(0, 0, 1.3, 0, TAU);
          g.stroke();
          const alpha = stress > 0.7 ? 0.75 + 0.25 * Math.sin(now * 4) : 1;
          g.globalAlpha = alpha;
          g.strokeStyle = mixHex(STRESS_LO, STRESS_HI, stress);
          g.beginPath();
          g.arc(0, 0, 1.3, -Math.PI / 2, -Math.PI / 2 + stress * TAU);
          g.stroke();
          g.globalAlpha = 1;
        }
        g.restore();
      }
    }
    for (const id of Array.from(pinState.keys())) if (!seenDest.has(id)) pinState.delete(id);

    // ------------------------------------------------------- heatmap ----
    if (ui.heatmap && state.stats && state.stats.heat) {
      const heat = state.stats.heat;
      g.fillStyle = 'rgba(255,255,255,0.25)';
      g.fillRect(0, 0, W, H);
      const [hr, hg, hb] = HEAT_RED;
      for (let i = 0; i < heat.length && i < tiles.length; i++) {
        const v = heat[i];
        if (!(v > 0.03)) continue;
        const cx = (i % W) + 0.5, cy = Math.floor(i / W) + 0.5;
        const grad = g.createRadialGradient(cx, cy, 0, cx, cy, 1.2);
        grad.addColorStop(0, `rgba(${hr},${hg},${hb},${Math.min(1, v * 0.55)})`);
        grad.addColorStop(1, `rgba(${hr},${hg},${hb},0)`);
        g.fillStyle = grad;
        g.fillRect(cx - 1.2, cy - 1.2, 2.4, 2.4);
      }
    }

    // ---------------------------------------------------------- cars ----
    for (const c of (state.cars ?? []) as Car[]) {
      const a = isFinite(c.angle) ? c.angle : 0;
      const sn = Math.sin(a), cs = Math.cos(a);
      // lane offset: to the right of heading (screen y is down)
      const px = c.x - sn * 0.13, py = c.y + cs * 0.13;
      if (!isFinite(px) || !isFinite(py)) continue;
      const col = BUILDING_COLORS[c.color] ?? BUILDING_COLORS[0];
      const dark = BUILDING_COLORS_DARK[c.color] ?? BUILDING_COLORS_DARK[0];
      g.save();
      g.translate(px, py);
      g.rotate(a);
      if (c.phase === 'atDest') g.globalAlpha = 0.6;
      fillRR(g, -0.19 + 0.035, -0.11 + 0.05, 0.38, 0.22, 0.08, 'rgba(30,30,50,0.16)');
      fillRR(g, -0.19, -0.11, 0.38, 0.22, 0.08, col);
      strokeRR(g, -0.19, -0.11, 0.38, 0.22, 0.08, dark, 0.035);
      fillRR(g, 0.08, -0.08, 0.08, 0.16, 0.03, 'rgba(255,255,255,0.75)');
      g.restore();
    }

    // -------------------------------------------------------- overlays ----
    const hov = ui.hoverTile;
    if (hov) {
      const hx = hov.x, hy = hov.y;
      const tool = ui.tool;
      g.save();
      if (tool === 'god-dest') {
        g.globalAlpha = 0.5;
        fillRR(g, hx + 0.07, hy + 0.07, 1.86, 1.86, 0.3, BUILDING_COLORS[ui.godColor] ?? BUILDING_COLORS[0]);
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
      strokeRR(g, hx + 0.04, hy + 0.04, 0.92, 0.92, 0.14, 'rgba(0,0,0,0.25)', 0.05);
    }

    // ghost of the building being moved (god-move)
    if (ui.moving && hov) {
      g.save();
      g.globalAlpha = 0.6;
      if (ui.moving.kind === 'house') {
        const h = (state.houses ?? []).find((b) => b.id === ui.moving!.id);
        if (h) fillRR(g, hov.x + 0.12, hov.y + 0.12, 0.76, 0.76, 0.16, BUILDING_COLORS[h.color] ?? BUILDING_COLORS[0]);
      } else {
        const dd = (state.destinations ?? []).find((b) => b.id === ui.moving!.id);
        if (dd) fillRR(g, hov.x + 0.07, hov.y + 0.07, 1.86, 1.86, 0.3, BUILDING_COLORS[dd.color] ?? BUILDING_COLORS[0]);
      }
      g.restore();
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
      const pulse = 0.5 + 0.5 * Math.sin(now * 5);
      g.strokeStyle = alphaHex(theme.ui, 0.35 + 0.35 * pulse);
      g.lineWidth = 0.07;
      g.beginPath();
      circSub(g, sx, sy, 0.42 + 0.08 * pulse);
      g.stroke();
    }

    // selected building ring
    if (ui.selected) {
      let rx = 0, ry = 0, half = 0.62, isDest = false;
      if (ui.selected.kind === 'house') {
        const h = (state.houses ?? []).find((b) => b.id === ui.selected!.id);
        if (h) { rx = h.x + 0.5; ry = h.y + 0.5; }
        else half = -1;
      } else {
        const dd = dests.find((b) => b.id === ui.selected!.id);
        if (dd) { rx = dd.x + 1; ry = dd.y + 1; half = 1.12; isDest = true; }
        else half = -1;
      }
      if (half > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(now * 3);
        const r = half + 0.04 * pulse;
        g.strokeStyle = alphaHex(theme.ui, 0.55);
        g.lineWidth = 0.06;
        if (isDest) {
          g.beginPath();
          rrSub(g, rx - r, ry - r, 2 * r, 2 * r, 0.4);
          g.stroke();
        } else {
          g.beginPath();
          circSub(g, rx, ry, r);
          g.stroke();
        }
      }
    }

    g.restore(); // end world transform

    // vignette (screen space)
    g.setTransform(d, 0, 0, d, 0, 0);
    const vg = g.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.45, vw / 2, vh / 2, Math.max(vw, vh) * 0.75);
    vg.addColorStop(0, 'rgba(40,40,60,0)');
    vg.addColorStop(1, 'rgba(40,40,60,0.10)');
    g.fillStyle = vg;
    g.fillRect(0, 0, vw, vh);
  }

  return { render, resize };
}
