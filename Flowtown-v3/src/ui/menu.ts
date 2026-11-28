// OWNER: worker "hud". Implement. Keep exported signatures EXACTLY.
import './menu.css';
import type { GameMode, ThemeId } from '../types';
import type { SaveInfo } from '../systems/save';
import { BUILDING_COLORS, THEMES, UI_BORDER, UI_SURFACE, UI_SURFACE_SOLID, VERSION_LABEL } from '../config';
import { makeRng, randomSeed } from '../core/rng';

export interface NewGameOptions { theme: ThemeId; seed: number; mode: GameMode; name: string; }
export interface MenuCallbacks {
  onNewGame(opts: NewGameOptions): void;
  onLoad(slot: string): void;
  onDelete(slot: string): void;
  listSaves(): SaveInfo[];
  onSettings(s: { music: boolean; volume: number }): void;
  getSettings(): { music: boolean; volume: number };
}

// ------------------------------------------------------------ constants ----
const CITY_NAMES = [
  'Willow Bay', 'Maple Crossing', 'Brookhaven', 'Larkfield', 'Stonebridge',
  'Fernvale', 'Harbor Lane', 'Clover Hill', 'Pinecrest', 'Riverside',
];
const THEME_IDS: ThemeId[] = ['meadow', 'coast', 'highlands', 'delta'];
const AUTOSAVE_SLOT = 'autosave';

const LOGO_SVG = `<svg viewBox="0 0 56 56" aria-hidden="true">
  <path d="M8 44 C 8 22, 24 30, 28 22 S 44 10, 48 12" fill="none" stroke="#5d6470" stroke-width="9" stroke-linecap="round"/>
  <circle cx="48" cy="12" r="6.5" fill="${BUILDING_COLORS[1]}"/>
</svg>`;
const BACK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const DICE_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="8" cy="8" r="1.7" fill="currentColor"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/><circle cx="16" cy="16" r="1.7" fill="currentColor"/></svg>`;
const TRASH_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2M6.5 7l1 12.2h9l1-12.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

type View = 'main' | 'new' | 'load' | 'settings';

// ----------------------------------------------------------- DOM helpers ----
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function pickName(): string {
  return CITY_NAMES[Math.floor(Math.random() * CITY_NAMES.length)];
}

function themeName(id: string): string {
  const t = THEMES[id as ThemeId];
  return t ? t.name : id;
}

function relTime(savedAt: number): string {
  // Accept either epoch seconds or epoch milliseconds.
  const ms = savedAt < 1e12 ? savedAt * 1000 : savedAt;
  const secs = (Date.now() - ms) / 1000;
  if (secs < 60) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} d ago`;
  return new Date(ms).toLocaleDateString();
}

function menuBtn(label: string, sub: string | null, primary: boolean, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'ftm-btn' + (primary ? ' ftm-btn-primary' : ''));
  b.type = 'button';
  b.append(el('span', 'ftm-btn-label', label));
  if (sub) b.append(el('small', '', sub));
  b.addEventListener('click', onClick);
  return b;
}

function makeChoice(title: string, desc: string, preview: HTMLCanvasElement | null): HTMLButtonElement {
  const b = el('button', 'ftm-choice');
  b.type = 'button';
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-checked', 'false');
  if (preview) b.append(preview);
  b.append(el('span', 'ftm-choice-name', title));
  if (desc) b.append(el('span', 'ftm-choice-desc', desc));
  return b;
}

function markChecked(group: HTMLElement[], active: HTMLElement): void {
  for (const g of group) g.setAttribute('aria-checked', g === active ? 'true' : 'false');
}

// ------------------------------------------------------ theme previews ----
function waterStroke(c: CanvasRenderingContext2D, pal: { water: string; waterEdge: string }, lw: number, build: () => void): void {
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath(); build();
  c.strokeStyle = pal.waterEdge; c.lineWidth = lw + 5; c.stroke();
  c.beginPath(); build();
  c.strokeStyle = pal.water; c.lineWidth = lw; c.stroke();
}

