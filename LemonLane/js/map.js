// Lemon Lane - town district map (isometric mini-city used as a location picker).
// Geometry and art adapted from research/lemonade/mockups/b-diorama.html, restyled
// for the warm pastel storybook look. Plain browser JS, no dependencies.

const NS = 'http://www.w3.org/2000/svg';
const OX = 450, OY = 170, TW = 30, TH = 15, ZH = 22;

const INK = '#5B4636';
const CREAM = '#FFF8E7';
const GOLD = '#FFE08A';
const GREEN = '#2E8B57';
const RED = '#C8473D';
const CORAL = '#FF6B6B';
const WATER = '#8FD3FF';
const ROAD = '#CFC6B8';

const GRASS = { t: '#9BE3C3', l: '#7FCFAE', r: '#63B796' };
const SAND = { t: '#FFF0C9', l: '#FFE3A8', r: '#E8C47E' };
const LAV = { t: '#D9CCFF', l: '#B9A6F0', r: '#9582D9' };
const DOWN = { t: '#E6EBF7', l: '#BCC6E0', r: '#97A3C6' };
const PLINTH = { t: '#F6E7C4', l: '#E2CC9E', r: '#C9AE7C' };
const HOUSE = { t: '#FFF8EC', l: '#F3E4C8', r: '#D8BF98' };
const DOOR = '#B77B56';
const WIN_HOUSE = '#9AD0F0';
const BLDG = { t: '#F4F6FF', l: '#D5DBEE', r: '#A9B3D4' };
const WIN_L = '#8FB8E0';
const WIN_R = '#7AA6D2';
const ROOF = {
  teal: { l: '#7FD1C7', r: '#5FB3A8' },
  coral: { l: '#F5948B', r: '#DB7068' },
  lilac: { l: '#B9A7F2', r: '#9582D9' },
  butter: { l: '#FFD98A', r: '#E8B65A' },
};
const OURS = { t: '#FFF6C2', l: '#FFE14D', r: '#E0B82A', aw: '#FF8FA3' };
const RIVAL = { t: '#FFD0D0', l: '#FF6B6B', r: '#D9484A', aw: '#D9484A' };

const ORDER = ['suburbs', 'downtown', 'park', 'fest', 'beach'];
const DEFAULT_NAME = { suburbs: 'Maple Suburbs', downtown: 'Downtown', park: 'Park', fest: 'Summer Fest', beach: 'Beach' };

// Per-district anchor (cx, cy), label height (az), stand slots and stand size.
const DIST = {
  suburbs: { cx: 2, cy: 2, az: 3.1, s: 0.7, ours: [3.0, 3.0, 1], rival: [0.5, 3.0, 1], rivalPill: [-0.5, 3, 0.8] },
  downtown: { cx: 9, cy: 2, az: 4.8, s: 0.6, ours: [10.32, 0.45, 1], rival: [10.32, 2.45, 1], rivalPill: [10.67, 3.2, 1] },
  park: { cx: 2, cy: 9, az: 2.6, s: 0.7, ours: [3.0, 8.5, 1], rival: [1.4, 10.2, 1], rivalPill: [1.75, 11.1, 1] },
  fest: { cx: 5.5, cy: 5.5, az: 3.7, s: 0.7, ours: [4.5, 5.8, 0.5], rival: [5.8, 4.6, 0.5], rivalPill: [5.75, 4.5, 0.8] },
  beach: { cx: 9, cy: 9, az: 2.1, s: 0.7, ours: [8.4, 10.1, 0.5], rival: [7.3, 9.0, 0.5], rivalPill: [7.65, 9.9, 0.5] },
};

let uid = 0;

