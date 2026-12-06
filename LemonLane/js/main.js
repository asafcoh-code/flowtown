// Lemon Lane — UI controller: panels, day flow, modals, save.
import * as G from './sim.js';
import {
  CUSTOMERS, LOCATIONS, LOCATION_IDS, SKIES, SUPPLIES, FLAVORS, FLAVOR_IDS, UPGRADES, UPGRADE_IDS,
  HELPER_WAGE, CONTRACTS, SEASON_DAYS, MEDALS, STAR_REP, CUPS_PER_PITCHER, DAY_START_MIN, repStars,
} from './data.js';
import { createScene } from './scene.js';
import { createMap } from './map.js';

const SAVE_KEY = 'lemonlane.v1.save';
const $ = (sel) => document.querySelector(sel);
const money = (v) => (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money0 = (v) => (v < 0 ? '-$' : '$') + Math.round(Math.abs(v)).toLocaleString('en-US');
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const starsText = (n) => '🍋'.repeat(n) + '<span style="opacity:.25">' + '🍋'.repeat(5 - n) + '</span>';

let S = load() || G.newGame();
let tab = 'plan';
let running = false;
let speed = 1;
let scene, lastResult = null;

// ---------- save ----------
function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* ignore */ } }
function load() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || s.v !== 1) return null;
    // event objects are stored by value; re-link to data so functions/fields stay current
    return s;
  } catch (e) { return null; }
}

// ---------- toasts & modals ----------
function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast'; el.innerHTML = msg;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 3100);
}
function modal(html, { wide = false, onClose } = {}) {
  closeModal();
  const back = document.createElement('div');
  back.className = 'modal-backdrop';
  back.innerHTML = `<div class="modal${wide ? ' modal-wide' : ''}" role="dialog">${html}</div>`;
  $('#modal-root').appendChild(back);
  back._onClose = onClose;
  back.addEventListener('click', (e) => { if (e.target === back && back.dataset.dismiss !== 'no') closeModal(); });
  return back.querySelector('.modal');
}
function closeModal() {
  const b = $('#modal-root .modal-backdrop');
  if (b) { const cb = b._onClose; b.remove(); if (cb) cb(); }
}

// ---------- top bar ----------
function renderTop() {
  const t = S.today;
  $('#day-label').textContent = `Day ${S.day} · ${G.weekday(S.day)}${S.day > SEASON_DAYS ? ' · Endless' : ` / ${SEASON_DAYS}`}`;
  $('#loc-btn').innerHTML = `📍 ${LOCATIONS[S.loc].short} ▾`;
  $('#cash').textContent = money(S.cash);
  const st = repStars(S.rep);
  const next = STAR_REP[st + 1];
  $('#rep').innerHTML = `<span class="stars">${starsText(st)}</span>`;
  $('#rep').title = `Reputation ${Math.floor(S.rep)}${next != null ? ` — next star at ${next}` : ''} · Buzz ${Math.round(S.buzz)}`;
  const f = t.forecast;
  $('#weather').innerHTML = `${SKIES[f.sky].icon} ${f.lo}–${f.hi}°C`;
  $('#weather').title = `Forecast: ${SKIES[f.sky].name}`;
}

