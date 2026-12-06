/*
 * Lemon Lane - side-view street scene.
 * Plain browser ES module: no libraries, no build step, no external assets.
 *
 *   const scene = createScene(hostDiv);
 *   scene.setSetting({...});            // redraw the static scene
 *   scene.play(events, { speed, onTime, onEvent, onDone });
 *   scene.skip();                       // jump to end, calls onDone once
 *   scene.stop();                       // stop, clear customers, no onDone
 *
 * Game time: 540 minutes take 60 real seconds at speed 1 (9 min/s x speed).
 * Walking is simulated in game minutes so that customers reach the stand
 * at their event time regardless of the playback speed.
 */

const NS = 'http://www.w3.org/2000/svg';

const INK = '#5B4636';
const BUTTER = '#FFE58A';
const LEMON = '#FFD43B';
const MINT = '#9BE3C3';
const PEACH = '#FFB59A';
const SKY = '#BFE6FF';
const CREAM = '#FFF8E7';
const CORAL = '#FF6B6B';
const SKIN = '#F6C9A0';
const TONE_LOVED = '#CDF5DC';
const TONE_OK = '#FFFFFF';
const TONE_MEH = '#FFD5CC';
const TONE_NEUTRAL = '#FFFFFF';
const FONT = '"Nunito","Segoe UI Rounded","Trebuchet MS",sans-serif';

const VB_W = 980;
const VB_H = 560;
const GAME_END = 540;
const SIM_MIN_PER_SEC = 9;
const WALK_PX = 140; // px per real second at speed 1
const PX_PER_MIN = WALK_PX / SIM_MIN_PER_SEC;
const GROUND_Y = 470;
const LEFT_X = -40;
const RIGHT_X = 1020;
const OFF_LEFT = -70;
const OFF_RIGHT = 1050;
const CROSS_X = 480;
const PAUSE_X = 296;
const RIVAL_X = 920;
const QUEUE_X = 676;
const QUEUE_GAP = 70;
const QUEUE_LIMIT_X = RIVAL_X - 70; // queue wraps to a second row past this x
const QUEUE_LANE_Y = GROUND_Y - 22; // queued people stand 22px behind the walking lane
const QUEUE_ROW_DY = 18;
const BLEED_L = -600; // backdrop extends past the 980 viewBox so wide hosts have no empty bands
const BLEED_R = 1580;
const BLEED_W = BLEED_R - BLEED_L;
const SKY_TOP = -400;
const SKY_BOTTOM = 900;
const BUBBLE_H = 26;
const BUBBLE_STEP = 30;
const BUBBLE_LEVELS = 3;
const MAX_SPRITES = 25;
const MAX_AMBIENT = 2;
const ADULT_K = 0.6;
const KID_K = 0.43;
const STAND_DY = -93; // mockup stand coordinates lifted onto this layout
const PAUSE_SEC = 0.6;
const SERVED_SEC = 0.9;
const BUBBLE_SEC = 1.2;
const BUBBLE_FADE = 0.4;
const STYLE_ID = 'll-scene-style';
const LOCS = ['suburbs', 'park', 'beach', 'downtown', 'fest'];
const SKIES = ['sunny', 'partly', 'cloudy', 'rain', 'storm'];
const KINDS = ['kid', 'jogger', 'office', 'tourist', 'foodie'];

/* ------------------------------------------------------------------ *
 * SVG element helpers. Attribute keys may use "_" for "-"
 * (stroke_width -> stroke-width). R takes w/h instead of width/height.
 * ------------------------------------------------------------------ */

function E(tag, attrs, kids) {
  const el = document.createElementNS(NS, tag);
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const v = attrs[key];
      if (v === undefined || v === null || v === false) continue;
      el.setAttribute(key.replace(/_/g, '-'), String(v));
    }
  }
  if (kids) {
    for (const kid of kids) {
      if (kid === undefined || kid === null || kid === false) continue;
      el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    }
  }
  return el;
}

const G = (a, k) => E('g', a, k);
const C = (a) => E('circle', a);
const EL = (a) => E('ellipse', a);
const P = (a) => E('path', a);
const L = (a) => E('line', a);
const T = (a, s) => E('text', a, [s]);
function R(a) {
  const { w, h, ...rest } = a;
  return E('rect', { ...rest, width: w, height: h });
}

function estWidth(text) {
  let w = 0;
  for (const ch of text) w += ch.codePointAt(0) > 0x2000 ? 15 : 7.4;
  return w;
}

function rnd(a, b) {
  return a + Math.random() * (b - a);
}

function serveTime(ev) {
  return typeof ev.serveT === 'number' ? ev.serveT : (Number(ev.t) || 0) + 5;
}

/* ------------------------------------------------------------------ *
 * Shared defs (gradients, patterns, filter). Built once per scene.
 * ------------------------------------------------------------------ */

function buildDefs() {
  const skyGrad = (id, cols) =>
    E('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 },
      cols.map((c, i) => E('stop', { offset: [0, 0.7, 1][i], 'stop-color': c })));
  return E('defs', null, [
    skyGrad('ll-sky-sunny', ['#BFE6FF', '#DDF1FF', '#FFF3D6']),
    skyGrad('ll-sky-partly', ['#B3DDF8', '#D5EDFC', '#FFF0CF']),
    skyGrad('ll-sky-cloudy', ['#C3D2E1', '#E0E8F0', '#F1F0E9']),
    skyGrad('ll-sky-rain', ['#9AAFC5', '#BFCDDC', '#D6DFE8']),
    skyGrad('ll-sky-storm', ['#4E5F77', '#71839B', '#98A7B9']),
    E('radialGradient', { id: 'll-halo', cx: 0.5, cy: 0.5, r: 0.5 }, [
      E('stop', { offset: 0, 'stop-color': LEMON, 'stop-opacity': 0.9 }),
      E('stop', { offset: 1, 'stop-color': LEMON, 'stop-opacity': 0 }),
    ]),
    E('pattern', { id: 'll-picket', width: 24, height: 56, patternUnits: 'userSpaceOnUse' }, [
      R({ x: 3, y: 0, w: 17, h: 56, rx: 7, fill: CREAM, stroke: INK, stroke_width: 2.5 }),
    ]),
    E('pattern', { id: 'll-stripe', width: 77, height: 10, patternUnits: 'userSpaceOnUse', patternTransform: 'translate(326 0)' }, [
      R({ x: 0, y: 0, w: 38.5, h: 10, fill: LEMON }),
      R({ x: 38.5, y: 0, w: 38.5, h: 10, fill: '#FFFFFF' }),
    ]),
    E('pattern', { id: 'll-planks', width: 256, height: 34, patternUnits: 'userSpaceOnUse', patternTransform: 'translate(352 236)' }, [
      R({ x: 0, y: 0, w: 256, h: 34, fill: '#FFF0C8' }),
      R({ x: 0, y: 32, w: 256, h: 2, fill: '#E9C98F' }),
    ]),
    E('pattern', { id: 'll-slats', width: 46, height: 112, patternUnits: 'userSpaceOnUse', patternTransform: 'translate(346 412)' }, [
      R({ x: 0, y: 0, w: 46, h: 112, fill: '#E8B07E' }),
      R({ x: 44, y: 0, w: 3, h: 112, fill: '#C98E5E', opacity: 0.6 }),
    ]),
    E('pattern', { id: 'll-pave', width: 90, height: 50, patternUnits: 'userSpaceOnUse' }, [
      R({ x: 88, y: 0, w: 2.5, h: 50, fill: INK, opacity: 0.16 }),
    ]),
    E('filter', { id: 'll-glow', x: '-30%', y: '-30%', width: '160%', height: '160%' }, [
      E('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 3.5, result: 'blur' }),
      E('feMerge', null, [E('feMergeNode', { in: 'blur' }), E('feMergeNode', { in: 'SourceGraphic' })]),
    ]),
  ]);
}

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent =
    '@keyframes ll-rain-fall { from { transform: translate(0px, -30px); } to { transform: translate(-40px, 600px); } }' +
    ' .ll-rain-line { animation-name: ll-rain-fall; animation-timing-function: linear; animation-iteration-count: infinite; }';
  document.head.appendChild(style);
}