// ---------- helpers ----------
const f = (n) => n.toFixed(1);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const P = (x, y, z = 0) => [OX + (x - y) * TW, OY + (x + y) * TH - z * ZH];
const pts = (a) => a.map((p) => { const q = P(p[0], p[1], p[2]); return f(q[0]) + ',' + f(q[1]); }).join(' ');
const EDGE = `stroke="${INK}" stroke-width="2" stroke-linejoin="round"`;
const EDGE_S = `stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"`;
const poly = (a, fill, edge = EDGE) => `<polygon points="${pts(a)}" fill="${fill}" ${edge}/>`;
const circ = (p, r, fill, extra = '') => { const q = P(p[0], p[1], p[2]); return `<circle cx="${f(q[0])}" cy="${f(q[1])}" r="${r}" fill="${fill}" ${extra}/>`; };
const line = (a, b, stroke, w, extra = '') => {
  const p = P(a[0], a[1], a[2]), q = P(b[0], b[1], b[2]);
  return `<line x1="${f(p[0])}" y1="${f(p[1])}" x2="${f(q[0])}" y2="${f(q[1])}" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" ${extra}/>`;
};
// Raised iso box: right face (+x) dark, left face (+y) mid, top light
const box = (x0, x1, y0, y1, zb, zt, c, edge = EDGE) =>
  poly([[x1, y0, zt], [x1, y1, zt], [x1, y1, zb], [x1, y0, zb]], c.r, edge) +
  poly([[x0, y1, zt], [x1, y1, zt], [x1, y1, zb], [x0, y1, zb]], c.l, edge) +
  poly([[x0, y0, zt], [x1, y0, zt], [x1, y1, zt], [x0, y1, zt]], c.t, edge);
const faceL = (x0, x1, y1, zb, zt) => (u, v) => [x0 + (x1 - x0) * u, y1, zb + (zt - zb) * v];
const faceR = (x1, y0, y1, zb, zt) => (u, v) => [x1, y0 + (y1 - y0) * u, zb + (zt - zb) * v];
const quad = (fn, u1, u2, v1, v2, fill) => poly([fn(u1, v1), fn(u2, v1), fn(u2, v2), fn(u1, v2)], fill, '');
const shadow = (x0, x1, y0, y1, z) => poly([[x0 + 0.02, y0 + 0.02, z], [x1 + 0.22, y0 + 0.02, z], [x1 + 0.22, y1 + 0.22, z], [x0 + 0.02, y1 + 0.22, z]], 'rgba(91,70,54,.16)', '');
const windows = (fn, fill) => {
  let s = '';
  for (const [u1, u2] of [[0.14, 0.4], [0.6, 0.86]]) for (const [v1, v2] of [[0.2, 0.38], [0.48, 0.66], [0.76, 0.92]]) s += quad(fn, u1, u2, v1, v2, fill);
  return s;
};

// ---------- props ----------
function house(x, y, z, roof) {
  const s = 0.8;
  let o = shadow(x, x + s, y, y + s, z);
  o += box(x, x + s, y, y + s, z, z + 0.6, HOUSE);
  o += quad(faceL(x, x + s, y + s, z, z + 0.6), 0.38, 0.62, 0, 0.36, DOOR);
  o += quad(faceR(x + s, y, y + s, z, z + 0.6), 0.3, 0.7, 0.3, 0.6, WIN_HOUSE);
  const B = [x + s + 0.06, y - 0.06, z + 0.6], C = [x + s + 0.06, y + s + 0.06, z + 0.6], D = [x - 0.06, y + s + 0.06, z + 0.6], M = [x + 0.4, y + 0.4, z + 1.15];
  o += poly([B, C, M], roof.r) + poly([D, C, M], roof.l);
  return o;
}

function tree(x, y, z) {
  let o = circ([x + 0.12, y + 0.12, z], 9, 'rgba(91,70,54,.16)');
  o += box(x - 0.05, x + 0.05, y - 0.05, y + 0.05, z, z + 0.45, { t: '#E8B894', l: '#C98E68', r: '#A56B4B' }, EDGE_S);
  o += circ([x, y, z + 0.9], 12, '#7FCFAE', EDGE_S);
  o += circ([x - 0.12, y - 0.12, z + 1.0], 6.5, '#B6EBD0');
  return o;
}