// ---------- panel ----------
function renderPanel() {
  document.querySelectorAll('#panel .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const body = $('#panel-body');
  body.innerHTML = { plan: planHTML, supplies: suppliesHTML, upgrades: upgradesHTML, goals: goalsHTML }[tab]();
  body.querySelectorAll('input[type=range]').forEach(setRangeFill);
  updateOpenBtn();
}
function setRangeFill(inp) {
  const p = ((inp.value - inp.min) / (inp.max - inp.min)) * 100;
  inp.style.setProperty('--p', p + '%');
}

function planHTML() {
  const t = S.today, ev = t.event, p = S.plan;
  const evLoc = ev.loc ? ` <span class="chip">📍 ${LOCATIONS[ev.loc].short}</span>` : '';
  const can = G.cupsPossible(S);
  const trend = S.trend ? FLAVORS[S.trend.flavor] : null;
  const flavorBtns = [`<button data-flavor="" class="${!p.flavor ? 'on' : ''}">Plain</button>`]
    .concat(S.flavors.map((f) => `<button data-flavor="${f}" class="${p.flavor === f ? 'on' : ''}" title="${S.stock.flavor[f]} left">${FLAVORS[f].icon} ${FLAVORS[f].name}${S.trend && S.trend.flavor === f ? ' 🔥' : ''}</button>`)).join('');
  const slider = (key, label, min, max, color, hint) => `
    <div class="slider-row" style="--c:${color}">
      <label>${label}</label>
      <input type="range" min="${min}" max="${max}" step="1" value="${p[key]}" data-plan="${key}" aria-label="${label}">
      <span class="val">${p[key]}</span>
    </div>${hint ? `<div class="small muted" style="margin:-4px 0 6px">${hint}</div>` : ''}`;
  return `
    <div class="newspaper">
      <div class="np-title">THE DAILY SQUEEZE · ${G.weekday(S.day)}</div>
      <div class="np-headline">${esc(ev.headline)}</div>
      <div class="np-body">${esc(ev.body)}${evLoc}</div>
    </div>
    <div class="forecast">
      <span class="fc-ico">${SKIES[t.forecast.sky].icon}</span>
      <div><span class="fc-temp">${t.forecast.lo}–${t.forecast.hi}°C</span><span class="fc-sky">${SKIES[t.forecast.sky].name} expected</span></div>
    </div>
    ${trend ? `<div class="chip trend-line" title="Weekly trend: this flavour sells for more right now">🔥 Trending this week: ${trend.icon} ${trend.name}</div>` : ''}
    <div class="sec-l">Recipe · per pitcher (${CUPS_PER_PITCHER} cups)</div>
    ${slider('L', '🍋 Lemons', 1, 10, '#FFD43B')}
    ${slider('S', '🧂 Sugar', 1, 10, '#FFB59A')}
    ${slider('ice', '🧊 Ice / cup', 0, 8, '#BFE6FF')}
    ${S.flavors.length ? `<div class="sec-l">Flavour</div><div class="seg seg-wrap">${flavorBtns}</div>` : `<div class="small muted">🔒 Flavours unlock in the Upgrades tab as your reputation grows.</div>`}
    <div class="sec-l">Price per cup</div>
    <div class="stepper"><button data-price="-0.05" aria-label="Lower price">−</button><span class="val">${money(p.price)}</span><button data-price="0.05" aria-label="Raise price">+</button></div>
    <div class="sec-l">Advertising today</div>
    <div class="seg">${[0, 10, 25, 50].map((a) => `<button data-ads="${a}" class="${p.ads === a ? 'on' : ''}">${a ? '$' + a : 'None'}</button>`).join('')}</div>
    <div class="divider"></div>
    <div class="row between small"><span>Stock makes</span><b class="${can < 20 ? 'pill-bad' : 'pill-good'}">${can} cups</b></div>
    <div class="row between small"><span>Cost per cup</span><b>${money(costPerCup())}</b></div>
    <div class="row between small"><span>Rent ${LOCATIONS[S.loc].short}${S.helper ? ' + helper' : ''}</span><b>${money(LOCATIONS[S.loc].rent + (S.helper ? HELPER_WAGE : 0))}</b></div>
  `;
}
function costPerCup() {
  const p = S.plan;
  return (p.L * S.unitCost.lemons + p.S * S.unitCost.sugar) / CUPS_PER_PITCHER + p.ice * S.unitCost.ice + S.unitCost.cups
    + (p.flavor ? FLAVORS[p.flavor].unitPrice / CUPS_PER_PITCHER : 0);
}

function suppliesHTML() {
  const lem = G.lemonCount(S);
  const oldest = S.stock.lemons.reduce((m, b) => Math.max(m, b.age), 0);
  const cell = (item, qty, low, extra = '') => `<div class="stock-cell${low ? ' low' : ''}"><span class="ico">${SUPPLIES[item].icon}</span><span class="qty">${qty}</span><span class="lbl">${SUPPLIES[item].name}${extra}</span></div>`;
  const p = S.plan;
  const rows = Object.keys(SUPPLIES).map((item) => {
    const packs = SUPPLIES[item].packs.map(([q], i) => {
      const price = G.packPrice(S, item, i);
      return `<button class="btn btn-small" data-buy="${item}:${i}" ${S.cash < price ? 'disabled' : ''}>${q} · ${money(price)}</button>`;
    }).join('');
    return `<div class="pack-row"><span class="pack-name">${SUPPLIES[item].icon} ${SUPPLIES[item].name}</span>${packs}</div>`;
  }).join('');
  const flav = S.flavors.map((f) => `<div class="pack-row"><span class="pack-name">${FLAVORS[f].icon} ${FLAVORS[f].name} <span class="small muted">(${S.stock.flavor[f]})</span></span>
      <button class="btn btn-small" data-fbuy="${f}:5" ${S.cash < FLAVORS[f].unitPrice * 5 ? 'disabled' : ''}>5 · ${money(FLAVORS[f].unitPrice * 5)}</button>
      <button class="btn btn-small" data-fbuy="${f}:20" ${S.cash < FLAVORS[f].unitPrice * 20 ? 'disabled' : ''}>20 · ${money(FLAVORS[f].unitPrice * 20)}</button></div>`).join('');
  const lemonNote = S.today.lemonMult !== 1 ? `<div class="tip">${S.today.lemonMult > 1 ? '📈 Lemon shortage — prices up today.' : '🏷️ Lemon sale — 30% off today!'}</div>` : '';
  const keep = S.upgrades.cooler ? UPGRADES.cooler.levels[S.upgrades.cooler - 1].keep : 0;
  return `
    <div class="stock-grid">
      ${cell('lemons', lem, lem < p.L * 2, oldest >= 2 ? ' ⏳' : '')}
      ${cell('sugar', S.stock.sugar, S.stock.sugar < p.S * 2)}
      ${cell('ice', S.stock.ice, S.stock.ice < p.ice * 20)}
      ${cell('cups', S.stock.cups, S.stock.cups < 20)}
    </div>
    <div class="small muted" style="margin:6px 0">Lemons spoil after ${SUPPLIES.lemons.life} days. Ice melts overnight${keep ? ` (cooler keeps ${Math.round(keep * 100)}%)` : ''}. Bigger packs are cheaper per unit.</div>
    ${lemonNote}
    <div class="row between"><div class="sec-l">Buy supplies</div><button class="btn btn-small btn-gold" data-autobuy title="Buy roughly enough for today's expected crowd">✨ Auto-stock</button></div>
    ${rows}
    ${flav ? `<div class="sec-l">Flavour syrups (1 per pitcher)</div>${flav}` : ''}
    <div class="divider"></div>
    <div class="row between small"><span>Current stock makes</span><b>${G.cupsPossible(S)} cups</b></div>
  `;
}

function upgradesHTML() {
  const up = UPGRADE_IDS.map((id) => {
    const U = UPGRADES[id], lv = S.upgrades[id], next = U.levels[lv];
    const lvTxt = U.levels.length > 1 ? ` <span class="small muted">Lv ${lv}/${U.levels.length}</span>` : '';
    if (!next) return `<div class="shop-item owned"><span class="ico">${U.icon}</span><div><div class="title">${U.name}${lvTxt}</div><div class="desc">${U.desc}</div></div><span class="pill-good">✓ Owned</span></div>`;
    return `<div class="shop-item"><span class="ico">${U.icon}</span><div><div class="title">${U.name}${lvTxt}</div><div class="desc">${U.desc}</div></div>
      <button class="btn btn-small btn-gold" data-up="${id}" ${S.cash < next.cost ? 'disabled' : ''}>${money0(next.cost)}</button></div>`;
  }).join('');
  const helper = `<div class="shop-item${S.helper ? ' owned' : ''}"><span class="ico">🧑‍🍳</span><div><div class="title">Helper</div><div class="desc">Serves alongside you — nearly 2× faster. ${money0(HELPER_WAGE)}/day wage.</div></div>
      <button class="btn btn-small ${S.helper ? 'btn-danger' : 'btn-primary'}" data-helper>${S.helper ? 'Let go' : 'Hire'}</button></div>`;
  const flav = FLAVOR_IDS.map((f) => {
    const F = FLAVORS[f];
    if (S.flavors.includes(f)) return `<div class="shop-item owned"><span class="ico">${F.icon}</span><div><div class="title">${F.name}</div><div class="desc">${likesText(F)}</div></div><span class="pill-good">✓ Learned</span></div>`;
    const locked = S.rep < F.unlockRep;
    return `<div class="shop-item${locked ? ' locked' : ''}"><span class="ico">${F.icon}</span><div><div class="title">${F.name}</div><div class="desc">${locked ? `🔒 Needs reputation ${F.unlockRep} (you have ${Math.floor(S.rep)})` : likesText(F)}</div></div>
      <button class="btn btn-small btn-gold" data-flav="${f}" ${locked || S.cash < F.cost ? 'disabled' : ''}>${money0(F.cost)}</button></div>`;
  }).join('');
  return `<div class="sec-l">Stand upgrades</div>${up}${helper}<div class="sec-l">Recipe book · flavours</div>${flav}`;
}
function likesText(F) {
  const fans = Object.entries(F.like).filter(([, v]) => v >= 0.12).map(([t]) => CUSTOMERS[t].emoji + ' ' + CUSTOMERS[t].name + 's');
  const haters = Object.entries(F.like).filter(([, v]) => v < 0).map(([t]) => CUSTOMERS[t].name + 's');
  return `Loved by ${fans.join(', ') || 'a few'}${haters.length ? ` · ${haters.join(', ')} dislike it` : ''}.`;
}

function goalsHTML() {
  const cs = S.contracts.active.map((id) => {
    const c = CONTRACTS.find((x) => x.id === id);
    const prog = Math.min(1, G.contractProgress(S, c, lastResult));
    return `<div class="contract"><div class="row between"><b>${c.text}</b><span class="chip">+${money0(c.reward)}</span></div><div class="progress"><div class="fill" style="width:${Math.round(prog * 100)}%"></div></div></div>`;
  }).join('');
  const hist = S.history.slice(-7);
  const maxP = Math.max(1, ...hist.map((h) => Math.abs(h.profit)));
  const bars = hist.map((h) => `<div class="bar" style="height:${Math.max(4, Math.round(Math.max(0, h.profit) / maxP * 100))}%" title="Day ${h.day}: ${money(h.profit)} profit, ${h.cups} cups"><span class="bar-lbl">D${h.day}</span></div>`).join('');
  const worth = G.netWorth(S);
  const medal = MEDALS.slice().reverse().find((m) => worth < m.worth);
  const st = S.stats;
  return `
    <div class="sec-l">Summer contracts</div>${cs || '<div class="muted small">All contracts complete! 🏆</div>'}
    <div class="sec-l">Profit · last 7 days</div>
    ${hist.length ? `<div class="bar-chart">${bars}</div>` : '<div class="muted small">Open your stand to see results here.</div>'}
    <div class="sec-l">Season</div>
    <div class="stat-grid">
      <div class="stat"><div class="stat-val">${money0(worth)}</div><div class="stat-lbl">Net worth</div></div>
      <div class="stat"><div class="stat-val">${st.totalCups.toLocaleString()}</div><div class="stat-lbl">Cups sold</div></div>
      <div class="stat"><div class="stat-val">${st.buyers ? Math.round(100 * st.loved / st.buyers) : 0}%</div><div class="stat-lbl">Loved it</div></div>
    </div>
    ${S.day <= SEASON_DAYS ? `<div class="tip">Day ${SEASON_DAYS} ends the summer. Medals: ${MEDALS.slice().reverse().map((m) => `${m.icon} ${money0(m.worth)}`).join(' · ')} net worth.${medal ? ` Next: ${medal.icon} ${medal.name}.` : ''}</div>` : ''}
    <div class="sec-l">Customers</div>
    ${Object.entries(CUSTOMERS).map(([id, C]) => `<div class="row between small"><span>${C.emoji} ${C.name}</span><span class="muted">${custHint(id)}</span></div>`).join('')}
  `;
}
function custHint(id) {
  const C = CUSTOMERS[id];
  const sweet = C.idealS >= 5 ? 'sweet' : C.idealS <= 3 ? 'tart' : 'balanced';
  const strong = C.idealL >= 6 ? 'strong' : C.idealL <= 4 ? 'light' : 'medium';
  const pay = C.budget >= 3 ? '$$$' : C.budget >= 2.2 ? '$$' : '$';
  return `${strong}, ${sweet} · pays ${pay} · patience ${C.patience}`;
}

function updateOpenBtn() {
  const b = $('#open-btn');
  const can = G.cupsPossible(S);
  b.disabled = running;
  b.textContent = can > 0 ? `Open Stand ▶` : 'Open Stand ▶ (no stock!)';
}

// ---------- auto stock ----------
function autoStock() {
  const L = LOCATIONS[S.loc];
  const heat = Math.max(0, Math.min(1.1, ((S.today.forecast.lo + S.today.forecast.hi) / 2 - 12) / 20));
  const want = Math.round(L.traffic * (0.55 + heat * 0.85) * L.stop * (0.6 + S.buzz / 100 * 0.9) * 0.85 * SKIES[S.today.forecast.sky].traffic);
  const p = S.plan, pitchers = Math.ceil(want / CUPS_PER_PITCHER);
  const need = { cups: want - S.stock.cups, sugar: pitchers * p.S - S.stock.sugar, ice: want * p.ice - S.stock.ice, lemons: pitchers * p.L - G.lemonCount(S) };
  let spent = 0;
  for (const item of ['cups', 'sugar', 'lemons', 'ice']) {
    let guard = 0;
    while (need[item] > 0 && guard++ < 20) {
      const packs = SUPPLIES[item].packs;
      let i = need[item] > packs[2][0] * 0.85 ? 2 : need[item] > packs[1][0] * 0.6 ? 1 : 0;
      while (i > 0 && G.packPrice(S, item, i) > S.cash) i--;
      const price = G.packPrice(S, item, i);
      if (!G.buySupply(S, item, i)) break;
      spent += price; need[item] -= packs[i][0];
    }
  }
  if (p.flavor) {
    const w = pitchers - S.stock.flavor[p.flavor];
    if (w > 0) { const n = Math.min(w, Math.floor(S.cash / FLAVORS[p.flavor].unitPrice)); if (n > 0 && G.buyFlavorUnits(S, p.flavor, n)) spent += n * FLAVORS[p.flavor].unitPrice; }
  }
  toast(spent ? `✨ Stocked up for ~${want} cups · ${money(spent)}` : '✨ You already have enough for today');
}

// ---------- events ----------
function bindPanel() {
  const body = $('#panel-body');
  body.addEventListener('input', (e) => {
    const k = e.target.dataset.plan;
    if (!k) return;
    S.plan[k] = +e.target.value;
    e.target.nextElementSibling.textContent = e.target.value;
    setRangeFill(e.target);
    save();
  });
  body.addEventListener('change', (e) => { if (e.target.dataset.plan) renderPanel(); });
  body.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || running) return;
    const d = b.dataset;
    if (d.price) { S.plan.price = Math.round(Math.max(0.25, Math.min(9.95, S.plan.price + +d.price)) * 100) / 100; }
    else if (d.ads != null) S.plan.ads = +d.ads;
    else if (d.flavor != null) S.plan.flavor = d.flavor || null;
    else if (d.buy) { const [it, i] = d.buy.split(':'); if (G.buySupply(S, it, +i)) bump(); }
    else if (d.fbuy) { const [f, q] = d.fbuy.split(':'); G.buyFlavorUnits(S, f, +q); bump(); }
    else if (d.autobuy != null) autoStock();
    else if (d.up) { if (G.buyUpgrade(S, d.up)) { toast(`${UPGRADES[d.up].icon} ${UPGRADES[d.up].name} installed!`); afterChange(); } }
    else if (d.flav) { if (G.unlockFlavor(S, d.flav)) { S.plan.flavor = d.flav; toast(`${FLAVORS[d.flav].icon} You learned ${FLAVORS[d.flav].name}! 10 syrups included.`); afterChange(); } }
    else if (d.helper != null) { S.helper = !S.helper; toast(S.helper ? '🧑‍🍳 Helper hired' : 'Helper let go'); }
    else return;
    save(); renderTop(); renderPanel(); refreshScene();
  });
}
function back(m) { return m.closest('.modal-backdrop'); }
function bump() { const c = $('#cash'); c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); }
function afterChange() { const done = G.checkContractsNow(S); done.forEach((c) => toast(`📜 Contract done: ${c.text} +${money0(c.reward)}`)); }

