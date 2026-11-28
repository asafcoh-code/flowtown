// Tidepool v1 — a calm, endless sorting game.
// Tap (or drag) a pebble from one pool onto another. Same colours stack together.
// A pool holding one colour, filled to the brim, "settles" and a friend moves in.
(() => {
'use strict';

// ---------- constants ----------
const SAVE_KEY = 'tidepool.v1.save';
const CAP = 4;
const MAX_EXTRA = 3;          // how many extra pools the tide can bring per level
const COLORS = [
  { a: '#ffe1d8', b: '#ff8f78' }, // coral
  { a: '#fff4d0', b: '#e9bd52' }, // sand
  { a: '#dcfff4', b: '#55cfae' }, // seafoam
  { a: '#efe6ff', b: '#a88ef0' }, // lilac
  { a: '#e0f1ff', b: '#6db6f5' }, // sky
  { a: '#ffe3f0', b: '#ee88b9' }, // rose
  { a: '#f2ffd9', b: '#a9d65c' }, // kelp
];
const FRIENDS = ['🦀', '🐚', '🐢', '🪼', '🐠', '🐙', '🦐'];
const FRIEND_NAMES = ['Crab', 'Shell', 'Turtle', 'Jelly', 'Fish', 'Octopus', 'Shrimp'];

// ---------- dom ----------
const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const $ = id => document.getElementById(id);
const levelEl = $('level'), toastEl = $('toast'), albumEl = $('album'), gridEl = $('grid'), helloEl = $('hello');

// ---------- state ----------
let W = 0, H = 0, DPR = 1;
let S = null;                 // persistent state
let selected = -1;
let drag = null;              // {x, y, sx, sy, moved}
let flights = [];             // pebbles in the air
let settledAt = {};           // pool index -> time it settled (for glow)
let shakes = {};              // pool index -> time of a soft "no"
let hint = null;              // {from, to, t}
let ripples = [];
let born = {};                // pool index -> time it appeared (tide)
let levelDoneAt = 0;
let fade = 1;                 // board alpha for level transitions
let started = false;
const motes = Array.from({ length: 34 }, () => ({
  x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 1.8, s: 0.004 + Math.random() * 0.01, p: Math.random() * 6.28,
}));

// ---------- rng ----------
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- levels ----------
function colorsFor(level) {
  if (level <= 2) return 3;
  if (level <= 5) return 4;
  if (level <= 10) return 5;
  if (level <= 18) return 6;
  return 7;
}

function makeBoard(level) {
  const k = colorsFor(level);
  const r = rng(level * 9973 + 17);
  // pick which colours this board uses, so friends rotate
  const order = [...COLORS.keys()].sort(() => r() - 0.5).slice(0, k);
  for (let attempt = 0; attempt < 200; attempt++) {
    const bag = [];
    order.forEach(c => { for (let i = 0; i < CAP; i++) bag.push(c); });
    for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
    const pools = [];
    for (let p = 0; p < k; p++) pools.push(bag.slice(p * CAP, p * CAP + CAP));
    // avoid boards that start too sorted
    const tooEasy = pools.some(p => p.every(c => c === p[0])) ||
      pools.filter(p => p[CAP - 1] === p[CAP - 2]).length > Math.ceil(k / 2);
    if (tooEasy && attempt < 199) continue;
    pools.push([], []);
    return pools;
  }
}

function newLevel(level) {
  S.level = level;
  S.pools = makeBoard(level);
  S.history = [];
  S.extra = 0;
  selected = -1; flights = []; settledAt = {}; shakes = {}; hint = null; born = {};
  levelDoneAt = 0;
  // pools already complete at start (shouldn't happen) count as settled
  S.pools.forEach((p, i) => { if (isComplete(p)) settledAt[i] = -1e9; });
  save();
  updateLabel();
}

// ---------- rules ----------
const top = p => p[p.length - 1];
const isComplete = p => p.length === CAP && p.every(c => c === p[0]);
function runLength(p) {
  let n = 0; const c = top(p);
  for (let i = p.length - 1; i >= 0 && p[i] === c; i--) n++;
  return n;
}
function canMove(a, b) {
  if (a === b) return false;
  const A = S.pools[a], B = S.pools[b];
  if (!A.length || B.length >= CAP || isComplete(A)) return false;
  return !B.length || top(B) === top(A);
}
function isUseful(a, b) {
  const A = S.pools[a], B = S.pools[b];
  if (!canMove(a, b)) return false;
  if (!B.length && runLength(A) === A.length) return false; // just moving a sorted pile into an empty pool
  return true;
}
function usefulMoves() {
  const out = [];
  for (let a = 0; a < S.pools.length; a++)
    for (let b = 0; b < S.pools.length; b++) if (isUseful(a, b)) out.push([a, b]);
  return out;
}
function levelSolved() { return S.pools.every(p => !p.length || isComplete(p)); }

// ---------- persistence ----------
function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {} }
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (s && Array.isArray(s.pools)) return s;
  } catch (e) {}
  return null;
}