function stand(x, y, z, c, s = 0.7) {
  const m = 0.08;
  let o = shadow(x, x + s, y, y + s, z);
  o += box(x, x + s, y, y + s, z, z + 0.55, { t: c.t, l: c.l, r: c.r });
  o += circ([x + s / 2, y + s, z + 0.27], 5, '#FFF27A', EDGE_S);
  const ax0 = x - m, ax1 = x + s + m, ay0 = y - m, ay1 = y + s + m, az0 = z + 0.55, az1 = z + 0.8;
  o += box(ax0, ax1, ay0, ay1, az0, az1, { t: '#FFFFFF', l: '#FFF8E7', r: '#EADFC8' }, EDGE_S);
  const fl = faceL(ax0, ax1, ay1, az0, az1), fr = faceR(ax1, ay0, ay1, az0, az1);
  for (let i = 0; i < 6; i += 2) o += quad(fl, i / 6, (i + 1) / 6, 0, 1, c.aw) + quad(fr, i / 6, (i + 1) / 6, 0, 1, c.aw);
  return o;
}

function umbrella(x, y, z, col) {
  let o = circ([x + 0.12, y + 0.12, z], 7, 'rgba(91,70,54,.16)');
  o += line([x, y, z], [x, y, z + 0.95], INK, 1.4);
  const c = P(x, y, z + 1.0);
  o += `<circle cx="${f(c[0])}" cy="${f(c[1])}" r="12.5" fill="${col}" ${EDGE_S}/>`;
  o += `<circle cx="${f(c[0] - 4)}" cy="${f(c[1] - 4)}" r="4" fill="#FFFFFF" opacity=".5"/>`;
  return o;
}

function tent(x, y, z, c) {
  const s = 0.7;
  const B = [x + s, y, z], C = [x + s, y + s, z], D = [x, y + s, z], M = [x + s / 2, y + s / 2, z + 0.85];
  let o = shadow(x, x + s, y, y + s, z);
  o += poly([B, C, M], c.r) + poly([D, C, M], c.l);
  o += poly([[x + s / 2, y + s, z], [x + s / 2 + 0.08, y + s, z], [x + s / 2, y + s / 2 + 0.02, z + 0.85]], '#FFFFFF', '');
  return o;
}

function wheel(cx, cy, zc, r) {
  const cols = ['#FFD166', '#7FCFAE', '#FF9AA2', '#B9A7F2'];
  let o = line([cx - 0.35, cy, 0.5], [cx, cy, zc], INK, 1.6) + line([cx + 0.35, cy, 0.5], [cx, cy, zc], INK, 1.6);
  const rim = [];
  for (let i = 0; i <= 48; i++) { const t = (i / 48) * 2 * Math.PI; rim.push(P(cx + r * Math.cos(t), cy, zc + r * Math.sin(t))); }
  o += `<polyline points="${rim.map((q) => f(q[0]) + ',' + f(q[1])).join(' ')}" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`;
  const h = P(cx, cy, zc);
  for (let i = 0; i < 8; i++) {
    const t = (i / 8) * 2 * Math.PI;
    const q = P(cx + r * Math.cos(t), cy, zc + r * Math.sin(t));
    o += `<line x1="${f(h[0])}" y1="${f(h[1])}" x2="${f(q[0])}" y2="${f(q[1])}" stroke="${INK}" stroke-opacity=".5" stroke-width=".9"/>`;
  }
  for (let i = 0; i < 8; i++) {
    const t = (i / 8) * 2 * Math.PI;
    const q = P(cx + r * Math.cos(t), cy, zc + r * Math.sin(t));
    o += `<circle cx="${f(q[0])}" cy="${f(q[1])}" r="3.8" fill="${cols[i % 4]}" stroke="${INK}" stroke-width="1"/>`;
  }
  o += `<circle cx="${f(h[0])}" cy="${f(h[1])}" r="3" fill="#FFFFFF" stroke="${INK}" stroke-width="1"/>`;
  return o;
}

function building(x0, x1, y0, y1, base, h) {
  const zt = base + h;
  return box(x0, x1, y0, y1, base, zt, BLDG) + windows(faceL(x0, x1, y1, base, zt), WIN_L) + windows(faceR(x1, y0, y1, base, zt), WIN_R);
}