function drawPreview(canvas: HTMLCanvasElement, id: ThemeId): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = 200, h = 120;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const c = canvas.getContext('2d');
  if (!c) return;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const p = THEMES[id];
  c.fillStyle = p.land;
  c.fillRect(0, 0, w, h);

  switch (id) {
    case 'meadow':
      waterStroke(c, p, 24, () => { c.moveTo(-10, 40); c.bezierCurveTo(60, 20, 120, 110, 210, 74); });
      break;
    case 'coast':
      c.beginPath();
      c.moveTo(0, 92);
      c.bezierCurveTo(50, 80, 110, 104, 200, 86);
      c.lineTo(200, h); c.lineTo(0, h); c.closePath();
      c.fillStyle = p.water; c.fill();
      c.beginPath();
      c.moveTo(0, 92);
      c.bezierCurveTo(50, 80, 110, 104, 200, 86);
      c.strokeStyle = p.waterEdge; c.lineWidth = 3; c.stroke();
      break;
    case 'highlands': {
      const hills: [number, number, number, number][] = [[60, 74, 62, 34], [150, 58, 56, 30], [118, 104, 86, 26]];
      for (const [x, y, rx, ry] of hills) {
        c.beginPath();
        c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        c.fillStyle = p.hill; c.fill();
        c.strokeStyle = p.hillEdge; c.lineWidth = 2; c.stroke();
      }
      break;
    }
    case 'delta':
      waterStroke(c, p, 12, () => { c.moveTo(100, 126); c.quadraticCurveTo(96, 84, 100, 62); });
      waterStroke(c, p, 9, () => { c.moveTo(100, 64); c.quadraticCurveTo(78, 50, 44, 22); });
      waterStroke(c, p, 9, () => { c.moveTo(100, 64); c.quadraticCurveTo(124, 46, 158, 26); });
      waterStroke(c, p, 6, () => { c.moveTo(98, 86); c.quadraticCurveTo(70, 80, 30, 98); });
      break;
  }
}

// ----------------------------------------------------- animated background ----
type Pt = [number, number];

// Normalised (0..1) cubic curves. Roads end at the malls.
const ROADS: Pt[][] = [
  [[-0.05, 0.9], [0.28, 0.7], [0.45, 1.0], [0.7, 0.82]],
  [[0.3, -0.05], [0.36, 0.25], [0.62, 0.1], [0.84, 0.3]],
  [[1.05, 0.9], [0.9, 0.78], [0.8, 0.6], [0.7, 0.82]],
];
const RIVER: Pt[] = [[-0.1, 0.5], [0.3, 0.15], [0.55, 0.85], [1.1, 0.4]];
const DESTS: { x: number; y: number; c: number }[] = [
  { x: 0.84, y: 0.3, c: 2 },
  { x: 0.7, y: 0.82, c: 4 },
];

function bezAt(p: Pt[], u: number): [number, number, number, number] {
  const v = 1 - u;
  const [p0, p1, p2, p3] = p;
  const a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
  const x = a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0];
  const y = a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1];
  const dx = 3 * v * v * (p1[0] - p0[0]) + 6 * v * u * (p2[0] - p1[0]) + 3 * u * u * (p3[0] - p2[0]);
  const dy = 3 * v * v * (p1[1] - p0[1]) + 6 * v * u * (p2[1] - p1[1]) + 3 * u * u * (p3[1] - p2[1]);
  return [x, y, dx, dy];
}

function strokeCurve(c: CanvasRenderingContext2D, p: Pt[], ox: number, oy: number, W: number, H: number, color: string, lw: number): void {
  c.beginPath();
  c.moveTo(p[0][0] * W + ox, p[0][1] * H + oy);
  c.bezierCurveTo(
    p[1][0] * W + ox, p[1][1] * H + oy,
    p[2][0] * W + ox, p[2][1] * H + oy,
    p[3][0] * W + ox, p[3][1] * H + oy,
  );
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = color;
  c.lineWidth = lw;
  c.stroke();
}

