// Knotlight: a calm, endless untangle puzzle.
// Drag the stars until no threads cross. No timer, no fail state.
(() => {
'use strict';

const SAVE_KEY = 'knotlight.v1.save';
const TEAL = '#5FE0C8', CORAL = '#FF8A7A', GLOW = '#9FD8FF';

// ---------- seeded random ----------
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// ---------- geometry ----------
function orient(ax, ay, bx, by, cx, cy) { return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); }
function segCross(a, b, c, d) {
  const o1 = orient(a.x, a.y, b.x, b.y, c.x, c.y), o2 = orient(a.x, a.y, b.x, b.y, d.x, d.y);
  const o3 = orient(c.x, c.y, d.x, d.y, a.x, a.y), o4 = orient(c.x, c.y, d.x, d.y, b.x, b.y);
  return ((o1 > 0) !== (o2 > 0)) && ((o3 > 0) !== (o4 > 0)) && o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0;
}
function edgesCross(e, f, P) {
  if (e[0] === f[0] || e[0] === f[1] || e[1] === f[0] || e[1] === f[1]) return false;
  return segCross(P[e[0]], P[e[1]], P[f[0]], P[f[1]]);
}
// returns per-edge crossing flags and the total crossing count
function crossings(edges, P) {
  const flags = new Array(edges.length).fill(false);
  let n = 0;
  for (let i = 0; i < edges.length; i++)
    for (let j = i + 1; j < edges.length; j++)
      if (edgesCross(edges[i], edges[j], P)) { flags[i] = flags[j] = true; n++; }
  return { flags, n };
}

// ---------- level generation ----------
const ADJ = ['Quiet', 'Sleeping', 'Wandering', 'Gentle', 'Silver', 'Drifting', 'Patient', 'Little', 'Dreaming', 'Hidden',
  'Velvet', 'Distant', 'Humming', 'Folded', 'Soft', 'Lantern', 'Morning', 'Willow', 'Tidal', 'Feathered'];
const NOUN = ['Heron', 'Kettle', 'Fox', 'Lantern', 'Moth', 'Harp', 'Sparrow', 'Teacup', 'Whale', 'Kite', 'Fern',
  'Otter', 'Bell', 'Boat', 'Hare', 'Snail', 'Owl', 'Comb', 'Swan', 'Pine', 'Shell', 'Deer', 'Spindle', 'Wren'];

function makeLevel(level) {
  const r = rng(level * 7919 + 12345);
  const n = Math.min(6 + Math.floor((level - 1) * 0.35), 20);
  // target layout: well-spaced points in [0.08, 0.92]
  const pts = [];
  const minD = 0.62 / Math.sqrt(n);
  let guard = 0;
  while (pts.length < n && guard++ < 5000) {
    const p = { x: 0.08 + r() * 0.84, y: 0.08 + r() * 0.84 };
    if (pts.every(q => Math.hypot(p.x - q.x, p.y - q.y) > minD)) pts.push(p);
  }
  while (pts.length < n) pts.push({ x: 0.08 + r() * 0.84, y: 0.08 + r() * 0.84 });
  // greedy planar graph from short edges
  const cand = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++)
    cand.push([i, j, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)]);
  cand.sort((a, b) => a[2] - b[2]);
  let edges = [];
  for (const [i, j] of cand) {
    const e = [i, j];
    if (!edges.some(f => edgesCross(e, f, pts))) edges.push(e);
  }
  // thin it out so early knots are simple
  const target = Math.round(n * (1.25 + Math.min(level, 40) * 0.006));
  const deg = new Array(n).fill(0);
  edges.forEach(([a, b]) => { deg[a]++; deg[b]++; });
  const order = edges.map((_, i) => i).sort(() => r() - 0.5);
  const removed = new Set();
  for (const idx of order) {
    if (edges.length - removed.size <= target) break;
    const [a, b] = edges[idx];
    if (deg[a] <= 2 || deg[b] <= 2) continue;
    removed.add(idx);
    if (!connected(n, edges.filter((_, k) => !removed.has(k)))) { removed.delete(idx); continue; }
    deg[a]--; deg[b]--;
  }
  edges = edges.filter((_, k) => !removed.has(k));
  // scrambled start: stars around a circle in shuffled order
  let start, tries = 0;
  do {
    const perm = [...Array(n).keys()].sort(() => r() - 0.5);
    const rot = r() * Math.PI * 2;
    start = new Array(n);
    perm.forEach((node, k) => {
      const a = rot + (k / n) * Math.PI * 2;
      start[node] = { x: 0.5 + Math.cos(a) * 0.4, y: 0.5 + Math.sin(a) * 0.4 };
    });
  } while (crossings(edges, start).n < Math.min(2 + level, 6) && ++tries < 40);
  const name = 'The ' + ADJ[Math.floor(r() * ADJ.length)] + ' ' + NOUN[Math.floor(r() * NOUN.length)];
  return { n, edges, target: pts, start, name };
}
function connected(n, edges) {
  const adj = Array.from({ length: n }, () => []);
  edges.forEach(([a, b]) => { adj[a].push(b); adj[b].push(a); });
  const seen = new Set([0]), st = [0];
  while (st.length) for (const v of adj[st.pop()]) if (!seen.has(v)) { seen.add(v); st.push(v); }
  return seen.size === n;
}