// ---------- audio (Web Audio, synthesized) ----------
let ac = null, master = null;
const SCALE = [0, 2, 4, 7, 9];
const note = i => 261.63 * Math.pow(2, (SCALE[((i % 5) + 5) % 5] + 12 * Math.floor(i / 5)) / 12);
function resumeAc() { try { const p = ac.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) {} }
function audioInit() {
  if (ac) { if (ac.state !== 'running' && !document.hidden) resumeAc(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  // iOS: play through the "playback" session so the ring/silent switch doesn't mute the game
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
  ac = new AC();
  master = ac.createGain();
  master.gain.value = S.muted ? 0 : 0.55;
  master.connect(ac.destination);
  // soft ocean: looping filtered noise with a slow swell
  const len = ac.sampleRate * 4, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
  const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
  const g = ac.createGain(); g.gain.value = 0.16;
  const lfo = ac.createOscillator(); lfo.frequency.value = 0.09;
  const lfoG = ac.createGain(); lfoG.gain.value = 0.11;
  lfo.connect(lfoG).connect(g.gain);
  src.connect(lp).connect(g).connect(master);
  src.start(); lfo.start();
}

// iOS WebKit (Safari and Chrome on iPhone) only unlocks audio inside touchend/click,
// not pointerdown. Unlock on every such gesture, since iOS can suspend it again later.
let silentEl = null;
function silentWavUrl() {
  const n = 800, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  str(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
function unlockAudio() {
  if (S.muted) return;
  audioInit();
  if (!ac) return;
  // a one-sample silent buffer started inside the gesture is what actually unlocks WebKit
  try { const b = ac.createBuffer(1, 1, 22050), s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination); s.start(0); } catch (e) {}
  // A looping silent <audio> moves the page to the "playback" category so the silent switch
  // doesn't mute Web Audio. Always used: Chrome on iOS (WKWebView) exposes navigator.audioSession
  // but ignores it, so it can't be the only fix.
  if (!silentEl) { silentEl = new Audio(silentWavUrl()); silentEl.loop = true; silentEl.setAttribute('playsinline', ''); }
  if (silentEl.paused) { const p = silentEl.play(); if (p && p.catch) p.catch(() => {}); }
}
['touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlockAudio, { capture: true, passive: true }));
function bell(freq, when = 0, vol = 0.12, dur = 1.1) {
  if (!ac || S.muted) return;
  const t = ac.currentTime + when;
  [[1, vol], [2.01, vol * 0.25], [3.02, vol * 0.08]].forEach(([m, v]) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.value = freq * m;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur / m);
    o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.1);
  });
}
const sPick = c => bell(note(c + 7), 0, 0.07, 0.5);
const sDrop = (c, h, k) => bell(note(c + 3 + h), k * 0.06, 0.1, 0.9);
const sNo = () => bell(note(-2), 0, 0.05, 0.35);
const sSettle = c => [0, 2, 4].forEach((s, i) => bell(note(c + s + 5), 0.15 + i * 0.09, 0.08, 1.6));
const sLevel = () => [0, 1, 2, 3, 4, 5, 7].forEach((s, i) => bell(note(s + 5), i * 0.11, 0.06, 1.8));
const sTide = () => [4, 2, 0].forEach((s, i) => bell(note(s), i * 0.14, 0.06, 1.4));
function buzz(ms) { try { if (navigator.vibrate && !S.muted) navigator.vibrate(ms); } catch (e) {} }

// ---------- layout ----------
function layout() {
  const n = S.pools.length;
  const topPad = 80 + safeTop(), botPad = 104 + safeBottom();
  const areaW = Math.min(W, 560) - 28, areaH = H - topPad - botPad;
  const cols = n <= 4 ? n : n <= 10 ? Math.ceil(n / 2) : Math.ceil(n / 3);
  const rows = Math.ceil(n / cols);
  const cellW = areaW / cols, cellH = areaH / rows;
  const r = Math.max(10, Math.min(26, cellW * 0.27, (cellH - 60) / (CAP * 2.25 + 0.8)));
  const pw = r * 2 + r * 0.7, ph = CAP * r * 2.2 + r * 0.9;
  const out = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, n - row * cols);
    const col = i - row * cols;
    const x0 = (W - inRow * cellW) / 2;
    const cx = x0 + cellW * (col + 0.5);
    const cy = topPad + cellH * (row + 0.5) + r * 0.8;
    out.push({ cx, cy, x: cx - pw / 2, y: cy - ph / 2, w: pw, h: ph, r });
  }
  return out;
}
let SAT = 0, SAB = 0;
const safeTop = () => SAT, safeBottom = () => SAB;
function slotPos(L, i) { return { x: L.cx, y: L.y + L.h - L.r * 0.45 - L.r - i * L.r * 2.2 }; }
function liftPos(L) { return { x: L.cx, y: L.y - L.r * 1.5 }; }
function poolAt(x, y) {
  const Ls = layout();
  let best = -1, bd = Infinity;
  Ls.forEach((L, i) => {
    const dx = Math.max(0, Math.abs(x - L.cx) - L.w / 2), dy = Math.max(0, Math.abs(y - L.cy) - L.h / 2 - L.r * 2);
    const d = Math.hypot(dx, dy);
    if (d < bd) { bd = d; best = i; }
  });
  return bd < 26 ? best : -1;
}