function rrect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** Starts the background scene on the canvas. Returns a stop function. */
function mountScene(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const pal = THEMES.meadow;
  const rng = makeRng(7319);
  const houses = Array.from({ length: 26 }, () => ({ x: rng(), y: rng(), c: Math.floor(rng() * 6) }))
    .filter((h) => !(h.x < 0.46 && h.y > 0.1 && h.y < 0.92));
  const cars = Array.from({ length: 8 }, (_, i) => ({
    road: i % ROADS.length,
    u: rng(),
    speed: 0.022 + rng() * 0.02,
    color: BUILDING_COLORS[i % BUILDING_COLORS.length],
  }));

  let W = 0, H = 0, dpr = 1, raf = 0, last = 0, time = 0;
  let stopped = false;

  const resize = (): void => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
  };

  const drift = (depth: number): { x: number; y: number } => ({
    x: Math.sin(time * 0.08) * 10 * depth,
    y: Math.cos(time * 0.06) * 5 * depth,
  });

  const draw = (dt: number): void => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = pal.land;
    ctx.fillRect(0, 0, W, H);
    const m = Math.min(W, H);

    // soft light behind the title block
    const glow = ctx.createRadialGradient(W * 0.25, H * 0.5, 0, W * 0.25, H * 0.5, Math.max(W, H) * 0.6);
    glow.addColorStop(0, 'rgba(246,238,220,0.5)');
    glow.addColorStop(1, 'rgba(246,238,220,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // river
    let d = drift(0.3);
    strokeCurve(ctx, RIVER, d.x, d.y, W, H, pal.waterEdge, m * 0.13 + 10);
    strokeCurve(ctx, RIVER, d.x, d.y, W, H, pal.water, m * 0.13);

    // roads
    d = drift(0.6);
    for (const r of ROADS) {
      strokeCurve(ctx, r, d.x, d.y, W, H, 'rgba(93,100,112,0.16)', m * 0.022 + 8);
      strokeCurve(ctx, r, d.x, d.y, W, H, 'rgba(93,100,112,0.5)', m * 0.022);
    }

    // houses
    d = drift(0.9);
    const hs = m * 0.024;
    for (const h of houses) {
      const x = h.x * W + d.x - hs / 2;
      const y = h.y * H + d.y - hs / 2;
      rrect(ctx, x + 2, y + 3, hs, hs, hs * 0.25);
      ctx.fillStyle = 'rgba(40,40,60,0.14)';
      ctx.fill();
      rrect(ctx, x, y, hs, hs, hs * 0.25);
      ctx.fillStyle = BUILDING_COLORS[h.c];
      ctx.globalAlpha = 0.9;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // malls (3x2 rounded rectangles with an inner ring)
    d = drift(0.8);
    const mh = m * 0.075;
    const mw = mh * 1.5;
    for (const mall of DESTS) {
      const x = mall.x * W + d.x - mw / 2;
      const y = mall.y * H + d.y - mh / 2;
      rrect(ctx, x + 3, y + 5, mw, mh, mh * 0.22);
      ctx.fillStyle = 'rgba(40,40,60,0.16)';
      ctx.fill();
      rrect(ctx, x, y, mw, mh, mh * 0.22);
      ctx.fillStyle = BUILDING_COLORS[mall.c];
      ctx.fill();
      const inset = mh * 0.14;
      rrect(ctx, x + inset, y + inset, mw - inset * 2, mh - inset * 2, mh * 0.14);
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // cars gliding along the roads
    d = drift(0.6);
    const len = m * 0.026, wid = m * 0.013;
    for (const car of cars) {
      car.u += car.speed * dt;
      if (car.u > 1) car.u -= 1;
      const [x, y, dx, dy] = bezAt(ROADS[car.road], car.u);
      const px = x * W + d.x;
      const py = y * H + d.y;
      const ang = Math.atan2(dy * H, dx * W);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(ang);
      rrect(ctx, -len / 2 + 1.5, -wid / 2 + 2, len, wid, wid * 0.35);
      ctx.fillStyle = 'rgba(40,40,60,0.15)';
      ctx.fill();
      rrect(ctx, -len / 2, -wid / 2, len, wid, wid * 0.35);
      ctx.fillStyle = car.color;
      ctx.fill();
      rrect(ctx, len * 0.12, -wid * 0.32, len * 0.22, wid * 0.64, wid * 0.2);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fill();
      ctx.restore();
    }
  };

  const frame = (now: number): void => {
    if (stopped) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    time += dt;
    draw(dt);
    raf = requestAnimationFrame(frame);
  };

  resize();
  window.addEventListener('resize', resize);
  raf = requestAnimationFrame(frame);

  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
  };
}

