// OWNER: worker "hud". DOM overlay HUD: cards, toolbar, god panel, stats, inspect, modals, toasts.
// Exported signatures are fixed by game.ts. All DOM is created once; update() writes only changed values.
import type { ColorId, GameApi, InventoryKey, ToolId } from '../types';
import { BUILDING_COLORS, COLOR_NAMES, GROWTH_MIN_EFFICIENCY, MALL_DOWNGRADE_SEC, MALL_LEVELS, UI_BORDER, UI_SURFACE, UI_SURFACE_SOLID, VERSION_LABEL, WEEKLY_ROADS } from '../config';
import type { Destination } from '../types';

export interface Hud {
  /** called every frame; throttle DOM writes internally (~10 Hz) */
  update(): void;
  toast(msg: string, kind?: 'info' | 'good' | 'warn'): void;
  destroy(): void;
}
/** root is an absolutely positioned full-screen overlay div above the canvas */

type StatusKey = 'growing' | 'stalled' | 'paused';
interface ToastEntry { el: HTMLElement; timer: number; }
interface AlertRow { el: HTMLButtonElement; dot: HTMLElement; name: HTMLElement; meta: HTMLElement; pill: HTMLElement; vals: string; }
interface ToolDef {
  id: ToolId; label: string; key: string; icon: string; desc: string;
  inv?: InventoryKey; chips?: InventoryKey[];
}
interface GodTool { id: ToolId; label: string; key: string; icon: string; }
interface GodRefs {
  tools: { id: ToolId; btn: HTMLButtonElement }[];
  swatches: HTMLButtonElement[];
  rate: HTMLInputElement;
  rateVal: HTMLElement;
  unl: HTMLButtonElement;
  mallTag: HTMLElement;
  oriBtn: HTMLButtonElement;
  oriH: HTMLElement;
  oriV: HTMLElement;
}

const UPDATE_MS = 100;
const HINT_MS = 12000;
const TOAST_MS = 3500;
const TOAST_MAX = 4;
const ACCENT = BUILDING_COLORS[1];
const ACCENT2 = BUILDING_COLORS[4];
const GREEN = '#3aa76d';
const AMBER = '#e6a23c';
const RED = '#e0584b';
const GAUGE_R = 23;
const GAUGE_C = 2 * Math.PI * GAUGE_R;
const INF = '∞';

const ICONS: Record<string, string> = {
  logo: '<path d="M4 19C4 9 20 15 20 5" stroke-width="3.2"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  play: '<path d="M8 5.5v13l10-6.5z" fill="currentColor" stroke="none"/>',
  freeze: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/>',
  flame: '<path d="M12 3c2 3 5 5 5 9.5a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-.5-5.5 1-8z"/>',
  bars: '<path d="M5 20V11M12 20V5M19 20v-7"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M14 6l-6 6 6 6"/>',
  road: '<path d="M4 18C10 18 14 6 20 6"/>',
  motorway: '<path d="M3 8.5h18M3 15.5h18M8 12h2M14 12h2"/>',
  roundabout: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/>',
  erase: '<path d="M4 20h9M6.5 15.5l8-11 4 3-6 8H7z"/>',
  inspect: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.6-4.6"/>',
  house: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/>',
  dest: '<rect x="5" y="8" width="14" height="12" rx="2"/><path d="M9 8V5h6v3"/>',
  move: '<path d="M3 12h18M12 3v18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  trash: '<path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13"/>',
  paint: '<path d="M12 3c3 4 6 6.5 6 10a6 6 0 0 1-12 0c0-3.5 3-6 6-10z"/>',
  land: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 15c2-2 4-2 6 0"/>',
  water: '<path d="M3 9c3-2 6-2 9 0s6 2 9 0M3 15c3-2 6-2 9 0s6 2 9 0"/>',
  hill: '<path d="M2 19L9 7l4 6 3-4 6 10z"/>',
  bridge: '<path d="M3 17c3.5-7 7.5-7 9 0 1.5-7 5.5-7 9 0"/>',
  tunnel: '<path d="M4 20v-6a8 8 0 0 1 16 0v6"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6M12 17h.01"/>',
  exit: '<path d="M14 4h4v16h-4M10 8l-4 4 4 4M6 12h9"/>',
};