/* ------------------------------------------------------------------ *
 * Sky
 * ------------------------------------------------------------------ */

function cloud(x, y, s, fill, shade) {
  return G({ transform: `translate(${x} ${y}) scale(${s})` }, [
    G({ fill }, [
      C({ cx: 0, cy: 0, r: 30 }),
      C({ cx: 36, cy: -14, r: 40 }),
      C({ cx: 78, cy: -2, r: 30 }),
      R({ x: -30, y: 0, w: 138, h: 30, rx: 15 }),
    ]),
    R({ x: -24, y: 22, w: 126, h: 8, rx: 4, fill: shade }),
  ]);
}

function sunNode() {
  const rays = [
    [882, 100, 904, 100], [864, 144, 879, 159], [820, 162, 820, 184], [776, 144, 761, 159],
    [758, 100, 736, 100], [776, 56, 761, 41], [820, 38, 820, 16], [864, 56, 879, 41],
  ];
  return G({}, [
    C({ cx: 820, cy: 100, r: 92, fill: 'url(#ll-halo)', stroke: 'none' }),
    G({ stroke: LEMON, stroke_width: 6, stroke_linecap: 'round' },
      rays.map(([x1, y1, x2, y2]) => L({ x1, y1, x2, y2 }))),
    C({ cx: 820, cy: 100, r: 46, fill: LEMON, stroke: INK, stroke_width: 3 }),
    C({ cx: 805, cy: 84, r: 14, fill: BUTTER, stroke: 'none' }),
  ]);
}

const HEAVY_CLOUDS = [[60, 60, 1], [300, 30, 0.8], [520, 70, 1.1], [760, 40, 0.9], [900, 190, 0.7], [200, 190, 0.7], [600, 200, 0.6]];
const CLOUD_SETS = {
  sunny: { fill: '#FFFFFF', shade: '#D6ECFF', sun: true, list: [[160, 80, 1], [560, 50, 0.8], [40, 180, 0.55]] },
  partly: { fill: '#FFFFFF', shade: '#D6ECFF', sun: true, list: [[120, 70, 0.9], [520, 46, 0.7], [880, 200, 0.6], [250, 190, 0.5], [790, 118, 0.8]] },
  cloudy: { fill: '#F4F7FA', shade: '#C9D6E2', sun: false, list: HEAVY_CLOUDS },
  rain: { fill: '#DCE4EC', shade: '#AEBFCF', sun: false, list: HEAVY_CLOUDS },
  storm: { fill: '#8E9FB5', shade: '#66788F', sun: false, list: HEAVY_CLOUDS },
};

function skyNodes(sky) {
  const set = CLOUD_SETS[sky];
  const out = [R({ x: BLEED_L, y: SKY_TOP, w: BLEED_W, h: 520 - SKY_TOP, fill: `url(#ll-sky-${sky})` })];
  if (set.sun) out.push(sunNode());
  for (const [x, y, s] of set.list) out.push(cloud(x, y, s, set.fill, set.shade));
  // extra clouds past the viewBox edges for wide hosts
  out.push(cloud(-130, 110, 1, set.fill, set.shade));
  out.push(cloud(1090, 120, 1, set.fill, set.shade));
  return out;
}

function rainNodes(sky) {
  const n = sky === 'storm' ? 70 : 40;
  const lines = [];
  for (let i = 0; i < n; i++) {
    const x = rnd(-30, VB_W + 30);
    const y = rnd(0, VB_H);
    lines.push(L({
      x1: x.toFixed(1), y1: y.toFixed(1), x2: (x - 5).toFixed(1), y2: (y + 16).toFixed(1),
      class: 'll-rain-line', stroke: '#4F7FAF', stroke_width: 2, stroke_linecap: 'round',
      opacity: sky === 'storm' ? 0.7 : 0.5,
      style: `animation-duration:${rnd(0.6, 1.1).toFixed(2)}s;animation-delay:-${rnd(0, 1.2).toFixed(2)}s`,
    }));
  }
  return G({ 'pointer-events': 'none' }, lines);
}

/* ------------------------------------------------------------------ *
 * Location backdrops (behind the ground) and props (in front of it)
 * ------------------------------------------------------------------ */

function hills() {
  return [
    P({ d: 'M-600 317 L-10 317 C120 197 260 189 400 277 S680 203 990 257 S1300 290 1580 257 L1580 900 L-600 900 Z', fill: MINT, stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }),
    P({ d: 'M400 277 C470 237 560 227 640 267', fill: 'none', stroke: '#7FD1A6', stroke_width: 6, stroke_linecap: 'round', opacity: 0.6 }),
    P({ d: 'M-600 343 L-10 343 C150 267 330 259 520 331 S860 289 990 319 S1300 340 1580 319 L1580 900 L-600 900 Z', fill: '#7FD1A6', stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }),
  ];
}

function house(x, w, body, roof) {
  const top = 292;
  return G({ stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
    R({ x, y: top, w, h: 84, rx: 4, fill: body }),
    P({ d: `M${x - 12} ${top + 2} L${x + w / 2} ${top - 62} L${x + w + 12} ${top + 2} Z`, fill: roof }),
    R({ x: x + w * 0.14, y: top + 22, w: w * 0.24, h: 26, rx: 4, fill: SKY }),
    R({ x: x + w * 0.6, y: top + 22, w: w * 0.24, h: 26, rx: 4, fill: SKY }),
    R({ x: x + w * 0.4, y: top + 48, w: w * 0.2, h: 36, rx: 4, fill: '#C48F6A' }),
  ]);
}