// ---------- actions ----------
function tryMove(a, b, fromXY) {
  if (!canMove(a, b)) {
    shakes[b] = performance.now(); sNo(); buzz(8);
    return false;
  }
  const A = S.pools[a], B = S.pools[b];
  const n = Math.min(runLength(A), CAP - B.length);
  const now = performance.now();
  const Ls = layout();
  for (let k = 0; k < n; k++) {
    const c = A.pop();
    const destIdx = B.length;
    B.push(c);
    const from = k === 0 ? (fromXY || liftPos(Ls[a])) : slotPos(Ls[a], A.length);
    flights.push({ c, x0: from.x, y0: from.y, to: b, idx: destIdx, t0: now + k * 70, dur: 300 });
    sDrop(c, destIdx, k);
  }
  buzz(10);
  S.history.push([a, b, n]);
  if (S.history.length > 200) S.history.shift();
  selected = -1; hint = null;
  const landAt = now + (n - 1) * 70 + 300;
  if (isComplete(B)) {
    settledAt[b] = landAt;
    const c = B[0];
    setTimeout(() => {
      sSettle(c); buzz(18);
      const first = !S.album[c];
      S.album[c] = (S.album[c] || 0) + 1;
      if (first) toast(`${FRIENDS[c]}  New friend: ${FRIEND_NAMES[c]}`);
      save();
    }, landAt - now);
  }
  if (levelSolved()) {
    levelDoneAt = landAt + 700;
    setTimeout(sLevel, landAt - now + 500);
  } else if (!usefulMoves().length) {
    setTimeout(() => { if (!usefulMoves().length && !levelDoneAt) bringTide(true); }, landAt - now + 700);
  }
  save();
  return true;
}

function undo() {
  if (flights.length || levelDoneAt) return;
  const m = S.history.pop();
  if (!m) { toast('Nothing to undo'); return; }
  const [a, b, n] = m;
  const B = S.pools[b], A = S.pools[a];
  if (isComplete(B)) delete settledAt[b];
  const Ls = layout(), now = performance.now();
  for (let k = 0; k < n; k++) {
    const c = B.pop();
    const from = slotPos(Ls[b], B.length);
    A.push(c);
    flights.push({ c, x0: from.x, y0: from.y, to: a, idx: A.length - 1, t0: now + k * 60, dur: 260 });
  }
  selected = -1; hint = null;
  bell(note(1), 0, 0.05, 0.5);
  save();
}

