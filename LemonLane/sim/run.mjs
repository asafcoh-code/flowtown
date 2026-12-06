// Balance simulations: play many seasons with bot players and print pacing stats.
// Usage: node sim/run.mjs [seeds=60] [days=30]
import * as G from '../js/sim.js';
import { CUSTOMERS, LOCATIONS, LOCATION_IDS, FLAVORS, UPGRADES, SUPPLIES, MEDALS, CUPS_PER_PITCHER, HELPER_WAGE } from '../js/data.js';

const SEEDS = +(process.argv[2] || 60);
const DAYS = +(process.argv[3] || 30);

// ---- helpers shared by bots ----
function bestRecipe(s, loc, temp) {
  // maximise share of customers that would be fine with the recipe, weighted by location mix
  const mix = LOCATIONS[loc].mix;
  let best = null;
  for (let L = 2; L <= 9; L++) for (let S = 1; S <= 9; S++) for (let I = 0; I <= 7; I++) {
    let score = 0;
    for (const [t, w] of Object.entries(mix)) {
      const C = CUSTOMERS[t];
      const pen = (Math.abs(L - C.idealL) * 0.085 + Math.abs(S - C.idealS) * 0.085 + Math.abs(I - (G.idealIce(temp) + C.iceBias)) * 0.05) / C.tol;
      score += w * (1 - pen) * C.budget;
    }
    score -= (L * 0.35 + S * 0.2) / CUPS_PER_PITCHER + I * 0.03; // ingredient cost per cup
    if (!best || score > best.score) best = { L, S, ice: I, score };
  }
  return best;
}
function bestFlavor(s, loc) {
  let best = null, bestV = 0.03;
  for (const f of s.flavors) {
    let v = 0;
    for (const [t, w] of Object.entries(LOCATIONS[loc].mix)) v += w * FLAVORS[f].like[t] * CUSTOMERS[t].flavorLove;
    if (s.trend && s.trend.flavor === f) v += 0.05;
    v -= FLAVORS[f].unitPrice / CUPS_PER_PITCHER / 2;
    if (v > bestV) { bestV = v; best = f; }
  }
  return best;
}
function stockUp(s, cupsWanted, plan) {
  const need = {
    lemons: Math.ceil(cupsWanted / CUPS_PER_PITCHER) * plan.L - G.lemonCount(s),
    sugar: Math.ceil(cupsWanted / CUPS_PER_PITCHER) * plan.S - s.stock.sugar,
    cups: cupsWanted - s.stock.cups,
    ice: cupsWanted * plan.ice - s.stock.ice,
  };
  for (const item of ['cups', 'sugar', 'ice', 'lemons']) {
    let guard = 0;
    while (need[item] > 0 && guard++ < 30) {
      const packs = SUPPLIES[item].packs;
      let idx = need[item] > packs[2][0] * 0.8 ? 2 : need[item] > packs[1][0] * 0.7 ? 1 : 0;
      if (item === 'lemons' && idx === 2 && need[item] < 120) idx = 1;
      while (idx > 0 && G.packPrice(s, item, idx) > s.cash) idx--;
      if (!G.buySupply(s, item, idx)) break;
      need[item] -= packs[idx][0];
    }
  }
  if (plan.flavor) {
    const want = Math.ceil(cupsWanted / CUPS_PER_PITCHER) - s.stock.flavor[plan.flavor];
    if (want > 0) G.buyFlavorUnits(s, plan.flavor, Math.min(want, Math.floor(s.cash / FLAVORS[plan.flavor].unitPrice)));
  }
}
function expectedCups(s) {
  const L = LOCATIONS[s.loc];
  const heat = Math.max(0, Math.min(1.1, (s.today.temp - 12) / 20));
  return Math.round(L.traffic * (0.55 + heat * 0.85) * L.stop * (0.6 + s.buzz / 100 * 0.9) * 0.9 * (s.upgrades.sign ? 1.2 : 1));
}