function refreshScene() {
  if (running || !scene) return;
  scene.setSetting(sceneSetting());
}
function sceneSetting() {
  return {
    loc: S.loc, sky: S.today.forecast.sky, temp: S.today.temp, upgrades: { ...S.upgrades }, helper: S.helper,
    price: S.plan.price, flavor: S.plan.flavor ? { icon: FLAVORS[S.plan.flavor].icon, name: FLAVORS[S.plan.flavor].name } : null,
    rival: S.rival && S.rival.loc === S.loc ? { price: S.rival.price } : null,
  };
}

// ---------- the day ----------
function openStand() {
  if (running) return;
  if (G.cupsPossible(S) < 1) {
    tab = 'supplies'; renderPanel();
    toast('🍋 You need lemons, sugar and cups first — try ✨ Auto-stock');
    return;
  }
  const fixed = LOCATIONS[S.loc].rent + (S.helper ? HELPER_WAGE : 0);
  if (S.cash < fixed) {
    toast(`💸 You need ${money(fixed)} for today's rent${S.helper ? ' and helper' : ''}. Move somewhere cheaper on the 📍 map${S.helper ? ' or let the helper go' : ''}.`);
    return;
  }
  if (S.plan.ads > S.cash - fixed) S.plan.ads = 0;
  const cashBefore = S.cash;
  const actualSky = S.today.sky, actualTemp = S.today.temp, rivalNow = S.rival && S.rival.loc === S.loc ? { price: S.rival.price } : null;
  const settingNow = { ...sceneSetting(), sky: actualSky, temp: actualTemp, rival: rivalNow };
  const res = G.runDay(S);
  lastResult = res;
  S.pending = { ...res, events: [] };
  save();
  running = true;
  document.body.classList.add('day-running');
  updateOpenBtn();
  scene.setSetting(settingNow);
  $('#weather').innerHTML = `${SKIES[actualSky].icon} ${actualTemp}°C`;
  let sold = 0, rev = 0, loved = 0, stopped = 0, lostN = 0;
  const live = () => {
    $('#live').innerHTML = `<span class="funnel-step">🕘 ${clock(curT)}</span><span class="funnel-step">🥤 ${sold} sold</span><span class="funnel-step good">💛 ${loved} loved</span><span class="funnel-step bad">🚶 ${lostN} lost</span><span class="funnel-step">💰 ${money(rev)}</span>`;
    $('#cash').textContent = money(cashBefore - res.costs.rent - res.costs.wage - res.costs.ads + rev);
  };
  let curT = 0;
  live();
  scene.play(res.events, {
    speed: () => speed,
    onTime: (t) => { if (Math.floor(t / 5) !== Math.floor(curT / 5)) { curT = t; live(); } else curT = t; },
    onEvent: (ev) => {
      if (ev.outcome === 'pass') return;
      stopped++;
      if (ev.outcome === 'bought') { sold++; rev += res.price; if (ev.sat === 'loved') loved++; }
      else lostN++;
      live();
    },
    onDone: () => endDay(res),
  });
}
function clock(t) { const m = DAY_START_MIN + Math.min(540, Math.round(t)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; }

function endDay(res) {
  if (!running) return;
  running = false;
  document.body.classList.remove('day-running');
  $('#live').innerHTML = '';
  renderTop(); renderPanel(); refreshScene(); updateNews();
  showResults(res);
}

function showResults(res) {
  const lostTotal = res.lost.pricey + res.lost.line + res.lost.soldout + res.lost.rival;
  const lostRows = [['💸', 'Too pricey', res.lost.pricey], ['⏳', 'Line too long', res.lost.line], ['😢', 'Sold out', res.lost.soldout], ['🥤', 'Went to Fizz Co.', res.lost.rival]]
    .filter((r) => r[2] > 0).map(([i, t, n]) => `<div class="row between small"><span>${i} ${t}</span><b class="pill-bad">${n}</b></div>`).join('');
  const typeRows = Object.entries(res.byType).filter(([, v]) => v.seen > 0)
    .map(([id, v]) => `<div class="row between small"><span>${CUSTOMERS[id].emoji} ${CUSTOMERS[id].name}</span><span class="muted">${v.bought}/${v.seen} bought · ${v.loved} loved</span></div>`).join('');
  const sign = (v) => (v >= 0 ? '+' : '') + (Math.round(v * 10) / 10);
  const contracts = res.contractsDone.map((c) => `<div class="contract done"><div class="row between"><b>📜 ${c.text}</b><span class="chip">+${money0(c.reward)}</span></div></div>`).join('');
  const rival = res.rivalCups != null ? `<div class="row between small"><span>🥤 Fizz Co. sold about</span><b>${res.rivalCups} cups${res.bought > res.rivalCups ? ' — you won! 🏆' : ''}</b></div>` : '';
  const m = modal(`
    <h2>Day ${res.day} results · ${LOCATIONS[res.loc].short}</h2>
    <div class="modal-body">
      <div class="stat-grid">
        <div class="stat"><div class="stat-val">${res.bought}</div><div class="stat-lbl">Cups sold</div></div>
        <div class="stat"><div class="stat-val">${money(res.revenue)}</div><div class="stat-lbl">Revenue</div></div>
        <div class="stat"><div class="stat-val ${res.profit >= 0 ? 'pill-good' : 'pill-bad'}">${money(res.profit)}</div><div class="stat-lbl">Profit</div></div>
      </div>
      <div class="funnel" style="margin:12px 0">
        <span class="funnel-step">🚶 ${res.passers} passed</span>
        <span class="funnel-step">👀 ${res.stopped} stopped</span>
        <span class="funnel-step">🥤 ${res.bought} bought</span>
        <span class="funnel-step good">💛 ${res.loved} loved</span>
      </div>
      <div class="grid2">
        <div>
          <div class="sec-l">Why people didn't buy</div>
          ${lostRows || '<div class="small muted">Nobody walked away — great!</div>'}
          ${res.meh ? `<div class="row between small"><span>😕 Disliked the taste</span><b class="pill-bad">${res.meh}</b></div>` : ''}
          ${rival}
          <div class="sec-l">Money</div>
          <div class="row between small"><span>Ingredients used</span><span>−${money(res.costs.ingredients)}</span></div>
          ${res.costs.rent ? `<div class="row between small"><span>Rent</span><span>−${money(res.costs.rent)}</span></div>` : ''}
          ${res.costs.wage ? `<div class="row between small"><span>Helper</span><span>−${money(res.costs.wage)}</span></div>` : ''}
          ${res.costs.ads ? `<div class="row between small"><span>Ads</span><span>−${money(res.costs.ads)}</span></div>` : ''}
          ${res.spoiled ? `<div class="row between small"><span>🍋 Spoiled lemons</span><b class="pill-bad">${res.spoiled}</b></div>` : ''}
        </div>
        <div>
          <div class="sec-l">Who came</div>${typeRows}
          <div class="sec-l">Standing</div>
          <div class="row between small"><span>Reputation</span><b class="${res.repDelta >= 0 ? 'pill-good' : 'pill-bad'}">${sign(res.repDelta)} → ${Math.floor(S.rep)}</b></div>
          <div class="row between small"><span>Buzz</span><b class="${res.buzzDelta >= 0 ? 'pill-good' : 'pill-bad'}">${sign(res.buzzDelta)} → ${Math.round(S.buzz)}</b></div>
        </div>
      </div>
      ${res.tips.map((t) => `<div class="tip">${esc(t)}</div>`).join('')}
      ${contracts}
    </div>
    <div class="modal-actions"><button class="btn btn-primary btn-big" data-next>${res.seasonEnd ? 'See your summer ☀️' : `Start Day ${res.day + 1} ☀️`}</button></div>
  `);
  back(m).dataset.dismiss = 'no';
  m.querySelector('[data-next]').onclick = () => {
    closeModal();
    if (S.pending) { delete S.pending; save(); }
    if (res.seasonEnd) showSeasonEnd(res.seasonEnd);
    else morningToasts();
  };
}
function morningToasts() {
  const ev = S.today.event;
  if (ev.id !== 'none') toast(`📰 ${esc(ev.headline)}`);
  if (S.today.gift) toast(`👵 Grandma slipped you ${money(S.today.gift)} to restock. Spend it wisely!`);
  if (S.rival && S.rival.loc === S.loc && S.day === S.rival.moveDay - (S.rival.moveDay - S.day)) { /* noop */ }
  if (S.day === 10 && S.rival) toast(`🥤 A rival stand, Fizz Co., opened at ${LOCATIONS[S.rival.loc].short}!`);
  const nextLoc = LOCATION_IDS.find((id) => !S.unlocked.includes(id));
  if (nextLoc && G.canUnlockLoc(S, nextLoc)) toast(`🗺️ You can now open at ${LOCATIONS[nextLoc].name}! Tap the 📍 location button.`);
}

function showSeasonEnd(sum) {
  const m = modal(`
    <h2>The summer is over! ☀️</h2>
    <div class="modal-body">
      <div class="medal">${sum.medal ? `<div style="font-size:72px">${sum.medal.icon}</div><h3>${sum.medal.name}</h3>` : `<div style="font-size:72px">🍋</div><h3>A sweet first summer</h3>`}</div>
      <div class="stat-grid">
        <div class="stat"><div class="stat-val">${money0(sum.worth)}</div><div class="stat-lbl">Net worth</div></div>
        <div class="stat"><div class="stat-val">${sum.cups.toLocaleString()}</div><div class="stat-lbl">Cups sold</div></div>
        <div class="stat"><div class="stat-val">${Math.round(sum.lovedPct * 100)}%</div><div class="stat-lbl">Loved it</div></div>
      </div>
      <p class="muted small" style="text-align:center">${MEDALS.slice().reverse().map((m) => `${m.icon} ${m.name}: ${money0(m.worth)}`).join(' · ')}</p>
    </div>
    <div class="modal-actions"><button class="btn" data-new>New summer</button><button class="btn btn-primary" data-cont>Keep selling (endless) ▶</button></div>`);
  m.querySelector('[data-cont]').onclick = () => { closeModal(); morningToasts(); };
  m.querySelector('[data-new]').onclick = () => { closeModal(); newGame(); };
}

// ---------- map ----------
function openMap() {
  if (running) return;
  const m = modal(`<h2>🗺️ Town map</h2><div class="modal-body"><div id="map-host" style="height:min(56vh,520px)"></div>
    <div class="small muted" style="text-align:center">Pick where to set up today. Locked spots open as your reputation grows.</div></div>
    <div class="modal-actions"><button class="btn" data-close>Close</button></div>`, { wide: true });
  m.querySelector('[data-close]').onclick = closeModal;
  const map = createMap(m.querySelector('#map-host'), { onSelect: (id) => selectLoc(id, map) });
  map.render(mapModel());
}
function mapModel() {
  return {
    locations: LOCATION_IDS.map((id) => {
      const L = LOCATIONS[id];
      const last = [...S.history].reverse().find((h) => h.loc === id);
      const stars = STAR_REP.findIndex((r) => r >= L.unlockRep);
      return {
        id, name: L.name, unlocked: S.unlocked.includes(id), current: S.loc === id, canUnlock: G.canUnlockLoc(S, id),
        reqText: S.rep >= L.unlockRep ? 'Ready to open' : `Needs ${'★'.repeat(Math.max(1, stars))} reputation`, cost: L.unlockCost, rent: L.rent,
        lastProfit: last ? Math.round(last.profit) : null,
      };
    }),
    rivalLoc: S.rival ? S.rival.loc : null,
  };
}
function selectLoc(id, map) {
  const L = LOCATIONS[id];
  if (S.unlocked.includes(id)) {
    G.moveTo(S, id);
    toast(`📍 Moved to ${L.name}`);
  } else if (G.canUnlockLoc(S, id)) {
    G.unlockLoc(S, id);
    afterChange();
    toast(`🎉 Opened at ${L.name}! Rent ${money0(L.rent)}/day`);
  } else if (S.rep < L.unlockRep) {
    toast(`🔒 ${L.name} needs reputation ${L.unlockRep} (you have ${Math.floor(S.rep)})`); return;
  } else {
    toast(`🔒 You need ${money0(L.unlockCost)} to open at ${L.name}`); return;
  }
  save(); renderTop(); renderPanel(); refreshScene(); map.render(mapModel());
}

// ---------- menu / help ----------
function help(first = false) {
  const m = modal(`
    <h2>${first ? 'Welcome to Lemon Lane! 🍋' : 'How to play'}</h2>
    <div class="modal-body">
      <p>It's the first day of summer and you have <b>${money0(25)}</b> and a little wooden stand. You have <b>${SEASON_DAYS} days</b> to build the best lemonade business in town.</p>
      <div class="tip">☀️ <b>Morning</b> — read the paper and forecast, buy supplies, set your recipe and price.</div>
      <div class="tip">🚶 <b>Day</b> — watch customers. Their bubbles tell you what they think: too sour? pricey? line too long?</div>
      <div class="tip">🌙 <b>Evening</b> — see why people bought or walked away, then improve.</div>
      <p class="small">Hot days need more ice. Kids love it sweet, foodies like it strong and pay the most. Happy customers raise your <b>reputation</b> (🍋 stars), which unlocks new locations and flavours on the 🗺️ map. Watch out for Fizz Co.!</p>
    </div>
    <div class="modal-actions"><button class="btn btn-primary btn-big" data-ok>${first ? "Let's squeeze! 🍋" : 'Got it'}</button></div>`);
  m.querySelector('[data-ok]').onclick = () => { closeModal(); if (first) { tab = 'supplies'; renderPanel(); toast('Start by buying supplies — or tap ✨ Auto-stock'); } };
}
function menu() {
  if (running) return;
  const m = modal(`<h2>Menu</h2><div class="modal-body" style="display:flex;flex-direction:column;gap:10px">
    <button class="btn" data-help>❓ How to play</button>
    <button class="btn btn-danger" data-new>🔄 Start a new summer</button>
    <p class="small muted">Your game saves automatically after every action.</p></div>
    <div class="modal-actions"><button class="btn" data-close>Close</button></div>`);
  m.querySelector('[data-close]').onclick = closeModal;
  m.querySelector('[data-help]').onclick = () => help(false);
  m.querySelector('[data-new]').onclick = () => { if (confirm('Start over? Your current summer will be lost.')) { closeModal(); newGame(); } };
}
function newGame() {
  S = G.newGame(); lastResult = null; tab = 'plan'; save();
  renderTop(); renderPanel(); refreshScene(); updateNews(); help(true);
}
function updateNews() {
  const ev = S.today.event;
  $('#news').innerHTML = `📰 <b>${esc(ev.headline)}</b> — ${esc(ev.body)}`;
}

// ---------- boot ----------
function boot() {
  scene = createScene($('#scene'));
  bindPanel();
  document.querySelectorAll('#panel .tab').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; renderPanel(); }));
  $('#open-btn').addEventListener('click', openStand);
  $('#loc-btn').addEventListener('click', openMap);
  $('#menu-btn').addEventListener('click', menu);
  $('#skip-btn').addEventListener('click', () => { if (running) scene.skip(); });
  document.querySelectorAll('#speed .speed').forEach((b) => b.addEventListener('click', () => {
    speed = +b.dataset.speed;
    document.querySelectorAll('#speed .speed').forEach((x) => x.classList.toggle('active', x === b));
  }));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
    if (e.key === ' ' && !running && !$('#modal-root .modal-backdrop') && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); openStand(); }
  });
  renderTop(); renderPanel(); refreshScene(); updateNews();
  if (!localStorage.getItem(SAVE_KEY)) { save(); help(true); }
  else if (S.pending) { lastResult = S.pending; showResults(S.pending); }
  if (location.hash.includes('debug')) window.__ll = { get S() { return S; }, G, save, renderPanel, renderTop };
}
boot();