// ---------- state ----------
let save = load();
let L, pos, undoStack = [], cross = { flags: [], n: 0 };
let drag = null, hintNode = -1, hintT = 0;
let solved = false, settleT = 0, settleFrom = null, solvedAt = 0;
const ripples = [];

function load() {
  try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); if (s && s.level) return s; } catch (e) {}
  return { level: 1, pos: null, sky: [], muted: false, seenHello: false };
}
function persist() {
  save.pos = solved ? null : pos.map(p => [+p.x.toFixed(4), +p.y.toFixed(4)]);
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {}
}

function startLevel(fresh) {
  L = makeLevel(save.level);
  if (!fresh && save.pos && save.pos.length === L.n) pos = save.pos.map(([x, y]) => ({ x, y }));
  else pos = L.start.map(p => ({ ...p }));
  undoStack = []; solved = false; settleT = 0; hintNode = -1; drag = null;
  cross = crossings(L.edges, pos);
  $('level').textContent = 'Knot ' + save.level;
  drawPreview();
  persist();
}

// ---------- layout ----------
const cv = $('c'), ctx = cv.getContext('2d');
let W = 0, H = 0, DPR = 1, area = { x: 0, y: 0, w: 1, h: 1 }, stars = [];
function $(id) { return document.getElementById(id); }
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2.5);
  W = innerWidth; H = innerHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  const top = $('topBar').getBoundingClientRect().bottom + 16;
  const bot = $('bottomBar').getBoundingClientRect().top - 16;
  const side = 26;
  area = { x: side, y: top, w: W - side * 2, h: Math.max(100, bot - top) };
  const r = rng(99);
  stars = Array.from({ length: Math.round(W * H / 5000) }, () =>
    ({ x: r() * W, y: r() * H, r: 0.5 + r() * 1.1, a: 0.15 + r() * 0.5, tw: r() * 6.28 }));
}
const toPx = p => ({ x: area.x + p.x * area.w, y: area.y + p.y * area.h });
const toN = (x, y) => ({ x: Math.min(1, Math.max(0, (x - area.x) / area.w)), y: Math.min(1, Math.max(0, (y - area.y) / area.h)) });