function showHint() {
  if (levelDoneAt) return;
  const moves = usefulMoves();
  if (!moves.length) { bringTide(false); return; }
  // prefer: completes a pool > stacks on same colour > into empty
  const score = ([a, b]) => {
    const A = S.pools[a], B = S.pools[b];
    let s = B.length ? 10 + B.length : 0;
    if (B.length && B.length + runLength(A) >= CAP && B.every(c => c === B[0])) s += 20;
    if (runLength(A) === A.length) s += 3; // empties a pool
    return s;
  };
  moves.sort((m1, m2) => score(m2) - score(m1));
  hint = { from: moves[0][0], to: moves[0][1], t: performance.now() };
  selected = -1;
  bell(note(9), 0, 0.05, 0.7);
}

function bringTide(auto) {
  if (S.extra >= MAX_EXTRA) {
    if (!auto) toast('The tide is resting — try undo');
    return;
  }
  S.extra++;
  S.pools.push([]);
  born[S.pools.length - 1] = performance.now();
  sTide();
  toast(auto ? '🌊  The tide brought a new pool' : '🌊  A new pool');
  save();
}

// ---------- ui ----------
let toastT = 0;
function toast(msg) {
  toastEl.textContent = msg; toastEl.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), 2200);
}
function updateLabel() { levelEl.textContent = `Pool ${S.level}`; }
const ICON_ON = '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
const ICON_OFF = '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
function updateSoundBtn() { $('sound').innerHTML = S.muted ? ICON_OFF : ICON_ON; }
function renderAlbum() {
  gridEl.innerHTML = FRIENDS.map((f, i) => {
    const n = S.album[i] || 0;
    return `<div class="cell ${n ? '' : 'locked'}">${f}<span>${n ? '×' + n : '?'}</span></div>`;
  }).join('');
}

function bindButton(id, fn) {
  $(id).addEventListener('pointerdown', e => { e.stopPropagation(); audioInit(); });
  $(id).addEventListener('click', e => { e.stopPropagation(); fn(); });
}
bindButton('undo', undo);
bindButton('hint', showHint);
bindButton('tide', () => { if (!levelDoneAt) bringTide(false); });
bindButton('albumBtn', () => { renderAlbum(); albumEl.classList.add('open'); });
bindButton('albumClose', () => albumEl.classList.remove('open'));
albumEl.addEventListener('pointerdown', e => { e.stopPropagation(); if (e.target === albumEl) albumEl.classList.remove('open'); });
bindButton('sound', () => {
  S.muted = !S.muted;
  if (master) master.gain.value = S.muted ? 0 : 0.55;
  if (S.muted) { if (silentEl) silentEl.pause(); } else unlockAudio();
  updateSoundBtn(); save();
});

// ---------- input ----------
helloEl.addEventListener('pointerdown', () => {
  audioInit();
  started = true; helloEl.classList.add('gone');
});
cv.addEventListener('pointerdown', e => {
  audioInit();
  const x = e.clientX, y = e.clientY;
  ripples.push({ x, y, t: performance.now() });
  if (levelDoneAt) return;
  const p = poolAt(x, y);
  if (selected === -1) {
    if (p >= 0 && S.pools[p].length && !isComplete(S.pools[p])) {
      selected = p; hint = null; sPick(top(S.pools[p])); buzz(6);
      drag = { x, y, sx: x, sy: y, moved: false, id: e.pointerId };
      cv.setPointerCapture(e.pointerId);
    }
  } else if (p === selected || p === -1) {
    selected = -1;
  } else {
    const ok = tryMove(selected, p);
    if (!ok && S.pools[p].length && !isComplete(S.pools[p])) {
      // switch selection to the tapped pool instead
      selected = p; sPick(top(S.pools[p]));
    }
  }
});
cv.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  drag.x = e.clientX; drag.y = e.clientY;
  if (Math.hypot(drag.x - drag.sx, drag.y - drag.sy) > 12) drag.moved = true;
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  if (!d.moved || selected === -1) return;
  const p = poolAt(d.x, d.y);
  if (p >= 0 && p !== selected) {
    const from = selected;
    if (!tryMove(from, p, { x: d.x, y: d.y })) selected = -1;
  } else if (p !== selected) {
    selected = -1;
  }
}
cv.addEventListener('pointerup', endDrag);
cv.addEventListener('pointercancel', e => { drag = null; });
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (!ac) return;
  if (document.hidden) { ac.suspend(); if (silentEl) silentEl.pause(); } else resumeAc();
});