// ----------------------------------------------------------- main export ----
export function showMainMenu(root: HTMLElement, cb: MenuCallbacks): () => void {
  root.innerHTML = '';
  const wrap = el('div', 'ftm-root');
  wrap.style.setProperty('--ftm-surface', UI_SURFACE);
  wrap.style.setProperty('--ftm-solid', UI_SURFACE_SOLID);
  wrap.style.setProperty('--ftm-border', UI_BORDER);
  const canvas = el('canvas', 'ftm-bg');
  const stage = el('div', 'ftm-stage');
  const left = el('div', 'ftm-left');
  const title = el('div', 'ftm-title');
  title.innerHTML = `<div class="ftm-logo-row">${LOGO_SVG}<h1>Flowtown</h1><span class="ftm-ver">${VERSION_LABEL}</span></div>` +
    `<p class="ftm-tagline">Design the perfect flow. Take your time.</p>`;
  const nav = el('nav', 'ftm-nav');
  nav.setAttribute('aria-label', 'Main menu');
  left.append(title, nav);
  const host = el('div', 'ftm-host');
  stage.append(left, host);
  const footer = el('div', 'ftm-footer', `${VERSION_LABEL} · A city of flowing roads`);
  wrap.append(canvas, stage, footer);
  root.appendChild(wrap);

  const stopScene = mountScene(canvas);
  let closed = false;
  let view: View = 'main';
  let startFn: (() => void) | null = null;

  // ---- main list ----
  function renderNav(): void {
    nav.innerHTML = '';
    const saves = cb.listSaves();
    const auto = saves.find((s) => s.slot === AUTOSAVE_SLOT);
    if (auto) {
      nav.append(menuBtn('Continue', `${auto.name} · ${auto.deliveries} deliveries`, true,
        () => cb.onLoad(AUTOSAVE_SLOT)));
    }
    nav.append(menuBtn('New City', null, !auto, () => showView('new')));
    if (saves.length > 0) {
      const n = saves.length;
      nav.append(menuBtn('Load City', `${n} saved ${n === 1 ? 'city' : 'cities'}`, false, () => showView('load')));
    }
    nav.append(menuBtn('Settings', null, false, () => showView('settings')));
    nav.append(menuBtn('Quit', null, false, () => window.close()));
  }

  // ---- panels ----
  function cardShell(heading: string): { card: HTMLElement; body: HTMLElement } {
    const card = el('section', 'ftm-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', heading);
    const head = el('div', 'ftm-card-head');
    const back = el('button', 'ftm-back');
    back.type = 'button';
    back.innerHTML = `${BACK_SVG}<span>Back</span>`;
    back.addEventListener('click', () => showView('main'));
    head.append(el('h2', '', heading), back);
    const body = el('div', 'ftm-card-body');
    card.append(head, body);
    return { card, body };
  }

  function buildNew(): { card: HTMLElement; start: () => void } {
    const { card, body } = cardShell('New City');
    let theme: ThemeId = 'meadow';
    let mode: GameMode = 'normal';

    const nameInput = el('input', 'ftm-input');
    nameInput.type = 'text';
    nameInput.maxLength = 32;
    nameInput.placeholder = 'City name';
    nameInput.value = pickName();
    nameInput.setAttribute('aria-label', 'City name');

    const seedInput = el('input', 'ftm-input');
    seedInput.type = 'number';
    seedInput.step = '1';
    seedInput.value = String(randomSeed());
    seedInput.setAttribute('aria-label', 'Seed');
    const dice = el('button', 'ftm-icon-btn');
    dice.type = 'button';
    dice.innerHTML = DICE_SVG;
    dice.title = 'Random seed';
    dice.setAttribute('aria-label', 'Random seed');
    dice.addEventListener('click', () => { seedInput.value = String(randomSeed()); });
    const seedRow = el('div', 'ftm-row');
    seedRow.append(seedInput, dice);

    // theme picker
    const themeGrid = el('div', 'ftm-grid-2');
    const themeChoices: HTMLButtonElement[] = [];
    for (const id of THEME_IDS) {
      const pv = el('canvas');
      drawPreview(pv, id);
      const b = makeChoice(THEMES[id].name, '', pv);
      b.addEventListener('click', () => { theme = id; markChecked(themeChoices, b); });
      themeChoices.push(b);
      themeGrid.append(b);
    }
    markChecked(themeChoices, themeChoices[THEME_IDS.indexOf(theme)]);

    // mode picker
    const modeGrid = el('div', 'ftm-grid-2');
    const modeChoices: HTMLButtonElement[] = [];
    const modes: { id: GameMode; title: string; desc: string }[] = [
      { id: 'normal', title: 'Classic', desc: 'Earn new pieces as your city grows. No game over — just keep improving.' },
      { id: 'god', title: 'God Mode', desc: 'Unlimited pieces. Place buildings, paint terrain, control growth.' },
    ];
    for (const m of modes) {
      const b = makeChoice(m.title, m.desc, null);
      b.addEventListener('click', () => { mode = m.id; markChecked(modeChoices, b); });
      modeChoices.push(b);
      modeGrid.append(b);
    }
    markChecked(modeChoices, modeChoices[0]);

    const start = (): void => {
      if (closed) return;
      const raw = seedInput.value.trim();
      const parsed = Math.trunc(Number(raw));
      const seed = raw !== '' && Number.isFinite(parsed) ? Math.abs(parsed) : randomSeed();
      const name = nameInput.value.trim() || pickName();
      cb.onNewGame({ theme, seed, mode, name });
    };

    const startBtn = el('button', 'ftm-btn ftm-btn-primary ftm-start', 'Start building');
    startBtn.type = 'button';
    startBtn.addEventListener('click', start);

    body.append(
      el('div', 'ftm-label', 'City name'), nameInput,
      el('div', 'ftm-label', 'Theme'), themeGrid,
      el('div', 'ftm-label', 'Mode'), modeGrid,
      el('div', 'ftm-label', 'Seed'), seedRow,
      startBtn,
    );
    return { card, start };
  }

  function saveRow(s: SaveInfo, refresh: () => void): HTMLElement {
    const row = el('div', 'ftm-save');
    const info = el('div', 'ftm-save-info');
    const top = el('div', 'ftm-save-top');
    top.append(el('span', 'ftm-save-name', s.name));
    const isGod = s.mode === 'god';
    top.append(el('span', 'ftm-badge ' + (isGod ? 'ftm-badge-god' : 'ftm-badge-classic'), isGod ? 'God Mode' : 'Classic'));
    info.append(top, el('div', 'ftm-save-meta',
      `${themeName(s.theme)} · ${s.deliveries} deliveries · ${relTime(s.savedAt)}`));

    const loadBtn = el('button', 'ftm-mini', 'Load');
    loadBtn.type = 'button';
    loadBtn.addEventListener('click', () => cb.onLoad(s.slot));

    const trash = el('button', 'ftm-trash');
    trash.type = 'button';
    trash.innerHTML = TRASH_SVG;
    trash.title = 'Delete save';
    trash.setAttribute('aria-label', `Delete ${s.name}`);
    let armed = false;
    let timer = 0;
    trash.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        trash.classList.add('ftm-confirm');
        trash.textContent = 'Confirm?';
        timer = window.setTimeout(() => {
          armed = false;
          trash.classList.remove('ftm-confirm');
          trash.innerHTML = TRASH_SVG;
        }, 3000);
        return;
      }
      window.clearTimeout(timer);
      cb.onDelete(s.slot);
      refresh();
    });

    row.append(info, loadBtn, trash);
    return row;
  }

  function buildLoad(): HTMLElement {
    const { card, body } = cardShell('Load City');
    const list = el('div', 'ftm-list');
    const render = (): void => {
      list.innerHTML = '';
      const saves = cb.listSaves().slice().sort((a, b) => b.savedAt - a.savedAt);
      if (saves.length === 0) {
        list.append(el('div', 'ftm-empty', 'No saved cities yet.'));
        return;
      }
      for (const s of saves) list.append(saveRow(s, render));
    };
    render();
    body.append(list);
    return card;
  }

  function buildSettings(): HTMLElement {
    const { card, body } = cardShell('Settings');
    const st = { ...cb.getSettings() };
    const emit = (): void => cb.onSettings({ music: st.music, volume: st.volume });

    // music toggle
    const musicRow = el('div', 'ftm-setting');
    const musicLabel = el('div');
    musicLabel.append(el('div', 'ftm-setting-name', 'Music'), el('div', 'ftm-setting-sub', 'Background soundtrack'));
    const sw = el('label', 'ftm-switch');
    const musicBox = el('input');
    musicBox.type = 'checkbox';
    musicBox.checked = st.music;
    musicBox.setAttribute('aria-label', 'Music');
    sw.append(musicBox, el('span', 'ftm-track'));
    musicBox.addEventListener('change', () => { st.music = musicBox.checked; emit(); });
    musicRow.append(musicLabel, sw);

    // volume slider
    const volRow = el('div', 'ftm-setting ftm-setting-col');
    const volHead = el('div', 'ftm-setting-head');
    volHead.append(el('div', 'ftm-setting-name', 'Master volume'));
    const volVal = el('span', 'ftm-val');
    volHead.append(volVal);
    const range = el('input', 'ftm-range');
    range.type = 'range';
    range.min = '0';
    range.max = '1';
    range.step = '0.01';
    range.value = String(st.volume);
    range.setAttribute('aria-label', 'Master volume');
    const paint = (): void => {
      range.style.setProperty('--p', String(st.volume));
      volVal.textContent = `${Math.round(st.volume * 100)}%`;
    };
    range.addEventListener('input', () => {
      const v = parseFloat(range.value);
      st.volume = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : st.volume;
      paint();
      emit();
    });
    paint();
    volRow.append(volHead, range);

    body.append(musicRow, volRow);
    return card;
  }

  function showView(v: View): void {
    if (closed) return;
    view = v;
    nav.classList.toggle('ftm-dim', v !== 'main');
    host.innerHTML = '';
    startFn = null;
    if (v === 'main') {
      renderNav();
      return;
    }
    let card: HTMLElement;
    if (v === 'new') {
      const built = buildNew();
      card = built.card;
      startFn = built.start;
    } else if (v === 'load') {
      card = buildLoad();
    } else {
      card = buildSettings();
    }
    host.appendChild(card);
    const focusTarget = card.querySelector<HTMLElement>('input');
    if (focusTarget) focusTarget.focus({ preventScroll: true });
  }

  // ---- keyboard ----
  const onKey = (e: KeyboardEvent): void => {
    if (closed) return;
    if (e.key === 'Escape' && view !== 'main') {
      e.preventDefault();
      showView('main');
    } else if (e.key === 'Enter' && view === 'new' && startFn && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      startFn();
    }
  };
  window.addEventListener('keydown', onKey);

  renderNav();

  return () => {
    if (closed) return;
    closed = true;
    stopScene();
    window.removeEventListener('keydown', onKey);
    root.innerHTML = '';
  };
}