// ---- bots ----
const bots = {
  // plays well: tunes recipe to location+weather, adapts price from feedback, invests sensibly
  smart: {
    init(s) { s._price = 1.0; },
    morning(s, last) {
      // expansion
      for (const id of LOCATION_IDS) if (!s.unlocked.includes(id) && s.rep >= LOCATIONS[id].unlockRep && s.cash >= LOCATIONS[id].unlockCost + 80) G.unlockLoc(s, id);
      // choose best unlocked location by traffic*priceMult - rent (prefer away from rival)
      let best = s.loc, bv = -1;
      for (const id of s.unlocked) {
        const L = LOCATIONS[id];
        const v = L.traffic * L.priceMult * (G.isWeekend(s.day) ? L.weekend : L.weekday) * (s.rival && s.rival.loc === id ? 0.8 : 1) - L.rent * 3;
        if (v > bv) { bv = v; best = id; }
      }
      if (best !== s.loc) { G.moveTo(s, best); s._price *= LOCATIONS[best].priceMult / LOCATIONS[last ? last.loc : 'suburbs'].priceMult; }
      // upgrades priority
      for (const id of ['juicer', 'sign', 'register', 'parasol', 'cooler', 'stand', 'juicer', 'sign', 'stand', 'cooler']) {
        const c = G.upgradeCost(s, id); if (c != null && s.cash > c * 1.6 + 40) G.buyUpgrade(s, id);
      }
      for (const f of Object.keys(FLAVORS)) if (!s.flavors.includes(f) && s.cash > FLAVORS[f].cost * 1.8 + 60 && s.rep >= FLAVORS[f].unlockRep) G.unlockFlavor(s, f);
      // price feedback
      if (last) {
        const st = Math.max(1, last.stopped);
        if (last.lost.pricey / st > 0.25) s._price *= 0.92;
        else if (last.lost.pricey / st < 0.12 || last.lost.line / st > 0.2) s._price *= 1.08;
      }
      s._price = Math.max(0.5, Math.min(6, s._price));
      const exp = expectedCups(s);
      s.helper = exp > 85 && s.cash > 200;
      const r = bestRecipe(s, s.loc, (s.today.forecast.lo + s.today.forecast.hi) / 2);
      const plan = { L: r.L, S: r.S, ice: r.ice, flavor: bestFlavor(s, s.loc), price: Math.round(s._price * 20) / 20, ads: s.cash > 400 ? 20 : 0 };
      stockUp(s, Math.round(exp * 1.15), plan);
      return plan;
    },
  },
  // average player: sensible fixed recipe, slow price changes, buys some upgrades, expands late
  casual: {
    init(s) { s._price = 1.0; },
    morning(s, last) {
      for (const id of LOCATION_IDS) if (!s.unlocked.includes(id) && s.rep >= LOCATIONS[id].unlockRep && s.cash >= LOCATIONS[id].unlockCost * 1.5 + 100) G.unlockLoc(s, id);
      const newest = s.unlocked[s.unlocked.length - 1];
      if (s.loc !== newest) G.moveTo(s, newest);
      for (const id of ['juicer', 'sign', 'register', 'stand']) { const c = G.upgradeCost(s, id); if (c != null && s.cash > c * 2.5 + 60) G.buyUpgrade(s, id); }
      if (!s.flavors.length && s.rep >= FLAVORS.mint.unlockRep && s.cash > 150) G.unlockFlavor(s, 'mint');
      if (last && s.day % 3 === 0) {
        const st = Math.max(1, last.stopped);
        if (last.lost.pricey / st > 0.35) s._price -= 0.1; else if (last.lost.pricey / st < 0.1) s._price += 0.15;
      }
      const ice = s.today.temp > 27 ? 5 : s.today.temp > 22 ? 3 : 2;
      const plan = { L: 5, S: 4, ice, flavor: s.flavors[0] || null, price: Math.round(Math.max(0.5, s._price) * 20) / 20, ads: 0 };
      stockUp(s, Math.round(expectedCups(s) * 1.0), plan);
      return plan;
    },
  },
  // naive: never adapts recipe/price, no upgrades
  naive: {
    init(s) {},
    morning(s) {
      const plan = { L: 3, S: 5, ice: 2, flavor: null, price: 1.5, ads: 0 };
      stockUp(s, 40, plan);
      return plan;
    },
  },
};

function playSeason(botName, seed, days) {
  const s = G.newGame(seed);
  const bot = bots[botName];
  bot.init(s);
  let last = null;
  const log = { unlock: {}, cash: [], cups: [], broke: 0, upgradesDay: {} };
  for (let d = 1; d <= days; d++) {
    const plan = bot.morning(s, last);
    if (G.cupsPossible(s, plan) < 1) log.broke++;
    for (const id of s.unlocked) if (!(id in log.unlock)) log.unlock[id] = s.day;
    last = G.runDay(s, plan);
    log.cash.push(s.cash); log.cups.push(last.bought);
  }
  const sum = G.seasonSummary(s);
  return { s, log, sum };
}

function pct(arr, p) { const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; }
const fmt = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');

for (const botName of Object.keys(bots)) {
  const runs = [];
  for (let i = 0; i < SEEDS; i++) runs.push(playSeason(botName, 1000 + i * 7919, DAYS));
  const worth = runs.map((r) => r.sum.worth);
  const medals = Object.fromEntries([...MEDALS.map((m) => [m.name, 0]), ['none', 0]]);
  runs.forEach((r) => medals[r.sum.medal ? r.sum.medal.name : 'none']++);
  console.log(`\n=== ${botName} (${SEEDS} seasons × ${DAYS} days) ===`);
  console.log(`net worth  p10 ${fmt(pct(worth, 0.1))}  median ${fmt(pct(worth, 0.5))}  p90 ${fmt(pct(worth, 0.9))}`);
  console.log('medals', medals);
  console.log(`rep stars median ${pct(runs.map((r) => r.sum.stars), 0.5)}  loved% median ${fmt(pct(runs.map((r) => r.sum.lovedPct * 100), 0.5))}  contracts median ${pct(runs.map((r) => r.sum.contracts), 0.5)}`);
  for (const id of LOCATION_IDS.slice(1)) {
    const ds = runs.map((r) => r.log.unlock[id]).filter(Boolean);
    console.log(`  ${id.padEnd(9)} unlocked in ${Math.round(100 * ds.length / SEEDS)}%  median day ${ds.length ? pct(ds, 0.5) : '-'}`);
  }
  const cupsByWeek = [0, 1, 2, 3, 4].map((w) => fmt(pct(runs.map((r) => r.log.cups.slice(w * 7, w * 7 + 7).reduce((a, b) => a + b, 0) / 7), 0.5)));
  const cashByWeek = [6, 13, 20, 27, 29].map((d) => fmt(pct(runs.map((r) => r.log.cash[Math.min(d, DAYS - 1)]), 0.5)));
  console.log(`  median cups/day by week ${cupsByWeek.join(' | ')}`);
  console.log(`  median cash day 7/14/21/28/30 ${cashByWeek.join(' | ')}`);
  console.log(`  days stuck with no stock (median) ${pct(runs.map((r) => r.log.broke), 0.5)}`);
}