// ---------- drawing ----------
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize);

function drawBackground(t) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0f4a5e'); g.addColorStop(0.55, '#0a3243'); g.addColorStop(1, '#061c27');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // caustic light bands
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    const yb = H * (0.12 + i * 0.16);
    for (let x = -20; x <= W + 20; x += 20) {
      const y = yb + Math.sin(x * 0.012 + t * 0.00035 * (1 + i * 0.13) + i) * 18 + Math.sin(x * 0.031 - t * 0.0005 + i * 2) * 7;
      x === -20 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(160,230,230,${0.035 + 0.015 * Math.sin(t * 0.0004 + i)})`;
    ctx.lineWidth = 10 + i * 2;
    ctx.stroke();
  }
  // drifting motes
  motes.forEach(m => {
    m.y -= m.s * 0.06; if (m.y < -0.02) { m.y = 1.02; m.x = Math.random(); }
    const x = m.x * W + Math.sin(t * 0.0006 + m.p) * 10, y = m.y * H;
    ctx.fillStyle = `rgba(210,250,245,${0.12 + 0.1 * Math.sin(t * 0.002 + m.p)})`;
    ctx.beginPath(); ctx.arc(x, y, m.r, 0, 6.283); ctx.fill();
  });
  ctx.restore();
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function pebble(x, y, r, c, alpha = 1) {
  const col = COLORS[c];
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  ctx.beginPath(); ctx.ellipse(x, y + r * 0.55, r * 0.85, r * 0.35, 0, 0, 6.283); ctx.fill();
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, col.a); g.addColorStop(1, col.b);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.35)';
  ctx.beginPath(); ctx.ellipse(x - r * 0.32, y - r * 0.42, r * 0.28, r * 0.16, -0.5, 0, 6.283); ctx.fill();
  ctx.restore();
}

const ease = k => 1 - Math.pow(1 - k, 3);

function drawPools(t) {
  const Ls = layout();
  // which slots are still waiting for a flying pebble
  const pending = new Set(flights.filter(f => t < f.t0 + f.dur).map(f => f.to + ':' + f.idx));
  Ls.forEach((L, i) => {
    const P = S.pools[i];
    let sx = 0;
    if (shakes[i] && t - shakes[i] < 360) sx = Math.sin((t - shakes[i]) * 0.06) * 5 * (1 - (t - shakes[i]) / 360);
    let sc = 1;
    if (born[i]) { const k = Math.min(1, (t - born[i]) / 600); sc = 0.6 + 0.4 * ease(k); }
    ctx.save();
    ctx.translate(L.cx + sx, L.cy); ctx.scale(sc, sc); ctx.translate(-L.cx, -L.cy);

    const settled = settledAt[i] !== undefined && t >= settledAt[i];
    const glowK = settled ? Math.min(1, (t - settledAt[i]) / 900) : 0;
    const isHint = hint && (hint.from === i || hint.to === i) && t - hint.t < 4000;

    // glow
    if (settled || isHint || selected === i) {
      ctx.save();
      const c = settled ? COLORS[P[0]].b : '#bff3ec';
      ctx.shadowColor = c; ctx.shadowBlur = settled ? 26 * glowK : 18 + 8 * Math.sin(t * 0.008);
      roundRect(L.x, L.y, L.w, L.h, L.w / 2);
      ctx.globalAlpha *= settled ? 0.55 * glowK : 0.35;
      ctx.strokeStyle = c; ctx.lineWidth = 5; ctx.stroke();
      ctx.restore();
    }
    // basin
    roundRect(L.x, L.y, L.w, L.h, L.w / 2);
    const wg = ctx.createLinearGradient(0, L.y, 0, L.y + L.h);
    if (settled) {
      wg.addColorStop(0, `rgba(190,245,240,${0.10 + 0.08 * glowK})`); wg.addColorStop(1, `rgba(120,220,215,${0.16 + 0.1 * glowK})`);
    } else {
      wg.addColorStop(0, 'rgba(120,200,210,0.06)'); wg.addColorStop(1, 'rgba(40,120,140,0.22)');
    }
    ctx.fillStyle = wg; ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = selected === i ? 'rgba(220,255,250,.75)' : isHint ? `rgba(220,255,250,${0.45 + 0.3 * Math.sin(t * 0.008)})` : 'rgba(220,255,250,.22)';
    ctx.stroke();

    // pebbles
    P.forEach((c, k) => {
      if (pending.has(i + ':' + k)) return;
      const lifted = selected === i && k === P.length - 1;
      if (lifted && drag && drag.moved) return;
      let { x, y } = lifted ? liftPos(L) : slotPos(L, k);
      if (lifted) y += Math.sin(t * 0.006) * 3;
      if (settled) y += Math.sin(t * 0.002 + k) * 1.2;
      pebble(x, y, L.r * 0.92, c);
    });

    // friend
    if (settled) {
      const k = glowK;
      ctx.save();
      ctx.globalAlpha = k;
      ctx.font = `${Math.round(L.r * 1.5)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(FRIENDS[P[0]], L.cx + Math.sin(t * 0.0015 + i) * 4, L.y - L.r * 1.1 - (1 - k) * 12 + Math.sin(t * 0.003 + i) * 2);
      ctx.restore();
    }
    ctx.restore();
  });

  // flights
  flights = flights.filter(f => t < f.t0 + f.dur + 30);
  flights.forEach(f => {
    const L = Ls[f.to]; if (!L) return;
    const k = Math.max(0, Math.min(1, (t - f.t0) / f.dur));
    const end = slotPos(L, f.idx);
    const e = ease(k);
    const x = f.x0 + (end.x - f.x0) * e;
    const lift = Math.min(f.y0, end.y) - L.r * 2.2;
    const y = (1 - e) * (1 - e) * f.y0 + 2 * (1 - e) * e * lift + e * e * end.y;
    pebble(x, y, L.r * 0.92, f.c);
  });

  // dragged pebble under the finger
  if (drag && drag.moved && selected >= 0 && S.pools[selected].length) {
    const L = Ls[selected];
    pebble(drag.x, drag.y - L.r * 0.6, L.r * 0.98, top(S.pools[selected]));
  }
}