function building(x, y, w, h, fill) {
  const kids = [R({ x, y, w, h, rx: 10, fill })];
  for (let wy = y + 18; wy < y + h - 40; wy += 34) {
    for (let wx = x + 14; wx < x + w - 30; wx += 34) {
      kids.push(R({ x: wx, y: wy, w: 18, h: 22, rx: 4, fill: CREAM }));
    }
  }
  return G({ stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, kids);
}

function lamp(x) {
  return G({ stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
    C({ cx: x, cy: 238, r: 40, fill: LEMON, opacity: 0.25, stroke: 'none' }),
    R({ x: x - 3.5, y: 250, w: 7, h: 180, rx: 3, fill: INK }),
    R({ x: x - 12, y: 424, w: 24, h: 10, rx: 4, fill: INK }),
    P({ d: `M${x - 16} 252 Q${x} 224 ${x + 16} 252 Z`, fill: CREAM }),
    R({ x: x - 9, y: 252, w: 18, h: 8, rx: 3, fill: LEMON }),
  ]);
}

function tree(x, y, s, col = '#6CC59A') {
  return G({ transform: `translate(${x} ${y}) scale(${s})`, stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
    R({ x: -9, y: -80, w: 18, h: 90, rx: 6, fill: '#C48F6A' }),
    C({ cx: 0, cy: -120, r: 56, fill: col }),
    C({ cx: -30, cy: -86, r: 36, fill: col }),
    C({ cx: 30, cy: -92, r: 38, fill: col }),
    C({ cx: -12, cy: -140, r: 16, fill: MINT, stroke: 'none' }),
  ]);
}

function palm(x, y) {
  const tx = x + 10;
  const ty = y - 150;
  const kids = [
    P({ d: `M${x} ${y} Q${x + 22} ${y - 80} ${tx} ${ty}`, fill: 'none', stroke: '#C48F6A', stroke_width: 14, stroke_linecap: 'round' }),
  ];
  for (const ang of [-160, -120, -70, -20, 20]) {
    kids.push(EL({ cx: tx + 24, cy: ty, rx: 30, ry: 10, fill: '#6CC59A', transform: `rotate(${ang} ${tx} ${ty})` }));
  }
  kids.push(C({ cx: tx - 4, cy: ty + 8, r: 6, fill: '#C48F6A' }));
  return G({ stroke: INK, stroke_width: 2.5, stroke_linejoin: 'round' }, kids);
}

function umbrella(x, y) {
  return G({ stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
    L({ x1: x, y1: y, x2: x, y2: y - 76, stroke: '#C48F6A', stroke_width: 5 }),
    P({ d: `M${x - 48} ${y - 70} Q${x - 40} ${y - 120} ${x} ${y - 120} L${x} ${y - 70} Z`, fill: LEMON }),
    P({ d: `M${x} ${y - 120} Q${x + 40} ${y - 120} ${x + 48} ${y - 70} L${x} ${y - 70} Z`, fill: CREAM }),
    P({ d: `M${x - 48} ${y - 70} Q${x} ${y - 52} ${x + 48} ${y - 70}`, fill: 'none' }),
  ]);
}

function seaNodes() {
  const out = [R({ x: BLEED_L, y: 262, w: BLEED_W, h: 120, fill: '#8FD8F0' })];
  for (let i = 0; i < 6; i++) {
    const x = 60 + i * 160;
    const y = 300 + (i % 2) * 20;
    out.push(P({ d: `M${x} ${y} q 14 -10 28 0 t 28 0`, fill: 'none', stroke: '#FFFFFF', stroke_width: 3, stroke_linecap: 'round' }));
  }
  return out;
}

function cityNodes() {
  return [
    building(-10, 160, 170, 212, PEACH),
    building(150, 200, 130, 172, MINT),
    building(292, 226, 370, 146, '#FFF0C8'),
    building(730, 176, 140, 196, BUTTER),
    building(860, 210, 140, 162, SKY),
  ];
}

function tent(x0, w, top, base, col1, col2) {
  const apex = x0 + w / 2;
  const n = 6;
  const kids = [];
  for (let i = 0; i < n; i++) {
    const a = x0 + (w * i) / n;
    const b = x0 + (w * (i + 1)) / n;
    kids.push(P({ d: `M${apex} ${top} L${a} ${base} L${b} ${base} Z`, fill: i % 2 ? col2 : col1 }));
  }
  kids.push(P({ d: `M${x0} ${base} L${apex} ${top} L${x0 + w} ${base} Z`, fill: 'none' }));
  return G({ stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, kids);
}

function bunting() {
  const p0 = [0, 120];
  const p1 = [490, 230];
  const p2 = [980, 120];
  const at = (t) => [
    (1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
    (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1],
  ];
  const cols = [LEMON, MINT, PEACH, SKY, CREAM];
  const kids = [P({ d: 'M0 120 Q490 230 980 120', fill: 'none', stroke: INK, stroke_width: 2 })];
  const n = 16;
  for (let i = 0; i < n; i++) {
    const [x, y] = at((i + 0.5) / n);
    kids.push(P({ d: `M${(x - 13).toFixed(1)} ${y.toFixed(1)} L${(x + 13).toFixed(1)} ${y.toFixed(1)} L${x.toFixed(1)} ${(y + 26).toFixed(1)} Z`, fill: cols[i % cols.length], stroke: INK, stroke_width: 2, stroke_linejoin: 'round' }));
  }
  return G({}, kids);
}

function ferrisWheel(cx, cy, r) {
  const kids = [
    P({ d: `M${cx - 44} ${cy + r + 4} L${cx - 70} 372 M${cx + 44} ${cy + r + 4} L${cx + 70} 372`, fill: 'none', stroke: INK, stroke_width: 4, stroke_linecap: 'round' }),
    C({ cx, cy, r, fill: 'none', stroke: INK, stroke_width: 5 }),
    C({ cx, cy, r: r - 8, fill: 'none', stroke: LEMON, stroke_width: 3 }),
  ];
  const fills = [MINT, PEACH, BUTTER, SKY];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    kids.push(L({ x1: cx, y1: cy, x2: px.toFixed(1), y2: py.toFixed(1), stroke: INK, stroke_width: 2 }));
    kids.push(R({ x: (px - 8).toFixed(1), y: (py - 6).toFixed(1), w: 16, h: 14, rx: 4, fill: fills[i % 4], stroke: INK, stroke_width: 2.5 }));
  }
  kids.push(C({ cx, cy, r: 8, fill: INK }));
  return G({}, kids);
}

function locBack(loc) {
  switch (loc) {
    case 'park':
      return hills();
    case 'beach':
      return seaNodes();
    case 'downtown':
      return cityNodes();
    case 'fest':
      return [...hills(), tent(-20, 260, 214, 372, LEMON, CREAM), tent(740, 260, 200, 372, MINT, CREAM), bunting(), ferrisWheel(860, 250, 95)];
    default:
      return [...hills(), house(-10, 170, '#FFF0C8', PEACH), house(800, 190, '#E9F7FF', MINT)];
  }
}

function picketFence(x, w) {
  return G({}, [
    R({ x, y: 370, w, h: 60, fill: 'url(#ll-picket)' }),
    R({ x, y: 366, w, h: 8, fill: CREAM, stroke: INK, stroke_width: 2.5 }),
  ]);
}

function bench(x, y) {
  return G({ stroke: INK, stroke_width: 2.5, stroke_linejoin: 'round' }, [
    R({ x: x + 4, y: y - 6, w: 6, h: 14, fill: INK }),
    R({ x: x + 60, y: y - 6, w: 6, h: 14, fill: INK }),
    R({ x, y: y - 16, w: 70, h: 10, rx: 3, fill: '#E8B07E' }),
    R({ x, y: y - 30, w: 70, h: 8, rx: 3, fill: '#E8B07E' }),
  ]);
}

function pond(x, y) {
  return G({ stroke: INK, stroke_width: 3 }, [
    EL({ cx: x, cy: y, rx: 110, ry: 20, fill: '#8FD8F0' }),
    P({ d: `M${x - 60} ${y - 6} q 20 -6 40 0`, fill: 'none', stroke: CREAM, stroke_width: 3, stroke_linecap: 'round' }),
    P({ d: `M${x + 20} ${y + 8} q 22 -5 44 0`, fill: 'none', stroke: CREAM, stroke_width: 3, stroke_linecap: 'round' }),
  ]);
}

function locFront(loc) {
  switch (loc) {
    case 'suburbs':
      return [picketFence(0, 300), picketFence(664, 316), tree(40, 420, 1), tree(940, 420, 0.9)];
    case 'park':
      return [tree(40, 420, 1), tree(940, 420, 1), pond(170, 404), bench(720, 412)];
    case 'beach':
      return [palm(40, 420), palm(940, 420), umbrella(190, 430), umbrella(800, 430)];
    case 'downtown':
      return [lamp(250), lamp(740)];
    default:
      return [];
  }
}

function groundNodes(loc) {
  const band = loc === 'beach' ? '#F7E3B0' : loc === 'downtown' ? '#EFE3D0' : '#A8E6A1';
  const out = [R({ x: BLEED_L, y: 372, w: BLEED_W, h: 58, fill: band })];
  if (loc !== 'beach' && loc !== 'downtown') {
    out.push(R({ x: BLEED_L, y: 372, w: BLEED_W, h: 4, fill: '#8FD98A' }));
    for (const [x, y, c] of [[120, 398, PEACH], [700, 412, LEMON], [880, 396, PEACH], [600, 392, LEMON], [40, 404, LEMON]]) {
      out.push(C({ cx: x, cy: y, r: 4.5, fill: c, stroke: INK, stroke_width: 1.5 }));
    }
  }
  // sidewalk
  out.push(R({ x: BLEED_L, y: 430, w: BLEED_W, h: 50, fill: '#FFEBC9' }));
  out.push(R({ x: BLEED_L, y: 430, w: BLEED_W, h: 50, fill: 'url(#ll-pave)' }));
  out.push(R({ x: BLEED_L, y: 430, w: BLEED_W, h: 3, fill: INK, opacity: 0.5 }));
  // curb and street (road colour runs to the bottom of any host)
  out.push(R({ x: BLEED_L, y: 480, w: BLEED_W, h: SKY_BOTTOM - 480, fill: '#D9CFC1' }));
  out.push(R({ x: BLEED_L, y: 480, w: BLEED_W, h: 9, fill: CREAM, stroke: INK, stroke_width: 3 }));
  out.push(L({ x1: BLEED_L, y1: 524, x2: BLEED_R, y2: 524, stroke: LEMON, stroke_width: 6, stroke_dasharray: '34 24' }));
  return out;
}

function carNode() {
  return G({ transform: 'translate(690 506)', stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
    R({ x: 0, y: 0, w: 150, h: 40, rx: 16, fill: SKY }),
    P({ d: 'M34 0 Q44 -18 64 -18 L100 -18 Q114 -18 120 0 Z', fill: SKY }),
    P({ d: 'M42 -2 Q50 -12 64 -12 L98 -12 Q108 -12 112 -2 Z', fill: '#FFFFFF', stroke_width: 2.4 }),
    C({ cx: 36, cy: 40, r: 12, fill: INK }),
    C({ cx: 116, cy: 40, r: 12, fill: INK }),
    C({ cx: 36, cy: 40, r: 4, fill: CREAM, stroke: 'none' }),
    C({ cx: 116, cy: 40, r: 4, fill: CREAM, stroke: 'none' }),
    R({ x: 136, y: 12, w: 10, h: 7, rx: 3, fill: LEMON }),
  ]);
}

/* ------------------------------------------------------------------ *
 * Stand (mockup coordinates, lifted by STAND_DY)
 * ------------------------------------------------------------------ */

function keeperNodes(dx, bodyCol, capCol, bobs) {
  const bob = G({}, [
    G({ transform: `translate(${dx} 0)`, stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
      R({ x: 446, y: 380, w: 48, h: 22, rx: 9, fill: bodyCol }),
      C({ cx: 470, cy: 354, r: 26, fill: SKIN }),
      P({ d: 'M444 350 Q444 322 470 322 Q496 322 496 350 Q486 338 470 338 Q454 338 444 350 Z', fill: INK, stroke: 'none' }),
      P({ d: 'M446 334 Q470 312 494 334 L494 340 Q470 326 446 340 Z', fill: capCol }),
      C({ cx: 461, cy: 356, r: 3, fill: INK, stroke: 'none' }),
      C({ cx: 479, cy: 356, r: 3, fill: INK, stroke: 'none' }),
      C({ cx: 455, cy: 366, r: 4.5, fill: PEACH, opacity: 0.8, stroke: 'none' }),
      C({ cx: 485, cy: 366, r: 4.5, fill: PEACH, opacity: 0.8, stroke: 'none' }),
      P({ d: 'M463 366 Q470 372 477 366', fill: 'none', stroke_width: 2.5, stroke_linecap: 'round' }),
    ]),
  ]);
  bobs.push(bob);
  return bob;
}

function signNode(st) {
  const neon = st.upgrades.sign >= 2;
  return G({ filter: neon ? 'url(#ll-glow)' : null }, [
    R({ x: 380, y: 250, w: 200, h: 52, rx: 10, fill: INK, stroke: neon ? LEMON : INK, stroke_width: 3 }),
    R({ x: 386, y: 256, w: 188, h: 40, rx: 7, fill: 'none', stroke: CREAM, stroke_width: 1.5, stroke_dasharray: '4 4', stroke_opacity: 0.6 }),
    T({ x: 480, y: 286, text_anchor: 'middle', font_family: FONT, font_size: 20, font_weight: 900, fill: neon ? LEMON : CREAM, stroke: 'none', letter_spacing: 0.5 },
      `LEMONADE $${st.price.toFixed(2)}`),
  ]);
}

function flavorTag(fl) {
  const label = `${fl.icon || ''} ${fl.name}`.trim();
  return G({ stroke: INK, stroke_width: 2.5 }, [
    R({ x: 420, y: 300, w: 120, h: 22, rx: 11, fill: MINT }),
    T({ x: 480, y: 316, text_anchor: 'middle', font_family: FONT, font_size: 13, font_weight: 900, fill: INK, stroke: 'none' }, label),
  ]);
}

function lightsNode() {
  const kids = [];
  const pts = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const x = (1 - t) * (1 - t) * 330 + 2 * (1 - t) * t * 480 + t * t * 630;
    const y = (1 - t) * (1 - t) * 234 + 2 * (1 - t) * t * 262 + t * t * 234;
    pts.push([x, y]);
  }
  kids.push(P({ d: `M${pts[0][0]} ${pts[0][1]} Q480 262 ${pts[10][0]} ${pts[10][1]}`, fill: 'none', stroke: INK, stroke_width: 1.5 }));
  const cols = [LEMON, MINT, CREAM];
  pts.forEach(([x, y], i) => kids.push(C({ cx: x.toFixed(1), cy: y.toFixed(1), r: 4.5, fill: cols[i % 3], stroke: INK, stroke_width: 1.5 })));
  return G({}, kids);
}

function standNodes(st, bobs) {
  const u = st.upgrades;
  const kids = [];
  kids.push(EL({ cx: 482, cy: 526, rx: 168, ry: 9, fill: INK, opacity: 0.18, stroke: 'none' }));
  kids.push(R({ x: 352, y: 236, w: 256, h: 160, fill: 'url(#ll-planks)', stroke: INK, stroke_width: 3 }));
  kids.push(R({ x: 338, y: 236, w: 18, h: 292, rx: 6, fill: '#E8B07E', stroke: INK, stroke_width: 3 }));
  kids.push(R({ x: 604, y: 236, w: 18, h: 292, rx: 6, fill: '#E8B07E', stroke: INK, stroke_width: 3 }));
  kids.push(signNode(st));
  if (st.flavor) kids.push(flavorTag(st.flavor));

  // helper keeper behind the counter
  if (st.helper) kids.push(keeperNodes(120, PEACH, MINT, bobs));
  kids.push(keeperNodes(0, MINT, LEMON, bobs));
  // keeper arms
  kids.push(R({ x: 428, y: 384, w: 14, h: 28, rx: 7, fill: MINT, stroke: INK, stroke_width: 3 }));
  kids.push(R({ x: 498, y: 384, w: 14, h: 28, rx: 7, fill: MINT, stroke: INK, stroke_width: 3 }));

  // counter
  kids.push(R({ x: 346, y: 412, w: 288, h: 112, rx: 6, fill: 'url(#ll-slats)', stroke: INK, stroke_width: 3 }));
  kids.push(R({ x: 334, y: 390, w: 312, h: 24, rx: 9, fill: '#F0BE8E', stroke: INK, stroke_width: 3 }));
  kids.push(R({ x: 346, y: 396, w: 288, h: 5, rx: 2.5, fill: CREAM, opacity: 0.6 }));
  if (u.stand >= 2) kids.push(R({ x: 346, y: 412, w: 288, h: 8, fill: MINT, stroke: INK, stroke_width: 2.5 }));

  // counter items
  const liq = st.flavor ? MINT : LEMON;
  kids.push(G({ stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
    P({ d: 'M372 390 L372 352 Q372 336 388 336 L400 336 Q416 336 416 352 L416 390 Z', fill: '#FFF3B8' }),
    P({ d: 'M378 364 L410 364 L410 388 Q410 390 407 390 L381 390 Q378 390 378 388 Z', fill: liq, stroke: 'none' }),
    P({ d: 'M416 350 Q434 352 432 370 Q430 384 416 382', fill: 'none', stroke_linecap: 'round' }),
    R({ x: 384, y: 350, w: 12, h: 12, rx: 2, fill: SKY, transform: 'rotate(12 390 356)', stroke_width: 2 }),
    R({ x: 398, y: 344, w: 11, h: 11, rx: 2, fill: SKY, transform: 'rotate(-10 403 350)', stroke_width: 2 }),
    P({ d: 'M514 358 L538 358 L535 388 L517 388 Z', fill: CREAM }),
    P({ d: 'M516 366 L536 366 L534.5 387 L517.5 387 Z', fill: liq, stroke: 'none' }),
    P({ d: 'M544 352 L568 352 L565 388 L547 388 Z', fill: CREAM }),
    P({ d: 'M546 362 L566 362 L564.5 387 L547.5 387 Z', fill: liq, stroke: 'none' }),
    EL({ cx: 600, cy: 384, rx: 14, ry: 10, fill: LEMON, stroke_width: 2.6 }),
    EL({ cx: 596, cy: 380, rx: 4, ry: 2, fill: '#FFF3B8', stroke: 'none' }),
  ]));

  // upgrades that sit on the counter
  if (u.register >= 1) {
    kids.push(G({ stroke: INK, stroke_width: 3 }, [
      R({ x: 336, y: 356, w: 30, h: 34, rx: 4, fill: MINT }),
      R({ x: 341, y: 362, w: 20, h: 9, rx: 2, fill: CREAM }),
      C({ cx: 344, cy: 378, r: 2.5, fill: INK, stroke: 'none' }),
      C({ cx: 352, cy: 378, r: 2.5, fill: INK, stroke: 'none' }),
      C({ cx: 360, cy: 378, r: 2.5, fill: INK, stroke: 'none' }),
    ]));
  }
  if (u.juicer >= 2) {
    kids.push(G({ stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
      R({ x: 428, y: 358, w: 38, h: 32, rx: 6, fill: MINT }),
      P({ d: 'M432 358 Q447 340 462 358 Z', fill: BUTTER }),
      C({ cx: 447, cy: 352, r: 8, fill: LEMON }),
    ]));
  } else if (u.juicer >= 1) {
    kids.push(G({ stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
      R({ x: 432, y: 366, w: 30, h: 24, rx: 4, fill: SKY }),
      P({ d: 'M436 366 Q447 352 458 366 Z', fill: BUTTER }),
    ]));
  }

  // awning
  kids.push(R({ x: 326, y: 170, w: 308, h: 46, fill: 'url(#ll-stripe)', stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }));
  for (let i = 0; i < 8; i++) {
    kids.push(C({ cx: (345.25 + i * 38.5).toFixed(2), cy: 216, r: 19.25, fill: i % 2 === 0 ? LEMON : '#FFFFFF', stroke: INK, stroke_width: 2.6 }));
  }
  kids.push(R({ x: 316, y: 160, w: 328, h: 14, rx: 7, fill: CREAM, stroke: INK, stroke_width: 3 }));
  if (u.stand >= 2) kids.push(lightsNode());

  return G({ transform: `translate(0 ${STAND_DY})` }, kids);
}

function potNode(x, y) {
  return G({ stroke: INK, stroke_width: 2.5, stroke_linejoin: 'round' }, [
    R({ x, y, w: 22, h: 20, rx: 4, fill: PEACH }),
    C({ cx: x + 6, cy: y - 2, r: 6, fill: LEMON }),
    C({ cx: x + 16, cy: y - 4, r: 6, fill: CREAM }),
    C({ cx: x + 11, cy: y - 10, r: 5, fill: MINT }),
  ]);
}

function cooler(lvl) {
  const kids = [
    R({ x: 268, y: 396, w: 50, h: 35, rx: 6, fill: SKY }),
    R({ x: 264, y: 389, w: 58, h: 9, rx: 4, fill: CREAM }),
    R({ x: 268, y: 416, w: 50, h: 6, fill: MINT, stroke: 'none' }),
  ];
  if (lvl >= 2) {
    kids.push(R({ x: 282, y: 380, w: 22, h: 7, rx: 3, fill: INK }));
    kids.push(C({ cx: 293, cy: 426, r: 4, fill: CORAL, stroke: 'none' }));
  }
  return G({ stroke: INK, stroke_width: 2.8, stroke_linejoin: 'round' }, kids);
}

function aFrame(price) {
  return G({ stroke: INK, stroke_width: 2.6, stroke_linejoin: 'round' }, [
    P({ d: 'M236 426 L226 452 M252 426 L262 452', fill: 'none', stroke_linecap: 'round' }),
    R({ x: 226, y: 396, w: 36, h: 32, rx: 5, fill: BUTTER }),
    T({ x: 244, y: 417, text_anchor: 'middle', font_family: FONT, font_size: 11, font_weight: 900, fill: INK, stroke: 'none' }, `$${price.toFixed(2)}`),
  ]);
}

function parasolNode() {
  return G({ stroke: INK, stroke_width: 3, stroke_linejoin: 'round' }, [
    R({ x: 147, y: 236, w: 6, h: 196, rx: 3, fill: '#C48F6A' }),
    P({ d: 'M88 236 Q150 160 212 236 Q200 250 188 236 Q176 250 150 236 Q124 250 112 236 Q100 250 88 236 Z', fill: LEMON }),
    P({ d: 'M150 168 Q190 190 212 236 L188 236 Q176 250 150 236 Z', fill: CREAM }),
  ]);
}

function rivalNode(rival) {
  const kids = [
    EL({ cx: 920, cy: 433, rx: 58, ry: 6, fill: INK, stroke: 'none', opacity: 0.18 }),
    R({ x: 876, y: 324, w: 88, h: 72, rx: 4, fill: CREAM }),
  ];
  for (let i = 0; i < 6; i++) {
    kids.push(R({ x: 866 + i * 16, y: 302, w: 16, h: 20, fill: i % 2 ? CREAM : CORAL }));
  }
  kids.push(R({ x: 874, y: 336, w: 92, h: 20, rx: 5, fill: INK }));
  kids.push(T({ x: 920, y: 350, text_anchor: 'middle', font_family: FONT, font_size: 11, font_weight: 900, fill: CREAM, stroke: 'none' },
    `Fizz Co. $${rival.price.toFixed(2)}`));
  kids.push(R({ x: 868, y: 396, w: 104, h: 36, rx: 4, fill: CORAL }));
  return G({ stroke: INK, stroke_width: 2.6, stroke_linejoin: 'round' }, kids);
}

/* ------------------------------------------------------------------ *
 * Customer figures. Local coords: feet at (0,0), about 206 units tall.
 * ------------------------------------------------------------------ */

function faceParts(sw) {
  return [
    C({ cx: -10, cy: -156, r: 3, fill: INK, stroke: 'none' }),
    C({ cx: 10, cy: -156, r: 3, fill: INK, stroke: 'none' }),
    C({ cx: -16, cy: -145, r: 4.5, fill: PEACH, opacity: 0.85, stroke: 'none' }),
    C({ cx: 16, cy: -145, r: 4.5, fill: PEACH, opacity: 0.85, stroke: 'none' }),
    P({ d: 'M-7 -142 Q0 -135 7 -142', fill: 'none', stroke_width: sw * 0.8, stroke_linecap: 'round' }),
  ];
}

function kidFigure(sw) {
  return G({ stroke: INK, stroke_width: sw, stroke_linejoin: 'round' }, [
    R({ x: -16, y: -62, w: 14, h: 62, rx: 6, fill: '#BFE6FF' }),
    R({ x: 2, y: -62, w: 14, h: 62, rx: 6, fill: '#BFE6FF' }),
    EL({ cx: -9, cy: 2, rx: 11, ry: 6, fill: INK, stroke: 'none' }),
    EL({ cx: 9, cy: 2, rx: 11, ry: 6, fill: INK, stroke: 'none' }),
    R({ x: -26, y: -130, w: 52, h: 72, rx: 22, fill: LEMON }),
    R({ x: -38, y: -122, w: 13, h: 56, rx: 6.5, fill: LEMON }),
    R({ x: 25, y: -122, w: 13, h: 56, rx: 6.5, fill: LEMON }),
    C({ cx: -31, cy: -64, r: 7, fill: SKIN }),
    C({ cx: 31, cy: -64, r: 7, fill: SKIN }),
    C({ cx: 0, cy: -160, r: 31, fill: SKIN }),
    P({ d: 'M-31 -162 Q-31 -194 0 -194 Q31 -194 31 -162 Q18 -176 0 -174 Q-18 -176 -31 -162 Z', fill: PEACH }),
    R({ x: 8, y: -172, w: 30, h: 9, rx: 4.5, fill: PEACH }),
    ...faceParts(sw),
  ]);
}

const ADULT_LOOK = {
  jogger: { legs: PEACH, torso: MINT, arms: MINT, skin: '#E9AD82', hair: 'jogger' },
  office: { legs: '#6F9BC6', torso: '#8FB8DE', arms: '#8FB8DE', skin: SKIN, hair: 'office', chest: 'tie', prop: 'briefcase' },
  tourist: { legs: '#E8C9A0', torso: BUTTER, arms: BUTTER, skin: '#E9AD82', hair: 'hat', prop: 'camera' },
  foodie: { legs: INK, torso: PEACH, arms: PEACH, skin: SKIN, hair: 'bun', chest: 'bag', prop: 'tray' },
};

const HAIR = {
  jogger: () => [
    EL({ cx: -27, cy: -150, rx: 8, ry: 14, fill: INK }),
    P({ d: 'M-27 -160 Q-28 -188 0 -186 Q28 -188 27 -160 Q18 -176 0 -174 Q-16 -176 -27 -160 Z', fill: INK, stroke: 'none' }),
    P({ d: 'M-27 -170 Q0 -182 27 -170', fill: 'none', stroke: LEMON, stroke_width: 6, stroke_linecap: 'round' }),
  ],
  office: () => [
    P({ d: 'M-27 -160 Q-29 -190 2 -188 Q29 -188 27 -160 Q20 -176 4 -172 Q-12 -174 -27 -160 Z', fill: INK, stroke: 'none' }),
  ],
  hat: () => [
    P({ d: 'M-42 -180 Q0 -206 42 -180 Q0 -170 -42 -180 Z', fill: LEMON }),
    R({ x: -21, y: -206, w: 42, h: 28, rx: 13, fill: BUTTER }),
    R({ x: -21, y: -184, w: 42, h: 6, fill: PEACH, stroke: 'none' }),
  ],
  bun: () => [
    EL({ cx: 4, cy: -186, rx: 31, ry: 11, fill: '#C48F6A' }),
    C({ cx: 4, cy: -196, r: 4, fill: '#C48F6A', stroke: 'none' }),
  ],
};

const CHEST = {
  tie: () => [
    P({ d: 'M-10 -134 L0 -120 L10 -134 Z', fill: CREAM }),
    P({ d: 'M0 -118 L-5 -108 L0 -88 L5 -108 Z', fill: PEACH }),
  ],
  bag: () => [R({ x: -12, y: -100, w: 24, h: 30, rx: 6, fill: CREAM, stroke_width: 2.4 })],
};

const PROP = {
  briefcase: () => [R({ x: 20, y: -54, w: 36, h: 26, rx: 5, fill: '#C48F6A' })],
  camera: () => [
    R({ x: 22, y: -108, w: 26, h: 20, rx: 4, fill: INK }),
    C({ cx: 35, cy: -98, r: 6.5, fill: SKY, stroke: CREAM, stroke_width: 2 }),
  ],
  tray: () => [R({ x: 22, y: -96, w: 26, h: 34, rx: 3, fill: CREAM, stroke_width: 2.4 })],
};

function adultFigure(o, sw) {
  return G({ stroke: INK, stroke_width: sw, stroke_linejoin: 'round' }, [
    R({ x: -17, y: -64, w: 14, h: 64, rx: 6, fill: o.legs }),
    R({ x: 3, y: -64, w: 14, h: 64, rx: 6, fill: o.legs }),
    EL({ cx: -10, cy: 2, rx: 11, ry: 6, fill: INK, stroke: 'none' }),
    EL({ cx: 10, cy: 2, rx: 11, ry: 6, fill: INK, stroke: 'none' }),
    R({ x: -26, y: -134, w: 52, h: 76, rx: 22, fill: o.torso }),
    ...(o.chest ? CHEST[o.chest]() : []),
    R({ x: -38, y: -126, w: 14, h: 58, rx: 7, fill: o.arms }),
    R({ x: 24, y: -126, w: 14, h: 58, rx: 7, fill: o.arms }),
    C({ cx: -31, cy: -66, r: 7, fill: o.skin }),
    C({ cx: 31, cy: -66, r: 7, fill: o.skin }),
    ...(o.prop ? PROP[o.prop]() : []),
    C({ cx: 0, cy: -160, r: 27, fill: o.skin }),
    ...HAIR[o.hair](),
    ...faceParts(sw),
  ]);
}

function buildFigure(kind, sw) {
  if (kind === 'kid') return kidFigure(sw);
  return adultFigure(ADULT_LOOK[kind] || ADULT_LOOK.office, sw);
}

function cupNode(sw) {
  return G({ transform: 'translate(34 -84)', visibility: 'hidden', stroke: INK, stroke_width: sw, stroke_linejoin: 'round' }, [
    P({ d: 'M-7 0 L7 0 L5 18 L-5 18 Z', fill: CREAM }),
    P({ d: 'M-5.5 5 L5.5 5 L4.2 17 L-4.2 17 Z', fill: LEMON, stroke: 'none' }),
  ]);
}

/* ------------------------------------------------------------------ *
 * Setting -> static scene
 * ------------------------------------------------------------------ */

function normalizeSetting(s) {
  const src = s || {};
  const u = src.upgrades || {};
  const price = Number(src.price);
  return {
    loc: LOCS.includes(src.loc) ? src.loc : 'suburbs',
    sky: SKIES.includes(src.sky) ? src.sky : 'sunny',
    temp: Number(src.temp) || 0,
    upgrades: {
      juicer: u.juicer | 0,
      register: u.register | 0,
      cooler: u.cooler | 0,
      parasol: u.parasol | 0,
      sign: u.sign | 0,
      stand: u.stand | 0,
    },
    helper: !!src.helper,
    price: isFinite(price) ? price : 0,
    flavor: src.flavor && src.flavor.name ? src.flavor : null,
    rival: src.rival && typeof src.rival.price === 'number' ? src.rival : null,
  };
}

function buildStatic(st) {
  const bobs = [];
  const nodes = [...skyNodes(st.sky), ...locBack(st.loc), ...groundNodes(st.loc), ...locFront(st.loc), carNode()];
  if (st.rival) nodes.push(rivalNode(st.rival));
  nodes.push(standNodes(st, bobs));
  if (st.upgrades.parasol >= 1) nodes.push(parasolNode());
  if (st.upgrades.cooler >= 1) nodes.push(cooler(st.upgrades.cooler));
  if (st.upgrades.sign === 1) nodes.push(aFrame(st.price));
  if (st.upgrades.stand >= 1) nodes.push(potNode(322, 410), potNode(636, 410));
  if (st.sky === 'rain' || st.sky === 'storm') nodes.push(rainNodes(st.sky));
  return { nodes, bobs };
}

function ensureRainStyle(sky) {
  if (sky === 'rain' || sky === 'storm') ensureStyle();
}

/* ------------------------------------------------------------------ *
 * Scene factory
 * ------------------------------------------------------------------ */

export function createScene(hostEl) {
  ensureStyle();

  const svg = E('svg', {
    viewBox: `0 0 ${VB_W} ${VB_H}`,
    preserveAspectRatio: 'xMidYMax meet',
    style: 'overflow: hidden',
    width: '100%',
    height: '100%',
    role: 'img',
    'aria-label': 'Lemon Lane street scene',
  }, [buildDefs()]);
  const staticLayer = G({}, []);
  const spriteLayer = G({}, []);
  const bubbleLayer = G({}, []);
  svg.appendChild(staticLayer);
  svg.appendChild(spriteLayer);
  svg.appendChild(bubbleLayer);
  hostEl.appendChild(svg);

  let bobs = [];
  let mode = 'idle'; // 'idle' | 'play'
  let opts = null;
  let gameMin = 0;
  let endSec = 0;
  let sideFlip = 0;
  let pendingSpawn = [];
  let pendingFire = [];
  let sprites = [];
  let queue = [];
  let ambientTimer = 1.5;
  let lastTs = 0;

  /* ---------- sprites ---------- */

  function createSprite(kind, amb) {
    const k = kind === 'kid' ? KID_K : ADULT_K;
    const sw = 3 / k;
    const cup = cupNode(sw);
    const inner = G({}, [buildFigure(kind, sw), cup]);
    const el = G({}, [inner]);
    spriteLayer.appendChild(el);
    const laneY = GROUND_Y + rnd(-4, 6);
    return {
      kind, k, amb, el, inner, cup,
      x: 0,
      prevX: 0,
      laneY,
      y: laneY,
      yT: laneY,
      bubW: 40,
      bubLift: 0,
      bubRect: null,
      dir: 1,
      goal: null,
      arrive: null,
      exitX: OFF_LEFT,
      state: 'walk',
      timer: 0,
      walking: false,
      phase: rnd(0, 6),
      queued: false,
      crossed: false,
      ev: null,
      bub: null,
      bubbleLeft: 0,
      tip: k * 210 + 6,
    };
  }

  function removeSprite(s) {
    s.el.remove();
    if (s.bub) s.bub.g.remove();
    const i = sprites.indexOf(s);
    if (i >= 0) sprites.splice(i, 1);
    const j = queue.indexOf(s);
    if (j >= 0) queue.splice(j, 1);
  }

  function clearAll() {
    for (const s of sprites) {
      s.el.remove();
      if (s.bub) s.bub.g.remove();
    }
    sprites = [];
    queue = [];
  }

  // Queue slot for a waiting customer: columns between the counter and the
  // rival stand, extra waiters wrap into rows stepping back by QUEUE_ROW_DY.
  function queueSlot(s) {
    const i = queue.indexOf(s);
    if (i < 0) return { x: QUEUE_X, y: QUEUE_LANE_Y };
    const cap = Math.floor((QUEUE_LIMIT_X - QUEUE_X) / QUEUE_GAP) + 1;
    const row = Math.floor(i / cap);
    const col = i % cap;
    return { x: QUEUE_X + col * QUEUE_GAP, y: QUEUE_LANE_Y - QUEUE_ROW_DY * row };
  }

  function bubbleRect(s, lift) {
    const top = s.y - s.tip - lift - 38;
    return { x1: s.x - s.bubW / 2, x2: s.x + s.bubW / 2, y1: top, y2: top + BUBBLE_H };
  }

  function rectsOverlap(a, b) {
    return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
  }

  function showBubble(s, text, tone, life) {
    if (!text) return;
    if (!s.bub) {
      const tail = P({ d: 'M-6 -12 L0 0 L6 -12 Z', fill: tone, stroke: INK, stroke_width: 2.5, stroke_linejoin: 'round' });
      const rect = R({ x: 0, y: -38, w: 40, h: 26, rx: 13, fill: tone, stroke: INK, stroke_width: 2.5 });
      const label = T({ x: 0, y: -20, text_anchor: 'middle', font_family: FONT, font_size: 13, font_weight: 800, fill: INK, stroke: 'none' }, '');
      const g = G({ opacity: 0 }, [tail, rect, label]);
      bubbleLayer.appendChild(g);
      s.bub = { g, rect, tail, label };
    }
    const b = s.bub;
    b.label.textContent = text;
    const w = Math.max(40, estWidth(text) + 22);
    b.rect.setAttribute('x', (-w / 2).toFixed(1));
    b.rect.setAttribute('width', w.toFixed(1));
    b.rect.setAttribute('fill', tone);
    b.tail.setAttribute('fill', tone);
    s.bubbleLeft = life;
    // stack against other visible bubbles: lift up by one bubble step per level
    s.bubW = w;
    s.bubLift = 0;
    for (let level = 0; level <= BUBBLE_LEVELS; level++) {
      s.bubLift = level * BUBBLE_STEP;
      const r = bubbleRect(s, s.bubLift);
      const hit = sprites.some((o) => o !== s && o.bub && o.bubbleLeft > 0 && o.bubRect && rectsOverlap(r, o.bubRect));
      if (!hit) break;
    }
    s.bubRect = bubbleRect(s, s.bubLift);
  }

  function updateBubble(s, dt) {
    const b = s.bub;
    if (!b) return;
    s.bubbleLeft -= dt;
    const a = s.bubbleLeft <= 0 ? 0 : Math.min(1, s.bubbleLeft / BUBBLE_FADE);
    b.g.setAttribute('opacity', a.toFixed(2));
    b.g.setAttribute('transform', `translate(${s.x.toFixed(1)} ${(s.y - s.tip - s.bubLift).toFixed(1)})`);
    s.bubRect = bubbleRect(s, s.bubLift);
  }

  function arrive(s) {
    if (s.arrive === 'pause') {
      s.state = 'pause';
      s.timer = PAUSE_SEC;
      s.goal = null;
      s.arrive = null;
      showBubble(s, s.ev && s.ev.thought, TONE_NEUTRAL, BUBBLE_SEC);
    } else if (s.arrive === 'queue') {
      s.state = 'queue';
      s.arrive = null;
    } else {
      s.state = 'gone';
    }
  }

  function serve(s) {
    const j = queue.indexOf(s);
    if (j >= 0) queue.splice(j, 1);
    s.queued = false;
    s.state = 'served';
    s.timer = SERVED_SEC;
    s.goal = null;
    s.arrive = null;
    s.cup.setAttribute('visibility', 'visible');
    s.yT = s.laneY; // walks back out on the walking lane
    const sat = s.ev.sat;
    const tone = sat === 'loved' ? TONE_LOVED : sat === 'meh' ? TONE_MEH : TONE_OK;
    showBubble(s, s.ev.thought, tone, BUBBLE_SEC);
  }

  // Returns true when the sprite should be removed.
  function stepSprite(s, dt, mul) {
    if (s.queued && (s.state === 'walk' || s.state === 'queue')) {
      const slot = queueSlot(s);
      s.goal = slot.x;
      s.yT = slot.y;
    }
    if (s.yT !== s.y) {
      const dy = s.yT - s.y;
      const ms = 120 * mul * dt;
      s.y = Math.abs(dy) <= ms ? s.yT : s.y + Math.sign(dy) * ms;
    }
    s.walking = false;
    if (s.goal !== null) {
      const d = s.goal - s.x;
      const step = WALK_PX * mul * dt;
      if (d !== 0) s.dir = d > 0 ? 1 : -1;
      if (Math.abs(d) <= step) {
        s.x = s.goal;
      } else if (step > 0) {
        s.x += Math.sign(d) * step;
        s.walking = true;
      }
      if (s.state === 'walk' && s.x === s.goal) arrive(s);
    }
    if (s.state === 'pause') {
      s.timer -= dt;
      if (s.timer <= 0) {
        s.state = 'walk';
        s.goal = s.exitX;
        s.arrive = 'gone';
      }
    } else if (s.state === 'served') {
      s.timer -= dt;
      if (s.timer <= 0) {
        s.state = 'walk';
        s.goal = OFF_RIGHT;
        s.arrive = 'gone';
      }
    }
    if (s.state === 'gone') return true;

    if (s.ev && s.ev.outcome === 'pass' && !s.crossed && (s.prevX - CROSS_X) * (s.x - CROSS_X) <= 0) {
      s.crossed = true;
      if (Math.random() < 0.3) showBubble(s, '\u{1F642}', TONE_NEUTRAL, BUBBLE_SEC);
    }
    s.prevX = s.x;

    if (s.walking) s.phase += dt * 12;
    const bob = s.walking ? -Math.abs(Math.sin(s.phase)) * 4 : 0;
    s.inner.setAttribute('transform', `translate(0 ${bob.toFixed(2)})`);
    s.el.setAttribute('transform', `translate(${s.x.toFixed(1)} ${s.y.toFixed(1)}) scale(${(s.dir * s.k).toFixed(3)} ${s.k})`);
    updateBubble(s, dt);
    return false;
  }

  function spawnEvent(item) {
    const ev = item.ev;
    const s = createSprite(KINDS.includes(ev.type) ? ev.type : 'office', false);
    s.ev = ev;
    s.x = s.prevX = item.side === 'L' ? LEFT_X : RIGHT_X;
    s.dir = item.side === 'L' ? 1 : -1;
    switch (ev.outcome) {
      case 'bought':
        s.queued = true;
        queue.push(s);
        s.arrive = 'queue';
        s.goal = queueSlot(s).x;
        s.yT = queueSlot(s).y;
        break;
      case 'rival':
        s.goal = RIVAL_X;
        s.arrive = 'pause';
        s.exitX = OFF_RIGHT;
        break;
      case 'pricey':
      case 'soldout':
      case 'line':
        s.goal = PAUSE_X;
        s.arrive = 'pause';
        s.exitX = OFF_LEFT;
        break;
      default:
        s.goal = item.side === 'L' ? OFF_RIGHT : OFF_LEFT;
        s.arrive = 'gone';
    }
    sprites.push(s);
  }

  function spawnAmbient() {
    const fromLeft = Math.random() < 0.5;
    const s = createSprite(KINDS[Math.floor(Math.random() * KINDS.length)], true);
    s.x = s.prevX = fromLeft ? LEFT_X : RIGHT_X;
    s.dir = fromLeft ? 1 : -1;
    s.goal = fromLeft ? OFF_RIGHT : OFF_LEFT;
    s.arrive = 'gone';
    sprites.push(s);
  }

  /* ---------- timing ---------- */

  function readSpeed(o) {
    const v = Number(o.speed && o.speed());
    return isFinite(v) ? Math.max(0, Math.min(8, v)) : 1;
  }

  function finish() {
    const cur = opts;
    const rest = pendingFire;
    pendingFire = [];
    pendingSpawn = [];
    mode = 'idle';
    opts = null;
    clearAll();
    if (cur) {
      if (cur.onEvent) for (const f of rest) cur.onEvent(f.ev);
      if (cur.onDone) cur.onDone();
    }
  }

  function advancePlay(dt, mul) {
    const myOpts = opts;
    gameMin = Math.min(GAME_END, gameMin + dt * SIM_MIN_PER_SEC * mul);

    while (pendingSpawn.length && pendingSpawn[0].spawnAt <= gameMin) {
      const item = pendingSpawn.shift();
      if (item.ev.outcome === 'pass' && sprites.length >= MAX_SPRITES) continue;
      spawnEvent(item);
    }

    for (const s of queue.slice()) {
      if (s.ev && serveTime(s.ev) <= gameMin) serve(s);
    }

    const due = pendingFire.filter((f) => f.fireAt <= gameMin);
    if (due.length) {
      pendingFire = pendingFire.filter((f) => f.fireAt > gameMin);
      for (const f of due) {
        if (mode !== 'play' || opts !== myOpts) return;
        if (myOpts.onEvent) myOpts.onEvent(f.ev);
      }
    }
    if (mode !== 'play' || opts !== myOpts) return;
    if (myOpts.onTime) myOpts.onTime(gameMin);
  }

  function maybeSpawnAmbient(dt) {
    ambientTimer -= dt;
    if (ambientTimer > 0) return;
    ambientTimer = rnd(4, 9);
    if (sprites.filter((s) => s.amb).length < MAX_AMBIENT) spawnAmbient();
  }

  function animateKeepers(ts) {
    for (let i = 0; i < bobs.length; i++) {
      const y = Math.sin(ts / 650 + i * 2) * 1.6;
      bobs[i].setAttribute('transform', `translate(0 ${y.toFixed(2)})`);
    }
  }

  function tick(ts) {
    raf = requestAnimationFrame(tick);
    const dt = lastTs ? Math.max(0, Math.min((ts - lastTs) / 1000, 0.1)) : 0;
    lastTs = ts;
    animateKeepers(ts);

    let mul = 1;
    if (mode === 'play') {
      const o = opts;
      mul = readSpeed(o);
      advancePlay(dt, mul);
      if (mode !== 'play' || opts !== o) return;
    } else {
      maybeSpawnAmbient(dt);
    }

    for (let i = sprites.length - 1; i >= 0; i--) {
      const s = sprites[i];
      if (stepSprite(s, dt, mul)) removeSprite(s);
    }
    // z-order: people further back (smaller y) drawn first
    for (const s of sprites.slice().sort((a, b) => a.y - b.y)) spriteLayer.appendChild(s.el);

    if (mode === 'play' && gameMin >= GAME_END) {
      endSec += dt;
      if ((sprites.length === 0 && pendingFire.length === 0 && pendingSpawn.length === 0) || endSec >= 2) {
        finish();
      }
    }
  }

  let raf = 0;
  if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick);

  /* ---------- public API ---------- */

  function setSetting(s) {
    const st = normalizeSetting(s);
    ensureRainStyle(st.sky);
    const built = buildStatic(st);
    bobs = built.bobs;
    staticLayer.replaceChildren(...built.nodes);
  }

  function play(evs, o) {
    const options = o || {};
    clearAll();
    mode = 'play';
    opts = options;
    gameMin = 0;
    endSec = 0;
    sideFlip = 0;
    pendingSpawn = [];
    pendingFire = [];

    const list = (Array.isArray(evs) ? evs.slice() : []).sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
    for (const ev of list) {
      const t = Number(ev.t) || 0;
      let side;
      let approach;
      if (ev.outcome === 'bought') {
        side = 'R';
        approach = (RIGHT_X - QUEUE_X) / PX_PER_MIN;
      } else if (ev.outcome === 'rival') {
        side = 'R';
        approach = (RIGHT_X - RIVAL_X) / PX_PER_MIN;
      } else if (ev.outcome === 'pricey' || ev.outcome === 'soldout' || ev.outcome === 'line') {
        side = 'L';
        approach = (PAUSE_X - LEFT_X) / PX_PER_MIN;
      } else {
        side = sideFlip++ % 2 ? 'R' : 'L';
        approach = (side === 'L' ? CROSS_X - LEFT_X : RIGHT_X - CROSS_X) / PX_PER_MIN;
      }
      pendingSpawn.push({ ev, side, spawnAt: Math.max(0, t - approach) });
      pendingFire.push({ ev, fireAt: ev.outcome === 'bought' ? serveTime(ev) : t });
    }
    pendingSpawn.sort((a, b) => a.spawnAt - b.spawnAt);
  }

  function skip() {
    if (mode !== 'play') return;
    const cur = opts;
    mode = 'idle';
    opts = null;
    pendingSpawn = [];
    pendingFire = [];
    clearAll();
    if (cur && cur.onDone) cur.onDone();
  }

  function stop() {
    mode = 'idle';
    opts = null;
    pendingSpawn = [];
    pendingFire = [];
    clearAll();
  }

  return { setSetting, play, skip, stop };
}