// ---------- audio (pentatonic, synthesized) ----------
let ac = null, master = null;
function resumeAc() { try { const p = ac.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) {} }
const PENT = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
function audio() {
  if (!ac) {
    try {
      // iOS: play through the "playback" session so the ring/silent switch doesn't mute the game
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = 0.22;
      const dl = ac.createDelay(); dl.delayTime.value = 0.28;
      const fb = ac.createGain(); fb.gain.value = 0.28;
      master.connect(ac.destination); master.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(ac.destination);
    } catch (e) { return null; }
  }
  if (ac.state !== 'running' && !document.hidden) resumeAc();
  return ac;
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
  if (save.muted || !audio()) return;
  // a one-sample silent buffer started inside the gesture is what actually unlocks WebKit
  try { const b = ac.createBuffer(1, 1, 22050), s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination); s.start(0); } catch (e) {}
  // A looping silent <audio> moves the page to the "playback" category so the silent switch
  // doesn't mute Web Audio. Always used: Chrome on iOS (WKWebView) exposes navigator.audioSession
  // but ignores it, so it can't be the only fix.
  if (!silentEl) { silentEl = new Audio(silentWavUrl()); silentEl.loop = true; silentEl.setAttribute('playsinline', ''); }
  if (silentEl.paused) { const p = silentEl.play(); if (p && p.catch) p.catch(() => {}); }
}
['touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlockAudio, { capture: true, passive: true }));
function note(step, when = 0, len = 1.1, vol = 1) {
  if (save.muted || !audio()) return;
  const t = ac.currentTime + when;
  const f = 220 * Math.pow(2, PENT[Math.max(0, Math.min(PENT.length - 1, step))] / 12);
  const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain();
  o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = f; o2.frequency.value = f * 2;
  const g2 = ac.createGain(); g2.gain.value = 0.15;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5 * vol, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  o.connect(g); o2.connect(g2); g2.connect(g); g.connect(master);
  o.start(t); o2.start(t); o.stop(t + len + 0.05); o2.stop(t + len + 0.05);
}
function buzz(ms) { if (!save.muted && navigator.vibrate) try { navigator.vibrate(ms); } catch (e) {} }

// ---------- input ----------
cv.addEventListener('pointerdown', e => {
  if (!$('hello').classList.contains('gone')) return;
  audio();
  if (solved) { if (performance.now() - solvedAt > 900) nextLevel(); return; }
  let best = -1, bd = 34;
  pos.forEach((p, i) => { const q = toPx(p); const d = Math.hypot(q.x - e.clientX, q.y - e.clientY); if (d < bd) { bd = d; best = i; } });
  if (best < 0) return;
  cv.setPointerCapture(e.pointerId);
  const q = toPx(pos[best]);
  drag = { i: best, id: e.pointerId, dx: q.x - e.clientX, dy: q.y - e.clientY, before: pos.map(p => ({ ...p })), from: { ...pos[best] } };
  hintNode = -1;
  ripples.push({ i: best, t: performance.now() });
  note(Math.min(4, best % 5), 0, 0.5, 0.45); buzz(6);
});
cv.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  pos[drag.i] = toN(e.clientX + drag.dx, e.clientY + drag.dy);
  const prev = cross.n;
  cross = crossings(L.edges, pos);
  if (cross.n < prev) { note(5 + Math.max(0, 5 - cross.n), 0, 0.35, 0.3); buzz(4); }
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const moved = Math.hypot(pos[drag.i].x - drag.from.x, pos[drag.i].y - drag.from.y) > 0.003;
  if (moved) { undoStack.push(drag.before); if (undoStack.length > 200) undoStack.shift(); }
  drag = null;
  cross = crossings(L.edges, pos);
  if (cross.n === 0) solve();
  persist();
}
cv.addEventListener('pointerup', endDrag);
cv.addEventListener('pointercancel', endDrag);

$('undo').onclick = () => {
  if (solved || !undoStack.length) { toast(solved ? 'Tap the sky for the next knot' : 'Nothing to undo'); return; }
  pos = undoStack.pop(); cross = crossings(L.edges, pos); note(2, 0, 0.4, 0.4); persist();
};
$('hint').onclick = () => {
  if (solved) return;
  // the star touching the most crossings
  const cnt = new Array(L.n).fill(0);
  for (let i = 0; i < L.edges.length; i++) for (let j = i + 1; j < L.edges.length; j++)
    if (edgesCross(L.edges[i], L.edges[j], pos)) [...L.edges[i], ...L.edges[j]].forEach(v => cnt[v]++);
  hintNode = cnt.indexOf(Math.max(...cnt)); hintT = performance.now();
  note(7, 0, 0.6, 0.4); note(9, 0.12, 0.8, 0.35);
};
function setSoundIcon() {
  $('sound').innerHTML = save.muted
    ? '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="m17 9 4 6M21 9l-4 6"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
}
$('sound').onclick = () => {
  save.muted = !save.muted; setSoundIcon(); persist();
  if (save.muted) { if (silentEl) silentEl.pause(); } else { unlockAudio(); note(4, 0, 0.5, 0.5); }
};
$('skyBtn').onclick = openSky;
$('skyClose').onclick = () => $('sky').classList.remove('open');
$('hello').addEventListener('pointerdown', () => {
  $('hello').classList.add('gone'); save.seenHello = true; persist(); audio(); note(0); note(4, 0.15); note(7, 0.3);
});