function drawRipples(t) {
  ripples = ripples.filter(r => t - r.t < 1100);
  ripples.forEach(r => {
    const k = (t - r.t) / 1100;
    ctx.strokeStyle = `rgba(220,255,250,${0.28 * (1 - k)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(r.x, r.y, 8 + k * 60, 0, 6.283); ctx.stroke();
    ctx.beginPath(); ctx.arc(r.x, r.y, 4 + k * 32, 0, 6.283); ctx.stroke();
  });
}

function frame(t) {
  // level transition
  if (levelDoneAt && t > levelDoneAt) {
    fade = Math.max(0, fade - 0.03);
    if (fade === 0) {
      newLevel(S.level + 1);
      levelDoneAt = 0;
    }
  } else if (fade < 1) {
    fade = Math.min(1, fade + 0.03);
  }
  ctx.globalAlpha = 1;
  drawBackground(t);
  ctx.globalAlpha = fade;
  drawPools(t);
  ctx.globalAlpha = 1;
  drawRipples(t);
  requestAnimationFrame(frame);
}

// ---------- boot ----------
function boot() {
  // read safe-area insets (notch / home bar) once
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);visibility:hidden';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  SAT = parseFloat(cs.paddingTop) || 0; SAB = parseFloat(cs.paddingBottom) || 0;
  probe.remove();

  S = load();
  if (!S) {
    S = { level: 1, pools: [], history: [], extra: 0, album: {}, muted: false };
    newLevel(1);
  } else {
    S.album = S.album || {}; S.history = S.history || [];
    S.pools.forEach((p, i) => { if (isComplete(p)) settledAt[i] = -1e9; });
    if (levelSolved()) newLevel(S.level + 1);
    if (S.level > 1 || S.history.length) helloEl.querySelector('p').innerHTML = `Welcome back.<br>Your pools are just as you left them.`;
  }
  updateLabel(); updateSoundBtn();
  resize();
  requestAnimationFrame(frame);
}
boot();
})();