// ---------- district scenery (local coords, no stands) ----------
const SCENES = {
  suburbs() {
    let s = box(0, 4, 0, 4, 0, 1, GRASS);
    s += house(0.4, 0.4, 1, ROOF.teal);
    s += house(1.9, 0.4, 1, ROOF.coral);
    s += tree(3.3, 0.9, 1);
    s += house(0.4, 2.1, 1, ROOF.lilac);
    s += tree(1.6, 1.7, 1);
    s += house(1.9, 2.1, 1, ROOF.butter);
    return s;
  },
  park() {
    let s = box(0, 4, 7, 11, 0, 1, GRASS);
    s += poly([[1.0, 8.9, 1], [1.5, 8.4, 1], [2.4, 8.4, 1], [2.8, 8.9, 1], [2.4, 9.8, 1], [1.4, 9.8, 1], [1.0, 9.4, 1]], WATER, EDGE_S);
    s += poly([[1.4, 8.9, 1], [1.8, 8.65, 1], [2.2, 8.9, 1], [1.8, 9.2, 1]], '#D4F1FF', '');
    s += tree(0.5, 7.6, 1) + tree(3.4, 7.6, 1) + tree(3.4, 10.3, 1) + tree(0.5, 9.9, 1);
    return s;
  },
  beach() {
    let s = box(7, 11, 7, 11, 0, 0.5, SAND);
    s += poly([[10.2, 7, 0.5], [11, 7, 0.5], [11, 11, 0.5], [10.2, 11, 0.5]], WATER, '');
    for (const [y0, y1] of [[7.6, 7.75], [8.8, 8.95], [10.1, 10.25]]) {
      s += poly([[10.4, y0, 0.5], [10.9, y0, 0.5], [10.9, y1, 0.5], [10.4, y1, 0.5]], '#E6F8FF', '');
    }
    s += umbrella(7.7, 7.8, 0.5, '#FF8FA3');
    s += umbrella(8.9, 7.9, 0.5, '#7FD1C7');
    s += umbrella(9.5, 9.2, 0.5, '#FFD166');
    return s;
  },
  downtown() {
    let s = box(7, 11, 0, 4, 0, 1, DOWN);
    const bl = [[7.3, 8.5, 0.3, 1.5, 2.6], [8.8, 10.0, 0.3, 1.4, 1.7], [7.3, 8.4, 2.1, 3.5, 1.4], [8.8, 10.3, 2.0, 3.6, 3.2]];
    bl.sort((a, b) => (a[0] + a[2]) - (b[0] + b[2]));
    for (const b of bl) s += building(b[0], b[1], b[2], b[3], 1, b[4]);
    return s;
  },
  fest() {
    let s = box(4.5, 6.5, 4.5, 6.5, 0, 0.5, LAV);
    s += tent(4.6, 4.6, 0.5, { l: '#FF9AA2', r: '#E0737D' });
    s += tent(5.8, 5.8, 0.5, { l: '#7FD1C7', r: '#5FB3A8' });
    s += wheel(5.5, 5.5, 2.2, 1.0);
    return s;
  },
  // beach/park/etc. stands are added separately (ours / rival)
};

// ---------- labels ----------
const weight = (s) => Array.from(s).reduce((m, ch) => m + (ch.codePointAt(0) > 0x2000 ? 1.6 : 1), 0);

function pillSvg(cx, by, lines, fill, textFill = INK, minW = 118) {
  const lh = 15;
  const widest = Math.max(...lines.map((segs) => segs.reduce((n, s) => n + weight(s.t), 0)));
  const w = Math.max(minW, widest * 7 + 22);
  const h = lines.length * lh + 8;
  const top = by - h;
  let o = `<rect x="${f(cx - w / 2)}" y="${f(top)}" width="${f(w)}" height="${f(h)}" rx="${f(h / 2)}" fill="${fill}" stroke="${INK}" stroke-width="1.8"/>`;
  lines.forEach((segs, i) => {
    const y = top + 17 + i * lh;
    const inner = segs.map((s) => (s.c ? `<tspan fill="${s.c}">${esc(s.t)}</tspan>` : esc(s.t))).join('');
    o += `<text x="${f(cx)}" y="${f(y)}" text-anchor="middle" class="${i === 0 ? 'll-pt' : 'll-ps'}" fill="${textFill}">${inner}</text>`;
  });
  return { svg: o, top };
}