let toastTimer = 0;
function toast(msg, ms = 1800) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------- solve / progression ----------
function solve() {
  solved = true; solvedAt = performance.now(); settleT = solvedAt; settleFrom = pos.map(p => ({ ...p }));
  [0, 2, 4, 7].forEach((s, k) => note(s + 3, k * 0.14, 2.2, 0.55));
  buzz(18);
  if (!save.sky.some(s => s.level === save.level))
    save.sky.push({ level: save.level, name: L.name, pts: L.target.map(p => [+p.x.toFixed(3), +p.y.toFixed(3)]), edges: L.edges });
  save.level++; // counted now, so closing the app here keeps the progress
}
function nextLevel() { save.pos = null; startLevel(true); note(4, 0, 0.6, 0.4); }

// ---------- sky map ----------
function drawConst(c, pts, edges, size) {
  const g = c.getContext('2d'); g.clearRect(0, 0, size, size);
  const P = pts.map(([x, y]) => ({ x: x * size, y: y * size }));
  g.lineCap = 'round'; g.strokeStyle = TEAL; g.globalAlpha = 0.8; g.lineWidth = size / 50;
  edges.forEach(([a, b]) => { g.beginPath(); g.moveTo(P[a].x, P[a].y); g.lineTo(P[b].x, P[b].y); g.stroke(); });
  g.globalAlpha = 1; g.fillStyle = '#fff';
  P.forEach(p => { g.beginPath(); g.arc(p.x, p.y, size / 38, 0, 7); g.fill(); });
}
function drawPreview() {
  drawConst($('preview'), L.target.map(p => [p.x, p.y]), L.edges, 128);
}
function openSky() {
  const grid = $('skyGrid'); grid.innerHTML = '';
  if (!save.sky.length) grid.innerHTML = '<div id="skyEmpty">Untangle a knot and its constellation<br>will appear here.</div>';
  save.sky.slice().reverse().forEach(s => {
    const d = document.createElement('div'); d.className = 'star';
    const c = document.createElement('canvas'); c.width = c.height = 200;
    drawConst(c, s.pts, s.edges, 200);
    const sp = document.createElement('span'); sp.textContent = s.name;
    d.append(c, sp); grid.append(d);
  });
  $('sky').classList.add('open');
}