function icon(name: string, size = 18): string {
  return `<svg class="ft-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;
}

const LABEL: Record<InventoryKey, string> = {
  roads: 'Roads', bridges: 'Bridges', tunnels: 'Tunnels', motorways: 'Motorways', roundabouts: 'Roundabouts',
};
const UPGRADE_ICON: Record<InventoryKey, string> = {
  roads: 'road', bridges: 'bridge', tunnels: 'tunnel', motorways: 'motorway', roundabouts: 'roundabout',
};

const TOOLS: ToolDef[] = [
  { id: 'road', label: 'Road', key: '1', icon: 'road', inv: 'roads', chips: ['bridges', 'tunnels'], desc: 'Drag to lay roads. Water needs a bridge, hills need a tunnel.' },
  { id: 'motorway', label: 'Motorway', key: '2', icon: 'motorway', inv: 'motorways', desc: 'Elevated express link between two tiles. Cars move 2.5× faster.' },
  { id: 'roundabout', label: 'Roundabout', key: '3', icon: 'roundabout', inv: 'roundabouts', desc: 'Place on a busy junction. Plain junctions make every car stop and take turns; a roundabout keeps traffic rolling (3 at once).' },
  { id: 'erase', label: 'Erase', key: '4', icon: 'erase', desc: 'Remove roads and roundabouts. Full refund.' },
  { id: 'inspect', label: 'Inspect', key: '5', icon: 'inspect', desc: 'Click a house or mall to see its details.' },
];

/** v3 mall alert: 0 ok, 1 busy (warning), 2 full (critical) */
const AL_STATE = ['OK', 'Busy', 'Full'] as const;
const AL_CLS = ['ft-al-ok', 'ft-al-busy', 'ft-al-full'] as const;
const AL_MAX_ROWS = 6;
function alertState(d: Pick<Destination, 'alert'>): 0 | 1 | 2 {
  return d.alert >= 2 ? 2 : d.alert === 1 ? 1 : 0;
}

const GOD_TOOLS: GodTool[] = [
  { id: 'god-house', label: 'House', key: 'Q', icon: 'house' },
  { id: 'god-dest', label: 'Mall', key: 'W', icon: 'dest' },
  { id: 'god-move', label: 'Move', key: 'E', icon: 'move' },
  { id: 'god-delete', label: 'Delete', key: 'R', icon: 'trash' },
  { id: 'god-recolor', label: 'Recolor', key: 'T', icon: 'paint' },
  { id: 'god-land', label: 'Land', key: 'Z', icon: 'land' },
  { id: 'god-water', label: 'Water', key: 'X', icon: 'water' },
  { id: 'god-hill', label: 'Hill', key: 'C', icon: 'hill' },
];

const STATUS: Record<StatusKey, { label: string; cls: string; tip: string }> = {
  growing: { label: 'Growing', cls: 'ft-st-grow', tip: '' },
  stalled: { label: 'Stalled', cls: 'ft-st-stall', tip: `Efficiency below ${GROWTH_MIN_EFFICIENCY}% — improve traffic flow to resume growth` },
  paused: { label: 'Frozen', cls: 'ft-st-frozen', tip: 'Growth is frozen. Resume it any time from the top-right panel.' },
};

const CONTROLS: [string, string][] = [
  ['Left drag', 'Draw roads with the Road tool'],
  ['Right drag', 'Erase roads and roundabouts (full refund)'],
  ['Middle drag, or Space + drag', 'Pan the map'],
  ['Mouse wheel', 'Zoom at the cursor'],
  ['1 – 5', 'Road, Motorway, Roundabout, Erase, Inspect'],
  ['Space', 'Pause / resume'],
  ['F1 / F2 / F3', 'Speed 1x / 2x / 4x'],
  ['H', 'Heat map'],
  ['G', 'Freeze / resume growth'],
  ['Tab', 'Statistics panel'],
  ['Esc', 'Pause menu'],
  ['God: Q W E R T Z X C', 'House, Mall, Move, Delete, Recolor, Land, Water, Hill'],
  ['God: V', 'Rotate mall (horizontal / vertical)'],
  ['God: [ ]', 'Cycle god colour'],
];

const SLOTS = ['slot1', 'slot2', 'slot3'];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function q<T extends Element>(p: ParentNode, sel: string): T {
  const e = p.querySelector(sel);
  if (!e) throw new Error(`hud: missing element ${sel}`);
  return e as unknown as T;
}

/** small "pop" when a value changes; Web Animations so no CSS keyframes needed */
function bump(el: HTMLElement): void {
  if (typeof el.animate !== 'function') return;
  el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
}

/** smooth line + gradient fill chart on a small canvas */
function drawChart(c: HTMLCanvasElement, data: number[], maxY: number, color: string): void {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth || 280;
  const hh = c.clientHeight || 72;
  const pw = Math.round(w * dpr);
  const ph = Math.round(hh * dpr);
  if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
  const g = c.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hh);
  g.strokeStyle = 'rgba(43,47,56,0.07)';
  g.lineWidth = 1;
  g.beginPath();
  for (let i = 1; i < 3; i++) {
    const y = Math.round((hh * i) / 3) + 0.5;
    g.moveTo(0, y);
    g.lineTo(w, y);
  }
  g.stroke();
  const n = data.length;
  if (n < 2) return;
  const pad = 6;
  const span = hh - pad * 2;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < n; i++) {
    xs.push((i / (n - 1)) * w);
    ys.push(pad + (1 - clamp(data[i] / maxY, 0, 1)) * span);
  }
  const trace = (): void => {
    g.moveTo(xs[0], ys[0]);
    for (let i = 1; i < n; i++) {
      const mx = (xs[i - 1] + xs[i]) / 2;
      const my = (ys[i - 1] + ys[i]) / 2;
      g.quadraticCurveTo(xs[i - 1], ys[i - 1], mx, my);
    }
    g.lineTo(xs[n - 1], ys[n - 1]);
  };
  g.beginPath();
  trace();
  g.lineTo(w, hh);
  g.lineTo(0, hh);
  g.closePath();
  const grad = g.createLinearGradient(0, 0, 0, hh);
  grad.addColorStop(0, color + '55');
  grad.addColorStop(1, color + '00');
  g.fillStyle = grad;
  g.fill();
  g.beginPath();
  trace();
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.stroke();
  g.beginPath();
  g.arc(xs[n - 1], ys[n - 1], 3, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
}

export function createHud(root: HTMLElement, api: GameApi): Hud {
  let destroyed = false;
  let lastSync = 0;
  let menuOpen = false;
  let menuView: 'main' | 'save' | 'ctrl' = 'main';
  let lastDel = -1;
  const cache = new Map<string, string>();
  const timers = new Set<number>();
  const toasts: ToastEntry[] = [];

  // ---- change-tracking helpers: touch the DOM only when a value differs ----
  const changed = (slot: string, v: string): boolean => {
    if (cache.get(slot) === v) return false;
    cache.set(slot, v);
    return true;
  };
  const setText = (slot: string, el: HTMLElement, v: string, pop = false): void => {
    const had = cache.has(slot);
    if (!changed(slot, v)) return;
    el.textContent = v;
    if (pop && had) bump(el);
  };
  const setOn = (slot: string, el: HTMLElement, on: boolean, cls = 'ft-on'): void => {
    if (!changed(slot, on ? '1' : '0')) return;
    el.classList.toggle(cls, on);
  };
  const setHidden = (slot: string, el: HTMLElement, hide: boolean): void => {
    if (changed(slot, hide ? '1' : '0')) el.hidden = hide;
  };
  const later = (fn: () => void, ms: number): void => {
    const id = window.setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
  };
  const countOf = (k: InventoryKey): string => (api.state.settings.unlimited ? INF : String(api.state.inventory[k]));

  /** button with click -> sfx('click') + handler + immediate refresh */
  const mk = (cls: string, html: string, title: string | null, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.innerHTML = html;
    if (title) b.title = title;
    b.addEventListener('click', () => {
      api.sfx('click');
      onClick();
      sync();
    });
    return b;
  };

  function pickTool(id: ToolId): void {
    api.ui.tool = id;
    api.ui.motorwayStart = null;
  }

  // ---- root wrapper ----
  const wrap = h('div', 'ft-root');
  wrap.style.setProperty('--ft-accent', ACCENT);
  wrap.style.setProperty('--ft-accent2', ACCENT2);
  wrap.style.setProperty('--ft-surface', UI_SURFACE);
  wrap.style.setProperty('--ft-solid', UI_SURFACE_SOLID);
  wrap.style.setProperty('--ft-border', UI_BORDER);
  root.appendChild(wrap);

  // ---- top-left: brand, week, status pill ----
  const tl = h('div', 'ft-card ft-tl');
  tl.innerHTML = `
    <div class="ft-brand">${icon('logo', 22)}<span class="ft-wordmark">Flowtown</span><span class="ft-ver">${VERSION_LABEL}</span></div>
    <div class="ft-sep"></div>
    <div class="ft-week">Week <b>1</b></div>
    <div class="ft-area">Area <span data-k="area">0×0</span></div>
    <span class="ft-pill ft-hoverable"><i class="ft-pill-dot"></i><span class="ft-pill-l"></span><span class="ft-tip"></span></span>`;
  const weekEl = q<HTMLElement>(tl, '.ft-week b');
  const areaEl = q<HTMLElement>(tl, '[data-k="area"]');
  const pill = q<HTMLElement>(tl, '.ft-pill');
  const pillLabel = q<HTMLElement>(tl, '.ft-pill-l');
  const pillTip = q<HTMLElement>(tl, '.ft-pill .ft-tip');
  wrap.appendChild(tl);

  // ---- top-centre: deliveries + efficiency gauge ----
  const tc = h('div', 'ft-card ft-tc');
  tc.innerHTML = `
    <div class="ft-kpi">
      <div class="ft-kpi-n">0</div>
      <div class="ft-kpi-l">Deliveries</div>
    </div>
    <div class="ft-sep"></div>
    <div class="ft-gauge-col">
      <div class="ft-gauge">
        <svg viewBox="0 0 56 56" width="56" height="56" aria-hidden="true">
          <circle class="ft-g-track" cx="28" cy="28" r="${GAUGE_R}"/>
          <circle class="ft-g-arc" cx="28" cy="28" r="${GAUGE_R}" transform="rotate(-90 28 28)" stroke-dasharray="0 ${GAUGE_C.toFixed(2)}"/>
          <circle class="ft-g-pulse" cx="28" cy="28" r="${GAUGE_R}" transform="rotate(-90 28 28)"/>
        </svg>
        <span class="ft-g-num">0</span>
      </div>
      <div class="ft-kpi-l">Flow</div>
    </div>`;
  const delEl = q<HTMLElement>(tc, '.ft-kpi-n');
  const gNum = q<HTMLElement>(tc, '.ft-g-num');
  const gauge = q<HTMLElement>(tc, '.ft-gauge');
  const arc = q<SVGElement>(tc, '.ft-g-arc');
  gauge.addEventListener('animationend', () => gauge.classList.remove('ft-flash'));
  /** red flash on the Flow ring when a mall turns critical */
  function flashGauge(): void {
    gauge.classList.remove('ft-flash');
    void gauge.offsetWidth; // restart the CSS animation
    gauge.classList.add('ft-flash');
  }
  wrap.appendChild(tc);

  // ---- top-right: speed, growth, heatmap, stats, menu ----
  const tr = h('div', 'ft-card ft-tr');
  const seg = h('div', 'ft-seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Simulation speed');
  const SPEEDS: { sp: 0 | 1 | 2 | 4; html: string; title: string }[] = [
    { sp: 0, html: icon('pause', 16), title: 'Pause (Space)' },
    { sp: 1, html: '1x', title: 'Normal speed (F1)' },
    { sp: 2, html: '2x', title: 'Double speed (F2)' },
    { sp: 4, html: '4x', title: 'Quadruple speed (F3)' },
  ];
  const speedBtns = SPEEDS.map((s) => {
    const b = mk('ft-seg-b', s.html, s.title, () => api.actions.setSpeed(s.sp));
    seg.appendChild(b);
    return { sp: s.sp, b };
  });
  const growthBtn = mk('ft-btn ft-icon-btn', '', null, () => api.actions.toggleGrowth());
  const heatBtn = mk('ft-btn ft-icon-btn ft-sq', icon('flame', 18), 'Heat map (H)', () => { api.ui.heatmap = !api.ui.heatmap; });
  const statsBtn = mk('ft-btn ft-icon-btn ft-sq', icon('bars', 18), 'Statistics (Tab)', () => { api.ui.showStats = !api.ui.showStats; });
  const menuBtn = mk('ft-btn ft-icon-btn ft-sq', icon('menu', 18), 'Menu (Esc)', () => openMenu());
  tr.append(seg, h('div', 'ft-sep'), growthBtn, heatBtn, statsBtn, h('div', 'ft-sep'), menuBtn);
  wrap.appendChild(tr);

  // ---- bottom-centre: toolbar ----
  const bc = h('div', 'ft-card ft-bc');
  const toolRefs = TOOLS.map((def) => {
    const chipsHtml = def.chips
      ? `<span class="ft-chips">${def.chips.map((k) => `<span class="ft-chip" data-ch="${k}" title="${LABEL[k]}" hidden>${icon(UPGRADE_ICON[k], 10)}<b data-chip="${k}">0</b></span>`).join('')}</span>`
      : '';
    const badgeHtml = def.inv ? '<span class="ft-badge">0</span>' : '';
    const b = mk(
      'ft-btn ft-tool ft-hoverable',
      `${icon(def.icon, 22)}<span class="ft-tool-name">${def.label}</span>${chipsHtml}${badgeHtml}` +
        `<span class="ft-tip"><span class="ft-tip-h"><span>${def.label}</span><kbd class="ft-kbd">${def.key}</kbd></span><span class="ft-tip-d">${def.desc}</span></span>`,
      null,
      () => pickTool(def.id),
    );
    bc.appendChild(b);
    return {
      def,
      btn: b,
      badge: def.inv ? q<HTMLElement>(b, '.ft-badge') : null,
      chips: (def.chips ?? []).map((k) => ({
        key: k,
        wrap: q<HTMLElement>(b, `[data-ch="${k}"]`),
        el: q<HTMLElement>(b, `[data-chip="${k}"]`),
      })),
    };
  });
  wrap.appendChild(bc);

  // ---- god mode panel ----
  let god: GodRefs | null = null;
  if (api.state.mode === 'god') {
    god = buildGod();
    wrap.classList.add('ft-has-god');
  }

  function buildGod(): GodRefs {
    const panel = h('div', 'ft-card ft-god');
    const head = h('div', 'ft-panel-h');
    head.appendChild(h('span', 'ft-panel-t', 'God Mode'));
    panel.appendChild(head);

    const list = h('div', 'ft-glist');
    const tools = GOD_TOOLS.map((t) => {
      const tag = t.id === 'god-dest' ? '<span class="ft-gtag"></span>' : '';
      const btn = mk(
        'ft-btn ft-gtool',
        `${icon(t.icon, 18)}<span>${t.label}</span>${tag}<span class="ft-kbd">${t.key}</span>`,
        t.id === 'god-dest' ? `${t.label} (${t.key}) · rotate with V` : `${t.label} (${t.key})`,
        () => pickTool(t.id),
      );
      list.appendChild(btn);
      return { id: t.id, btn };
    });
    panel.appendChild(list);
    const mallTag = q<HTMLElement>(list, '.ft-gtag');

    panel.appendChild(h('div', 'ft-sub', 'Mall orientation'));
    const oriBtn = mk(
      'ft-btn ft-ori',
      '<span class="ft-ori-o" data-o="h">Horizontal</span><span class="ft-ori-s">/</span><span class="ft-ori-o" data-o="v">Vertical</span>',
      'Rotate mall: Horizontal / Vertical (V)',
      () => { api.ui.godVertical = !api.ui.godVertical; },
    );
    const oriH = q<HTMLElement>(oriBtn, '[data-o="h"]');
    const oriV = q<HTMLElement>(oriBtn, '[data-o="v"]');
    panel.appendChild(oriBtn);

    panel.appendChild(h('div', 'ft-sub', 'Colour'));
    const sw = h('div', 'ft-swatches');
    const swatches = BUILDING_COLORS.map((c, i) => {
      const b = mk('ft-swatch', '', null, () => { api.ui.godColor = i as ColorId; });
      b.title = COLOR_NAMES[i];
      b.style.background = c;
      sw.appendChild(b);
      return b;
    });
    panel.appendChild(sw);

    const sub = h('div', 'ft-sub');
    sub.appendChild(h('span', '', 'Growth speed'));
    const rateVal = h('b', 'ft-sub-v', '1x');
    sub.appendChild(rateVal);
    panel.appendChild(sub);
    const rate = h('input', 'ft-range');
    rate.type = 'range';
    rate.min = '0.25';
    rate.max = '4';
    rate.step = '0.05';
    rate.addEventListener('input', () => api.actions.setGrowthRate(parseFloat(rate.value)));
    panel.appendChild(rate);

    const row = h('div', 'ft-row');
    row.appendChild(h('span', '', 'Unlimited pieces'));
    const unl = mk('ft-switch', '<i></i>', 'Unlimited pieces', () => api.actions.setUnlimited(!api.state.settings.unlimited));
    unl.setAttribute('role', 'switch');
    row.appendChild(unl);
    panel.appendChild(row);

    wrap.appendChild(panel);
    return { tools, swatches, rate, rateVal, unl, mallTag, oriBtn, oriH, oriV };
  }

  // ---- inspect card (bottom-left) ----
  const insp = h('div', 'ft-card ft-inspect');
  const inspHead = h('div', 'ft-panel-h');
  const inspTitle = h('div', 'ft-insp-t');
  inspHead.append(inspTitle, mk('ft-btn ft-x', icon('close', 14), 'Close', () => { api.ui.selected = null; }));
  const inspBody = h('div', 'ft-insp-b');
  insp.append(inspHead, inspBody);
  wrap.appendChild(insp);

  const kvRow = (k: string, v: string): string =>
    `<div class="ft-kv"><span class="ft-k">${k}</span><span class="ft-v">${v}</span></div>`;

  // ---- alerts card (v3 §6): malls with alert >= 1, critical first ----
  const alerts = h('div', 'ft-card ft-alerts');
  alerts.innerHTML = `
    <div class="ft-al-h"><span class="ft-al-t">Alerts</span><b class="ft-al-n">0</b></div>
    <div class="ft-al-list"></div>
    <div class="ft-al-more"></div>`;
  const alertN = q<HTMLElement>(alerts, '.ft-al-n');
  const alertList = q<HTMLElement>(alerts, '.ft-al-list');
  const alertMore = q<HTMLElement>(alerts, '.ft-al-more');
  alerts.hidden = true;
  alertMore.hidden = true;
  wrap.appendChild(alerts);
  const alertRows = new Map<number, AlertRow>();
  let alertKey = '';
  let lastCrit = -1;

  function makeAlertRow(id: number): AlertRow {
    const el = h('button', 'ft-al-row');
    el.type = 'button';
    const dot = h('i', 'ft-dot');
    const txt = h('span', 'ft-al-txt');
    const name = h('span', 'ft-al-name');
    const meta = h('span', 'ft-al-meta');
    const pill = h('span', 'ft-al-pill');
    txt.append(name, meta);
    el.append(dot, txt, pill);
    el.addEventListener('click', () => {
      const d = api.state.destinations.find((x) => x.id === id);
      if (!d) return;
      const cam = api.ui.camera;
      cam.x = d.x + d.w / 2;
      cam.y = d.y + d.h / 2;
      cam.zoom = Math.max(cam.zoom, 34);
      api.ui.selected = { kind: 'dest', id };
      api.sfx('click');
      sync();
    });
    return { el, dot, name, meta, pill, vals: '' };
  }

  // ---- heat map legend (v3 §4), bottom-left above the hint ----
  const heat = h('div', 'ft-card ft-heat');
  heat.innerHTML = `
    <div class="ft-heat-t">Traffic</div>
    <div class="ft-heat-bar"></div>
    <div class="ft-heat-l"><span>Flowing</span><span>Slow</span><span>Jammed</span></div>`;
  wrap.appendChild(heat);

  // ---- contextual chips (v3 §2): water / hills inside the playable bounds ----
  let presKey = '';
  let presAt = 0;
  let presWater = false;
  let presHill = false;
  function scanPresence(): void {
    const st = api.state;
    const b = st.bounds;
    const key = `${b.x0},${b.y0},${b.x1},${b.y1}`;
    const now = performance.now();
    // terrain is fixed during play; god mode can paint it, so it is re-scanned at most once a second there
    if (key === presKey && (!god || now - presAt < 1000)) return;
    presKey = key;
    presAt = now;
    const tw = st.terrain.width;
    const th = st.terrain.height;
    let water = false;
    let hill = false;
    for (let y = Math.max(0, b.y0); y < Math.min(th, b.y1); y++) {
      for (let x = Math.max(0, b.x0); x < Math.min(tw, b.x1); x++) {
        const k = st.terrain.tiles[y * tw + x];
        if (k === 1) water = true;
        else if (k === 2) hill = true;
      }
    }
    presWater = water;
    presHill = hill;
  }

  function inspectModel(): { title: string; color: ColorId; html: string } | null {
    const st = api.state;
    const sel = api.ui.selected;
    if (!sel) return null;
    if (sel.kind === 'house') {
      const hs = st.houses.find((x) => x.id === sel.id);
      if (!hs) return null;
      return { title: 'House', color: hs.color, html: kvRow('Colour', COLOR_NAMES[hs.color]) + kvRow('Cars', String(hs.cars)) };
    }
    const d = st.destinations.find((x) => x.id === sel.id);
    if (!d) return null;
    const n = MALL_LEVELS.length;
    const lvl = clamp(d.level, 1, n);
    const def = MALL_LEVELS[lvl - 1];
    const maxed = lvl >= n;
    const frac = maxed ? 1 : clamp(d.levelProgress / def.next, 0, 1);
    const pips = MALL_LEVELS.map((_, i) => `<i class="ft-pip${i < lvl ? ' ft-on' : ''}"></i>`).join('');
    const progTxt = maxed ? 'Max level' : `${Math.floor(d.levelProgress)} / ${def.next}`;
    const warn = d.overloadTime > 0
      ? `<div class="ft-warn">Overloaded — will shrink in ${Math.max(0, Math.round(MALL_DOWNGRADE_SEC - d.overloadTime))}s</div>`
      : '';
    return {
      title: 'Mall',
      color: d.color,
      html:
        kvRow('Colour', COLOR_NAMES[d.color]) +
        kvRow('Level', `Level ${lvl} of ${n}`) +
        `<div class="ft-pips" title="Level ${lvl} of ${n}">${pips}</div>` +
        `<div class="ft-prog-h"><span>To next level</span><b>${progTxt}</b></div>` +
        `<div class="ft-bar"><div class="ft-bar-f" style="width:${(frac * 100).toFixed(0)}%"></div></div>` +
        kvRow('Pins', `${Math.round(d.pins)} / ${d.capacity}`) +
        kvRow('Status', `<span class="ft-st-al ${AL_CLS[alertState(d)]}">${AL_STATE[alertState(d)]}</span>`) +
        kvRow('Unloading bays', `${def.bays * 2} <span class="ft-muted">(${def.bays} × 2 doors)</span>`) +
        kvRow('Served', String(d.served)) +
        kvRow('Stress', `${Math.round(clamp(d.stress, 0, 1) * 100)}%`) +
        warn,
    };
  }

  // ---- stats panel (slides in from the right) ----
  const stats = h('div', 'ft-card ft-stats');
  stats.innerHTML = `
    <div class="ft-panel-h"><span class="ft-panel-t">City statistics</span></div>
    <div class="ft-kgrid">
      <div class="ft-kcell"><span class="ft-kl">Deliveries</span><b data-k="del">0</b></div>
      <div class="ft-kcell"><span class="ft-kl">Avg trip</span><b data-k="trip">0.0 s</b></div>
      <div class="ft-kcell"><span class="ft-kl">Best efficiency</span><b data-k="best">0%</b></div>
      <div class="ft-kcell"><span class="ft-kl">Houses</span><b data-k="houses">0</b></div>
      <div class="ft-kcell"><span class="ft-kl">Malls</span><b data-k="dests">0</b></div>
    </div>
    <div class="ft-chart-h"><span>Efficiency</span><b data-k="eff-now">—</b></div>
    <canvas class="ft-chart" data-k="eff-c"></canvas>
    <div class="ft-chart-h"><span>Deliveries per minute</span><b data-k="thr-now">—</b></div>
    <canvas class="ft-chart" data-k="thr-c"></canvas>
    <div class="ft-panel-sub"><span>Malls</span><b class="ft-area-s" data-k="area">City area 0×0</b></div>
    <div class="ft-dlist"></div>`;
  stats.querySelector('.ft-panel-h')?.appendChild(
    mk('ft-btn ft-x', icon('close', 14), 'Close', () => { api.ui.showStats = false; }),
  );
  const kDel = q<HTMLElement>(stats, '[data-k="del"]');
  const kTrip = q<HTMLElement>(stats, '[data-k="trip"]');
  const kBest = q<HTMLElement>(stats, '[data-k="best"]');
  const kHouses = q<HTMLElement>(stats, '[data-k="houses"]');
  const kDests = q<HTMLElement>(stats, '[data-k="dests"]');
  const effNow = q<HTMLElement>(stats, '[data-k="eff-now"]');
  const thrNow = q<HTMLElement>(stats, '[data-k="thr-now"]');
  const effC = q<HTMLCanvasElement>(stats, '[data-k="eff-c"]');
  const thrC = q<HTMLCanvasElement>(stats, '[data-k="thr-c"]');
  const dlist = q<HTMLElement>(stats, '.ft-dlist');
  const areaS = q<HTMLElement>(stats, '[data-k="area"]');
  wrap.appendChild(stats);

  // ---- hint line (bottom-left, fades after 12 s) ----
  const hint = h('div', 'ft-hint ft-show', 'Drag with left mouse to build roads · Right-drag to erase · Wheel to zoom · Middle-drag to pan');
  later(() => hint.classList.remove('ft-show'), HINT_MS);
  wrap.appendChild(hint);

  // ---- toasts (bottom-right, above toolbar) ----
  const toastStack = h('div', 'ft-toasts');
  wrap.appendChild(toastStack);

  // ---- milestone upgrade modal ----
  const upOv = h('div', 'ft-overlay ft-up-ov');
  const upCard = h('div', 'ft-card ft-modal');
  upCard.setAttribute('role', 'dialog');
  upCard.setAttribute('aria-modal', 'true');
  upCard.append(h('div', 'ft-m-title', 'Milestone reached'));
  const upSub = h('div', 'ft-m-sub');
  const upOpts = h('div', 'ft-m-opts');
  upCard.append(upSub, upOpts);
  upOv.appendChild(upCard);

  // ---- pause menu ----
  const menuOv = h('div', 'ft-overlay ft-menu-ov');
  const menuCard = h('div', 'ft-card ft-menu');
  menuCard.append(h('div', 'ft-m-title', 'Paused'), h('div', 'ft-m-sub', 'Your city is waiting.'));
  const mainV = h('div', 'ft-mv');
  const saveV = h('div', 'ft-mv');
  saveV.hidden = true;
  const ctrlV = h('div', 'ft-mv');
  ctrlV.hidden = true;
  mainV.append(
    mk('ft-btn ft-menu-b ft-primary', `${icon('play', 16)}<span>Resume</span>`, null, () => closeMenu()),
    mk('ft-btn ft-menu-b', `${icon('save', 16)}<span>Save game</span>`, null, () => setMenuView('save')),
    mk('ft-btn ft-menu-b', `${icon('help', 16)}<span>Controls</span>`, null, () => setMenuView('ctrl')),
    mk('ft-btn ft-menu-b', `${icon('exit', 16)}<span>Save &amp; quit to menu</span>`, null, () => api.actions.quitToMenu()),
  );
  saveV.appendChild(h('div', 'ft-sub-t', 'Choose a save slot'));
  SLOTS.forEach((slot, i) => {
    saveV.appendChild(mk('ft-btn ft-menu-b', `${icon('save', 16)}<span>Slot ${i + 1}</span>`, null, () => {
      api.actions.save(slot);
      closeMenu();
    }));
  });
  saveV.appendChild(mk('ft-btn ft-menu-b ft-ghost', `${icon('back', 16)}<span>Back</span>`, null, () => setMenuView('main')));
  const ctrlList = h('div', 'ft-clist');
  for (const [k, v] of CONTROLS) {
    const r = h('div', 'ft-ctl');
    r.append(h('span', 'ft-ctl-k', k), h('span', 'ft-ctl-v', v));
    ctrlList.appendChild(r);
  }
  ctrlV.append(h('div', 'ft-sub-t', 'Controls'), ctrlList, mk('ft-btn ft-menu-b ft-ghost', `${icon('back', 16)}<span>Back</span>`, null, () => setMenuView('main')));
  menuCard.append(mainV, saveV, ctrlV);
  menuOv.appendChild(menuCard);
  menuOv.addEventListener('click', (e) => { if (e.target === menuOv) closeMenu(); });

  wrap.append(menuOv, upOv);

  function setMenuView(v: 'main' | 'save' | 'ctrl'): void {
    menuView = v;
    mainV.hidden = v !== 'main';
    saveV.hidden = v !== 'save';
    ctrlV.hidden = v !== 'ctrl';
  }
  function openMenu(): void {
    if (menuOpen) return;
    menuOpen = true;
    api.ui.paused = true;
    setMenuView('main');
    menuOv.classList.add('ft-show');
  }
  function closeMenu(): void {
    if (!menuOpen) return;
    menuOpen = false;
    api.ui.paused = false;
    menuOv.classList.remove('ft-show');
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || destroyed) return;
    if (api.state.pendingUpgrade) return; // the milestone choice must be made first
    if (!menuOpen) { openMenu(); return; }
    if (menuView !== 'main') setMenuView('main');
    else closeMenu();
  }
  window.addEventListener('keydown', onKey);

  // ---- toasts ----
  function dismissToast(entry: ToastEntry): void {
    const i = toasts.indexOf(entry);
    if (i < 0) return;
    toasts.splice(i, 1);
    window.clearTimeout(entry.timer);
    entry.el.classList.remove('ft-in');
    entry.el.classList.add('ft-out');
    window.setTimeout(() => entry.el.remove(), 260);
  }
  function toast(msg: string, kind: 'info' | 'good' | 'warn' = 'info'): void {
    if (destroyed) return;
    const el = h('div', `ft-toast ft-k-${kind}`, msg);
    toastStack.appendChild(el);
    const entry: ToastEntry = { el, timer: 0 };
    entry.timer = window.setTimeout(() => dismissToast(entry), TOAST_MS);
    toasts.push(entry);
    requestAnimationFrame(() => {
      if (!destroyed && toasts.indexOf(entry) >= 0) el.classList.add('ft-in');
    });
    while (toasts.length > TOAST_MAX) dismissToast(toasts[0]);
  }

  /** alerts card: rows are keyed by mall id and re-ordered only when membership/alert state changes */
  function syncAlerts(): void {
    const st = api.state;
    const list = st.destinations
      .filter((d) => alertState(d) >= 1)
      .sort((a, b) => (alertState(b) - alertState(a)) || (a.id - b.id));
    const shown = list.slice(0, AL_MAX_ROWS);
    let crit = 0;
    for (const d of list) if (alertState(d) === 2) crit++;
    const hasAny = list.length > 0;

    setHidden('al-vis', alerts, !hasAny);
    setText('al-n', alertN, String(list.length));
    setOn('al-c', alertN, crit > 0, 'ft-crit');

    // membership + order key (alert states only, not pins, so the DOM is not rebuilt every tick)
    const key = shown.map((d) => `${d.id}:${alertState(d)}`).join(',') + `/${list.length}`;
    if (key !== alertKey) {
      alertKey = key;
      const keep = new Set<number>();
      for (const d of shown) {
        let r = alertRows.get(d.id);
        if (!r) { r = makeAlertRow(d.id); alertRows.set(d.id, r); }
        keep.add(d.id);
        alertList.appendChild(r.el); // appending in order also fixes the sequence
      }
      for (const [id, r] of alertRows) {
        if (!keep.has(id)) { r.el.remove(); alertRows.delete(id); }
      }
    }

    // per-row values: write only the fields that changed
    for (const d of shown) {
      const r = alertRows.get(d.id);
      if (!r) continue;
      const al = alertState(d);
      const lvl = clamp(d.level, 1, MALL_LEVELS.length);
      const pins = Math.round(d.pins);
      const vals = `${d.color}|${lvl}|${pins}|${d.capacity}|${al}`;
      if (vals === r.vals) continue;
      r.vals = vals;
      r.dot.style.background = BUILDING_COLORS[d.color];
      r.name.textContent = `${COLOR_NAMES[d.color]} mall · L${lvl}`;
      r.meta.textContent = `${pins} / ${d.capacity} pins`;
      r.pill.className = `ft-al-pill ${AL_CLS[al]}`;
      r.pill.textContent = al === 2 ? 'Full!' : 'Busy';
      r.el.setAttribute('aria-label', `${COLOR_NAMES[d.color]} mall level ${lvl}, ${AL_STATE[al]}`);
    }

    const more = list.length - shown.length;
    setText('al-more', alertMore, more > 0 ? `+${more} more` : '');
    setHidden('al-mv', alertMore, more <= 0);

    if (lastCrit >= 0 && crit > lastCrit) flashGauge();
    lastCrit = crit;
  }

  // ---- sync: push state into the DOM (only where values changed) ----
  function syncStats(): void {
    const st = api.state;
    setText('s-del', kDel, String(st.stats.deliveries));
    setText('s-trip', kTrip, `${st.stats.avgTrip.toFixed(1)} s`);
    setText('s-best', kBest, `${Math.round(st.stats.bestEfficiency) || 0}%`);
    setText('s-houses', kHouses, String(st.houses.length));
    setText('s-dests', kDests, String(st.destinations.length));
    setText('s-area', areaS, `City area ${st.bounds.x1 - st.bounds.x0}×${st.bounds.y1 - st.bounds.y0}`);

    const eh = st.stats.history;
    const th = st.stats.throughputHistory;
    const ek = `${eh.length}|${eh.length ? eh[eh.length - 1] : ''}`;
    if (changed('s-eff', ek)) {
      drawChart(effC, eh, 100, ACCENT);
      effNow.textContent = eh.length ? String(Math.round(eh[eh.length - 1])) : '—';
    }
    let maxT = 1;
    for (const v of th) if (v > maxT) maxT = v;
    const tk = `${th.length}|${th.length ? th[th.length - 1] : ''}`;
    if (changed('s-thr', tk)) {
      drawChart(thrC, th, maxT * 1.2, ACCENT2);
      thrNow.textContent = th.length ? th[th.length - 1].toFixed(1) : '—';
    }

    const rowsKey = JSON.stringify(st.destinations.map((d) => [d.id, d.color, Math.round(d.pins), d.capacity, d.served, Math.round(d.stress * 20), d.level, Math.round(d.levelProgress)]));
    if (changed('s-dlist', rowsKey)) {
      if (st.destinations.length === 0) {
        dlist.innerHTML = '<div class="ft-empty">No malls yet</div>';
      } else {
        dlist.innerHTML = st.destinations
          .map((d) => {
            const col = BUILDING_COLORS[d.color];
            const cap = Math.max(1, d.capacity);
            const fill = clamp(d.pins / cap, 0, 1) * 100;
            const hot = d.stress > 0.5 ? ' ft-hot' : '';
            const lvl = clamp(d.level, 1, MALL_LEVELS.length);
            const maxed = lvl >= MALL_LEVELS.length;
            const prog = maxed ? 100 : clamp(d.levelProgress / MALL_LEVELS[lvl - 1].next, 0, 1) * 100;
            const progTip = maxed ? 'Max level' : `Progress to level ${lvl + 1}`;
            return `<div class="ft-drow">` +
              `<i class="ft-dot" style="background:${col}"></i>` +
              `<span class="ft-dlvl" title="Level ${lvl}">L${lvl}</span>` +
              `<div class="ft-dmid"><div class="ft-dbar"><div class="ft-dfill${hot}" style="width:${fill.toFixed(0)}%"></div></div>` +
              `<div class="ft-dmeta"><span>${COLOR_NAMES[d.color]}</span><span>${Math.round(d.pins)} / ${d.capacity} pins</span></div>` +
              `<div class="ft-dprog" title="${progTip}"><div class="ft-dprog-f" style="width:${prog.toFixed(0)}%"></div></div></div>` +
              `<span class="ft-dserved">${d.served} served</span></div>`;
          })
          .join('');
      }
    }
  }

  function sync(): void {
    if (destroyed) return;
    const st = api.state;
    const ui = api.ui;
    const unl = st.settings.unlimited;

    // top-left
    setText('week', weekEl, String(st.growth.week));
    setText('area', areaEl, `${st.bounds.x1 - st.bounds.x0}×${st.bounds.y1 - st.bounds.y0}`);
    const sk: StatusKey = st.growth.status;
    if (changed('status', sk)) {
      const s = STATUS[sk] ?? STATUS.growing;
      pill.className = `ft-pill ft-hoverable ${s.cls}`;
      pillLabel.textContent = s.label;
      pillTip.textContent = s.tip;
    }

    // top-centre
    const del = st.stats.deliveries;
    if (del !== lastDel) {
      const had = lastDel >= 0;
      lastDel = del;
      setText('del', delEl, del.toLocaleString(), had);
    }
    const eff = clamp(Math.round(st.stats.efficiency) || 0, 0, 100);
    // v3: flash the Flow ring red whenever the number of critical malls rises (syncAlerts tracks it)
    if (changed('eff', String(eff))) {
      gNum.textContent = String(eff);
      arc.style.stroke = eff >= 75 ? GREEN : eff >= 50 ? AMBER : RED;
      arc.setAttribute('stroke-dasharray', `${((eff / 100) * GAUGE_C).toFixed(2)} ${GAUGE_C.toFixed(2)}`);
    }

    // top-right
    for (const s of speedBtns) setOn('sp' + s.sp, s.b, st.time.speed === s.sp);
    const gOn = st.settings.growthEnabled;
    if (changed('grow', gOn ? '1' : '0')) {
      growthBtn.innerHTML = gOn
        ? `${icon('freeze', 18)}<span class="ft-btn-l">Freeze</span>`
        : `${icon('play', 18)}<span class="ft-btn-l">Resume</span>`;
      growthBtn.title = gOn ? 'Freeze city growth (G)' : 'Resume city growth (G)';
      growthBtn.classList.toggle('ft-on', !gOn);
    }
    setOn('heat', heatBtn, ui.heatmap);
    setOn('stb', statsBtn, ui.showStats);
    setOn('stp', stats, ui.showStats, 'ft-show');
    setOn('heatcard', heat, ui.heatmap, 'ft-show');

    // toolbar
    scanPresence();
    for (const t of toolRefs) {
      setOn('tl-' + t.def.id, t.btn, ui.tool === t.def.id);
      const inv = t.def.inv;
      if (inv && t.badge) {
        setText('bd-' + t.def.id, t.badge, countOf(inv), true);
        setOn('bz-' + t.def.id, t.badge, !unl && st.inventory[inv] <= 0, 'ft-zero');
      }
      for (const c of t.chips) {
        // a chip shows only when the piece is owned or the bounds contain the terrain it is for
        const relevant = c.key === 'bridges' ? presWater : presHill;
        setHidden('chv-' + c.key, c.wrap, !(st.inventory[c.key] > 0 || relevant));
        setText('ch-' + c.key, c.el, countOf(c.key), true);
      }
    }

    // god panel
    if (god) {
      for (const t of god.tools) setOn('gt-' + t.id, t.btn, ui.tool === t.id, 'ft-on');
      setText('gtag', god.mallTag, ui.godVertical ? 'Vertical' : 'Horizontal');
      setOn('ori-h', god.oriH, !ui.godVertical);
      setOn('ori-v', god.oriV, ui.godVertical);
      god.swatches.forEach((b, i) => setOn('sw' + i, b, ui.godColor === i));
      const rate = st.settings.growthRate;
      const rk = rate.toFixed(2);
      if (changed('grate-lbl', rk)) god.rateVal.textContent = `${+rk}x`;
      if (document.activeElement !== god.rate && changed('grate', rk)) god.rate.value = String(rate);
      setOn('unl', god.unl, unl);
    }

    // inspect card
    const model = inspectModel();
    const ik = model ? JSON.stringify(model) : '';
    if (changed('insp', ik)) {
      if (model) {
        inspTitle.innerHTML = `<i class="ft-dot" style="background:${BUILDING_COLORS[model.color]}"></i><span>${model.title}</span>`;
        inspBody.innerHTML = model.html;
        insp.classList.add('ft-show');
      } else {
        insp.classList.remove('ft-show');
      }
      // the heat legend sits above the inspect card when that card is open (not in god mode, where it is elsewhere)
      heat.style.bottom = `${!god && model ? 96 + insp.offsetHeight + 10 : 74}px`;
    }

    // stats panel (only while visible)
    if (ui.showStats) syncStats();

    // alerts card + flow flash
    syncAlerts();

    // milestone modal
    const pu = st.pendingUpgrade;
    const uk = pu ? JSON.stringify([pu.options, st.stats.deliveries]) : '';
    if (changed('up', uk)) {
      if (pu) {
        upSub.textContent = `Your city delivered ${st.stats.deliveries.toLocaleString()} trips. Choose an upgrade (+${WEEKLY_ROADS} roads included).`;
        upOpts.innerHTML = '';
        pu.options.forEach((o, i) => {
          const b = mk('ft-btn ft-opt', icon(UPGRADE_ICON[o.key], 30), null, () => api.actions.chooseUpgrade(i));
          b.append(h('span', 'ft-opt-l', o.label), h('span', 'ft-opt-a', `+${o.amount}`));
          upOpts.appendChild(b);
        });
        upOv.classList.add('ft-show');
      } else {
        upOv.classList.remove('ft-show');
      }
    }
  }

  sync();

  return {
    update(): void {
      if (destroyed) return;
      const now = performance.now();
      if (now - lastSync < UPDATE_MS) return;
      lastSync = now;
      sync();
    },
    toast,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      window.removeEventListener('keydown', onKey);
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
      for (const t of toasts) window.clearTimeout(t.timer);
      toasts.length = 0;
      if (menuOpen) {
        menuOpen = false;
        api.ui.paused = false;
      }
      wrap.remove();
    },
  };
}