function markerSvg(cx, bottom) {
  const w = 128, h = 22;
  const top = bottom - h;
  return `<g class="ll-here"><rect x="${f(cx - w / 2)}" y="${f(top)}" width="${w}" height="${h}" rx="11" fill="#FFD166" stroke="${INK}" stroke-width="1.8"/>` +
    `<text x="${f(cx)}" y="${f(top + 15)}" text-anchor="middle" class="ll-mk" fill="${INK}">${esc('\u{1F4CD} You are here')}</text></g>`;
}

function labelOf(loc) {
  if (loc.unlocked) {
    const rent = loc.rent > 0 ? `Rent $${loc.rent}/day` : 'Free';
    const l2 = [{ t: rent }];
    if (loc.lastProfit != null) {
      const v = Math.round(loc.lastProfit);
      l2.push({ t: ' · ' }, { t: (v < 0 ? '-$' : '+$') + Math.abs(v), c: v < 0 ? RED : GREEN });
    }
    return { lines: [[{ t: loc.name }], l2], fill: CREAM };
  }
  return {
    lines: [[{ t: loc.name }], [{ t: '\u{1F512} ' + (loc.reqText || '') }], [{ t: 'Unlock $' + loc.cost }]],
    fill: loc.canUnlock ? GOLD : CREAM,
  };
}

// ---------- district group ----------
function districtGroup(id, loc, hasRival, k) {
  const D = DIST[id];
  const name = loc.name || DEFAULT_NAME[id];
  let art = SCENES[id]();
  if (loc.current) art += stand(D.ours[0], D.ours[1], D.ours[2], OURS, D.s);
  if (hasRival) art += stand(D.rival[0], D.rival[1], D.rival[2], RIVAL, D.s);
  if (!loc.unlocked) art = `<g filter="url(#ll-desat-${k})">${art}</g>`;

  let rivalPill = '';
  if (hasRival) {
    // Explicit per-district anchor, tuned so it clears the district labels.
    const q = P(...D.rivalPill);
    rivalPill = pillSvg(q[0], q[1] - 2, [[{ t: 'Fizz Co.' }]], CORAL, '#FFFFFF', 78).svg;
  }

  const lab = labelOf({ ...loc, name });
  const a = P(D.cx, D.cy, D.az);
  const pill = pillSvg(a[0], a[1] - 10, lab.lines, lab.fill);
  let top = pill.svg;
  if (loc.current) top += markerSvg(a[0], pill.top - 6);

  const aria = name + (loc.unlocked ? '' : ' (locked)');
  return `<g class="ll-district" data-id="${id}" tabindex="0" role="button" aria-label="${esc(aria)}">${art}${rivalPill}${top}</g>`;
}

// ---------- full content ----------
function buildContent(model, k) {
  const byId = {};
  for (const l of (model && model.locations) || []) byId[l.id] = l;
  const rivalLoc = model ? model.rivalLoc : null;

  let s = `<defs>` +
    `<linearGradient id="ll-sky-${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF8E7"/><stop offset="1" stop-color="#DFF3FF"/></linearGradient>` +
    `<filter id="ll-desat-${k}" x="-10%" y="-10%" width="120%" height="120%">` +
    `<feColorMatrix type="saturate" values="0.25"/>` +
    `<feComponentTransfer><feFuncR type="linear" slope="0.9"/><feFuncG type="linear" slope="0.9"/><feFuncB type="linear" slope="0.9"/></feComponentTransfer>` +
    `</filter></defs>`;
  s += `<rect x="0" y="0" width="900" height="560" fill="url(#ll-sky-${k})"/>`;

  // base plinth and roads
  let w = box(-0.4, 11.4, -0.4, 11.4, -0.9, 0, PLINTH);
  w += poly([[4, 0, 0], [7, 0, 0], [7, 11, 0], [4, 11, 0]], ROAD, '');
  w += poly([[0, 4, 0], [11, 4, 0], [11, 7, 0], [0, 7, 0]], ROAD, '');
  const dash = (a, b) => line([a[0], a[1], 0], [b[0], b[1], 0], '#FFF8E7', 1.6, 'stroke-opacity=".9" stroke-dasharray="4 5"');
  w += dash([5.5, 0.2], [5.5, 4.2]) + dash([5.5, 6.8], [5.5, 10.8]) + dash([0.2, 5.5], [4.2, 5.5]) + dash([6.8, 5.5], [10.8, 5.5]);

  // customers walking the roads
  const dots = [[5.5, 1.3, '#FFD166'], [5.5, 2.7, '#FF9AA2'], [5.5, 8.4, '#7FCFAE'], [5.5, 9.9, '#B9A7F2'], [2.1, 5.5, '#FFD166'], [3.6, 5.5, '#FF9AA2'], [8.2, 5.5, '#7FCFAE'], [9.8, 5.5, '#FFD166'], [6.4, 10.2, '#FF9AA2']];
  for (const d of dots) w += circ([d[0], d[1], 0.05], 3.4, d[2], `stroke="${INK}" stroke-width="1"`);

  for (const id of ORDER) {
    const loc = byId[id] || { id, name: DEFAULT_NAME[id], unlocked: false, canUnlock: false, reqText: '', cost: 0, rent: 0, lastProfit: null, current: false };
    w += districtGroup(id, loc, rivalLoc === id, k);
  }
  s += `<g class="ll-world">${w}</g>`;
  return s;
}