// ---------- render ----------
const ease = t => 1 - Math.pow(1 - t, 3);
function frame(now) {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0E1433'); bg.addColorStop(1, '#1C1F4A');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const neb = ctx.createRadialGradient(W * 0.5, H * 0.45, 0, W * 0.5, H * 0.45, Math.max(W, H) * 0.6);
  neb.addColorStop(0, solved ? 'rgba(95,224,200,0.16)' : 'rgba(107,91,214,0.22)'); neb.addColorStop(1, 'rgba(107,91,214,0)');
  ctx.fillStyle = neb; ctx.fillRect(0, 0, W, H);
  for (const s of stars) {
    ctx.globalAlpha = s.a * (0.75 + 0.25 * Math.sin(now / 1400 + s.tw));
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // settle animation: glide into the constellation shape
  let P = pos;
  if (solved) {
    const k = ease(Math.min(1, (now - settleT) / 1400));
    P = settleFrom.map((a, i) => ({ x: a.x + (L.target[i].x - a.x) * k, y: a.y + (L.target[i].y - a.y) * k }));
  }
  const PX = P.map(toPx);

  // threads
  ctx.lineCap = 'round';
  L.edges.forEach((e, i) => {
    const bad = !solved && cross.flags[i];
    const a = PX[e[0]], b = PX[e[1]];
    ctx.strokeStyle = bad ? CORAL : TEAL;
    ctx.shadowColor = bad ? CORAL : TEAL; ctx.shadowBlur = bad ? 14 : (solved ? 16 : 6);
    ctx.globalAlpha = bad ? 0.95 : 0.8;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  });
  ctx.shadowBlur = 0; ctx.globalAlpha = 1;

  // drag trail
  if (drag) {
    const f = toPx(drag.from), p = PX[drag.i];
    ctx.setLineDash([3, 7]); ctx.strokeStyle = 'rgba(159,216,255,0.4)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(p.x, p.y); ctx.stroke(); ctx.setLineDash([]);
  }

  // stars
  PX.forEach((p, i) => {
    const active = drag && drag.i === i;
    const pulse = solved ? 1 + 0.15 * Math.sin(now / 300 + i) : 1;
    const r = (active ? 13 : 9) * pulse;
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.2);
    g.addColorStop(0, 'rgba(159,216,255,0.55)'); g.addColorStop(1, 'rgba(159,216,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r * 3.2, 0, 7); ctx.fill();
    ctx.fillStyle = '#dff3ff'; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.62, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.38, 0, 7); ctx.fill();
    if (active) {
      for (let k = 0; k < 2; k++) {
        const rr = r + 10 + k * 10 + 4 * Math.sin(now / 250 - k);
        ctx.strokeStyle = GLOW; ctx.globalAlpha = 0.45 - k * 0.2; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, 7); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  });

  // touch ripples
  for (let k = ripples.length - 1; k >= 0; k--) {
    const rp = ripples[k], t = (now - rp.t) / 700;
    if (t > 1) { ripples.splice(k, 1); continue; }
    const p = PX[rp.i]; if (!p) continue;
    ctx.strokeStyle = GLOW; ctx.globalAlpha = 0.5 * (1 - t); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p.x, p.y, 12 + t * 40, 0, 7); ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // hint pulse
  if (hintNode >= 0 && !solved) {
    const t = (now - hintT) / 1000;
    if (t > 4) hintNode = -1;
    else {
      const p = PX[hintNode];
      for (let k = 0; k < 3; k++) {
        const ph = ((t * 0.9 + k / 3) % 1);
        ctx.strokeStyle = '#FFE6A8'; ctx.globalAlpha = 0.6 * (1 - ph); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, 14 + ph * 34, 0, 7); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  // solved caption
  if (solved) {
    const a = Math.min(1, Math.max(0, (now - settleT - 1000) / 800));
    ctx.globalAlpha = a; ctx.fillStyle = 'rgba(238,241,255,0.9)'; ctx.textAlign = 'center';
    ctx.font = '500 22px ui-rounded, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(L.name, W / 2, area.y + area.h + 8);
    ctx.font = '14px ui-rounded, system-ui, sans-serif'; ctx.fillStyle = 'rgba(238,241,255,0.55)';
    ctx.fillText('tap for the next knot · added to your sky', W / 2, area.y - 6);
    ctx.globalAlpha = 1;
  }
  running = !document.hidden;
  if (running) requestAnimationFrame(frame);
}
let running = false;
function kick() { if (!running) { running = true; requestAnimationFrame(frame); } }

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (ac) ac.suspend(); if (silentEl) silentEl.pause(); persist(); }
  else { if (ac && !save.muted) resumeAc(); kick(); }
});
addEventListener('resize', resize);

// ---------- boot ----------
setSoundIcon();
resize();
startLevel(false);
if (save.seenHello) $('hello').classList.add('gone');
kick();
if (location.hash === '#debug') window.__knot = { get L() { return L; }, get pos() { return pos; }, get cross() { return cross; }, toPx: p => toPx(p), makeLevel, crossings };
})();