// ---------- styles (injected once) ----------
function injectStyle() {
  if (document.getElementById('ll-map-style')) return;
  const st = document.createElement('style');
  st.id = 'll-map-style';
  st.textContent = `
.ll-map{width:100%;height:100%;min-height:0;display:block}
.ll-map svg{display:block;width:100%;height:100%;overflow:visible}
.ll-map text{font-family:"Nunito","Segoe UI Rounded","Trebuchet MS",sans-serif;pointer-events:none}
.ll-map .ll-pt{font-size:13px;font-weight:800}
.ll-map .ll-ps{font-size:11.5px;font-weight:700}
.ll-map .ll-mk{font-size:11.5px;font-weight:800}
.ll-map .ll-district{cursor:pointer;outline:none;transition:transform .2s ease,filter .2s ease}
.ll-map .ll-district:hover{transform:translateY(-4px);filter:brightness(1.08)}
.ll-map .ll-district:focus-visible{transform:translateY(-4px);filter:drop-shadow(0 0 4px #FFD166)}
.ll-map .ll-here{animation:ll-bob 1.6s ease-in-out infinite}
@keyframes ll-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}
@media (prefers-reduced-motion:reduce){.ll-map .ll-here{animation:none}}
`;
  document.head.appendChild(st);
}

// Zoom the viewBox to the world bounds (labels included) plus a margin.
// Needs a laid-out, attached svg; otherwise the default 900x560 viewBox stays.
function fitView(svg) {
  const world = svg.querySelector('.ll-world');
  if (!world || typeof world.getBBox !== 'function' || !svg.isConnected) return;
  let b;
  try { b = world.getBBox(); } catch (e) { return; }
  if (!b || !(b.width > 0) || !(b.height > 0)) return;
  const pad = 30;
  svg.setAttribute('viewBox', `${f(b.x - pad)} ${f(b.y - pad)} ${f(b.width + pad * 2)} ${f(b.height + pad * 2)}`);
}

// ---------- public API ----------
export function createMap(hostEl, { onSelect } = {}) {
  injectStyle();
  const k = ++uid;
  hostEl.classList.add('ll-map');

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 900 560');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', 'Lemon Lane town map');
  hostEl.appendChild(svg);

  const pick = (e) => {
    const g = e.target && e.target.closest ? e.target.closest('.ll-district') : null;
    return g ? g.getAttribute('data-id') : null;
  };
  svg.addEventListener('click', (e) => {
    const id = pick(e);
    if (id && typeof onSelect === 'function') onSelect(id);
  });
  svg.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const id = pick(e);
    if (!id) return;
    e.preventDefault();
    if (typeof onSelect === 'function') onSelect(id);
  });

  return {
    render(model) {
      svg.innerHTML = buildContent(model, k);
      fitView(svg);
    },
  };
}
