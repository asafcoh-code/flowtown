// Lemon Lane — game rules and day simulation. Pure logic, no DOM, so it runs in Node for balance sims.
import {
  DAY_LENGTH_MIN, CUPS_PER_PITCHER, SEASON_DAYS, START_CASH, WEEKDAYS,
  CUSTOMERS, CUSTOMER_IDS, LOCATIONS, LOCATION_IDS, SKIES, SUPPLIES, FLAVORS, FLAVOR_IDS,
  UPGRADES, HELPER_WAGE, HELPER_SERVE, BASE_SERVE_MIN, EVENTS, CONTRACTS, ACTIVE_CONTRACTS,
  MEDALS, RIVAL, repStars,
} from './data.js';

// ---------- RNG ----------
export function makeRng(seed) {
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.state = () => a;
  return rng;
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
function weighted(rng, entries) { // [[item, w], ...]
  const total = entries.reduce((s, e) => s + e[1], 0);
  let r = rng() * total;
  for (const [item, w] of entries) { if ((r -= w) <= 0) return item; }
  return entries[entries.length - 1][0];
}
function gauss(rng) { return (rng() + rng() + rng() + rng() - 2) * 1.2247; } // ~N(0,1)

// ---------- New game ----------
export function newGame(seed = (Math.random() * 2 ** 31) | 0) {
  const s = {
    v: 1, seed, rngState: seed, day: 1,
    cash: START_CASH, rep: 0, buzz: 30,
    loc: 'suburbs', unlocked: ['suburbs'],
    flavors: [], upgrades: Object.fromEntries(Object.keys(UPGRADES).map((k) => [k, 0])),
    upgradeSpend: 0, helper: false,
    stock: { lemons: [], sugar: 0, ice: 0, cups: 0, flavor: Object.fromEntries(FLAVOR_IDS.map((f) => [f, 0])) },
    unitCost: { lemons: 0.4, sugar: 0.24, ice: 0.03, cups: 0.04 },
    plan: { L: 5, S: 4, ice: 3, flavor: null, price: 1.0, ads: 0 },
    trend: null, rival: null, rivalStreak: 0,
    contracts: { active: CONTRACTS.slice(0, ACTIVE_CONTRACTS).map((c) => c.id), next: ACTIVE_CONTRACTS, done: [] },
    stats: { totalCups: 0, flavorCups: 0, bestDayCups: 0, bestDayProfit: 0, totalRevenue: 0, loved: 0, buyers: 0 },
    history: [], seasonOver: false, today: null,
  };
  rollMorning(s);
  return s;
}

function rngOf(s) { const r = makeRng(s.rngState); return r; }
function saveRng(s, r) { s.rngState = r.state(); }

export const weekday = (day) => WEEKDAYS[(day - 1 + 5) % 7]; // day 1 = Saturday
export const isWeekend = (day) => ['Sat', 'Sun'].includes(weekday(day));

// ---------- Morning: weather, event, trend, rival ----------
export function rollMorning(s) {
  const r = rngOf(s);
  const prev = s.today;
  // seasonal temperature curve
  const base = 23 + 7 * Math.sin(Math.min(1, s.day / 20) * Math.PI / 2) + (s.day > SEASON_DAYS ? -2 : 0);
  const prevSky = prev ? prev.sky : 'sunny';
  const skyTable = {
    sunny: [['sunny', 55], ['partly', 28], ['cloudy', 11], ['rain', 5], ['storm', 1]],
    partly: [['sunny', 40], ['partly', 30], ['cloudy', 18], ['rain', 10], ['storm', 2]],
    cloudy: [['sunny', 25], ['partly', 30], ['cloudy', 25], ['rain', 16], ['storm', 4]],
    rain: [['sunny', 25], ['partly', 25], ['cloudy', 25], ['rain', 18], ['storm', 7]],
    storm: [['sunny', 30], ['partly', 30], ['cloudy', 25], ['rain', 15], ['storm', 0]],
  };
  const sky = s.day === 1 ? 'sunny' : weighted(r, skyTable[prevSky]);
  // event
  const events = EVENTS.filter((e) => (e.minDay || 0) <= s.day && (!e.loc || s.day >= 4));
  let event = s.day <= 2 ? EVENTS[0] : weighted(r, events.map((e) => [e, e.weight]));
  let temp = Math.round(base + SKIES[sky].tempShift + gauss(r) * 2.5 + (event.temp || 0));
  if (event.id === 'heatwave' && (sky === 'rain' || sky === 'storm')) event = EVENTS[0];
  // forecast (what the player sees): sky right ~80%, temp range
  const fSky = r() < 0.8 ? sky : pick(r, Object.keys(SKIES));
  const tErr = Math.round(gauss(r) * 1.5);
  const forecast = { sky: fSky, lo: temp + tErr - 2, hi: temp + tErr + 2 };
  // weekly trend
  if (!s.trend || s.day >= s.trend.until) {
    const pool = FLAVOR_IDS.filter((f) => !s.trend || f !== s.trend.flavor);
    s.trend = { flavor: pick(r, pool), until: s.day + 7 };
  }
  // rival
  if (s.day >= RIVAL.startDay) {
    if (!s.rival || s.day >= s.rival.moveDay) {
      const target = s.unlocked.length > 1 && r() < 0.7 ? s.loc : pick(r, s.unlocked);
      const lastPrice = s.history.length ? s.history[s.history.length - 1].price : 1.2;
      s.rival = {
        loc: target, moveDay: s.day + 4 + Math.floor(r() * 3),
        price: Math.max(0.8, Math.round(lastPrice * (0.82 + r() * 0.12) * 20) / 20),
        quality: RIVAL.quality + Math.min(0.25, s.day * 0.006),
      };
    }
  }
  s.today = { sky, temp, event, forecast, lemonMult: event.lemonPrice || 1, gift: 0 };
  // safety net: never let the player get stuck with no stock and no money
  if (cupsPossible(s) < 10 && s.cash < 12) {
    s.today.gift = round2(15 - s.cash > 0 ? 15 - s.cash : 0);
    s.cash = round2(s.cash + s.today.gift);
  }
  saveRng(s, r);
  return s.today;
}

// ---------- Shopping ----------
export const lemonCount = (s) => s.stock.lemons.reduce((n, b) => n + b.qty, 0);
export function packPrice(s, item, idx) {
  const [, price] = SUPPLIES[item].packs[idx];
  return Math.round(price * (item === 'lemons' ? s.today.lemonMult : 1) * 100) / 100;
}
export function buySupply(s, item, idx) {
  const qty = SUPPLIES[item].packs[idx][0];
  const price = packPrice(s, item, idx);
  if (s.cash < price) return false;
  s.cash = round2(s.cash - price);
  const have = item === 'lemons' ? lemonCount(s) : s.stock[item];
  s.unitCost[item] = (s.unitCost[item] * have + price) / (have + qty) || price / qty;
  if (item === 'lemons') s.stock.lemons.push({ qty, age: 0 });
  else s.stock[item] += qty;
  return true;
}
export function buyFlavorUnits(s, f, qty) {
  const price = round2(FLAVORS[f].unitPrice * qty);
  if (s.cash < price || !s.flavors.includes(f)) return false;
  s.cash = round2(s.cash - price); s.stock.flavor[f] += qty; return true;
}
export function unlockFlavor(s, f) {
  const fl = FLAVORS[f];
  if (s.flavors.includes(f) || s.rep < fl.unlockRep || s.cash < fl.cost) return false;
  s.cash = round2(s.cash - fl.cost); s.flavors.push(f); s.stock.flavor[f] += 10; return true;
}
export function upgradeCost(s, id) { const lv = UPGRADES[id].levels[s.upgrades[id]]; return lv ? lv.cost : null; }
export function buyUpgrade(s, id) {
  const cost = upgradeCost(s, id);
  if (cost == null || s.cash < cost) return false;
  s.cash = round2(s.cash - cost); s.upgrades[id]++; s.upgradeSpend += cost; return true;
}
export function canUnlockLoc(s, id) { const L = LOCATIONS[id]; return !s.unlocked.includes(id) && s.rep >= L.unlockRep && s.cash >= L.unlockCost; }
export function unlockLoc(s, id) {
  if (!canUnlockLoc(s, id)) return false;
  s.cash = round2(s.cash - LOCATIONS[id].unlockCost); s.unlocked.push(id); s.loc = id; return true;
}
export function moveTo(s, id) { if (!s.unlocked.includes(id)) return false; s.loc = id; return true; }

const round2 = (v) => Math.round(v * 100) / 100;
const upVal = (s, id, key, dflt) => { const lv = s.upgrades[id]; return lv ? UPGRADES[id].levels[lv - 1][key] : dflt; };

// Serve time (game minutes per cup) with current upgrades.
export function serveTime(s) {
  return BASE_SERVE_MIN * upVal(s, 'juicer', 'serve', 1) * upVal(s, 'register', 'serve', 1) * (s.helper ? HELPER_SERVE : 1);
}

// How many cups the current stock can make with the plan.
export function cupsPossible(s, plan = s.plan) {
  const pitchers = Math.min(Math.floor(lemonCount(s) / plan.L), Math.floor(s.stock.sugar / plan.S));
  return Math.min(pitchers * CUPS_PER_PITCHER, s.stock.cups);
}

export function idealIce(temp) { return clamp((temp - 14) / 3.5, 0, 7); }

// ---------- The day ----------
export function runDay(s, planIn = s.plan) {
  // can't afford fixed costs? drop the helper, then fall back to the free spot
  if (s.helper && s.cash < LOCATIONS[s.loc].rent + HELPER_WAGE) s.helper = false;
  if (s.cash < LOCATIONS[s.loc].rent) s.loc = 'suburbs';
  const fixedCost = LOCATIONS[s.loc].rent + (s.helper ? HELPER_WAGE : 0);
  const plan = { ...planIn, price: round2(clamp(planIn.price, 0.25, 9.95)), ads: Math.max(0, Math.min(planIn.ads || 0, s.cash - fixedCost)) };
  s.plan = { ...plan };
  const r = rngOf(s);
  const L = LOCATIONS[s.loc];
  const { sky, temp, event } = s.today;
  const evHere = !event.loc || event.loc === s.loc;
  const cashStart = s.cash;

  // fixed costs
  const rent = L.rent;
  const wage = s.helper ? HELPER_WAGE : 0;
  s.cash = round2(s.cash - rent - wage - plan.ads);

  // traffic
  const heat = clamp((temp - 12) / 20, 0, 1.1);
  const thirst = 0.55 + heat * 0.85 * (L.heat || 1) ** 0.5;
  const dayMult = isWeekend(s.day) ? L.weekend : L.weekday;
  let traffic = L.traffic * SKIES[sky].traffic * dayMult * thirst * (evHere && event.traffic ? event.traffic : 1);
  const passers = Math.max(5, Math.round(traffic * (0.9 + r() * 0.2)));

  // customer mix
  const mix = CUSTOMER_IDS.map((id) => [id, L.mix[id] * (evHere && event.boost && event.boost[id] ? event.boost[id] : 1)]);

  const signMult = upVal(s, 'sign', 'stop', 1);
  const adMult = 1 + 0.14 * Math.log2(1 + plan.ads / 5);
  const buzzMult = 0.6 + (s.buzz / 100) * 0.9;
  const standWtp = upVal(s, 'stand', 'wtp', 1);
  const parasol = s.upgrades.parasol && temp >= 25 ? UPGRADES.parasol.levels[0].patience : 0;
  const flavor = plan.flavor && s.flavors.includes(plan.flavor) ? plan.flavor : null;
  const trendOn = flavor && s.trend && s.trend.flavor === flavor;
  const sugarShift = evHere && event.sugarShift ? event.sugarShift : 0;
  const rivalHere = s.rival && s.rival.loc === s.loc;
  const serveBase = serveTime(s);
  const pitcherMin = 3 * upVal(s, 'juicer', 'serve', 1);

  // arrivals (lunch + afternoon bumps)
  const arrivals = [];
  for (let i = 0; i < passers; i++) {
    const u = r() < 0.5 ? (r() + r()) / 2 : (r() + r() + r()) / 3 * 0.6 + 0.35;
    arrivals.push({ t: Math.round(clamp(u, 0, 0.985) * DAY_LENGTH_MIN * 10) / 10, type: weighted(r, mix) });
  }
  arrivals.sort((a, b) => a.t - b.t);

  // stock working copies
  const lemons = s.stock.lemons.map((b) => ({ ...b })).sort((a, b) => b.age - a.age); // oldest first
  let sugar = s.stock.sugar, ice = s.stock.ice, cups = s.stock.cups, flav = flavor ? s.stock.flavor[flavor] : 0;
  let pitcher = 0, pitcherFlavored = false;
  let serverFree = 0;
  const queue = []; // serve times of people waiting
  let soldOut = false;
  const used = { lemons: 0, sugar: 0, ice: 0, cups: 0, flavor: 0 };

  const res = {
    day: s.day, loc: s.loc, sky, temp, eventId: event.id, price: plan.price, plan: { ...plan, flavor },
    passers, stopped: 0, bought: 0, loved: 0, ok: 0, meh: 0,
    lost: { pricey: 0, line: 0, soldout: 0, rival: 0 }, complaints: {},
    revenue: 0, flavorCups: 0, events: [], byType: Object.fromEntries(CUSTOMER_IDS.map((t) => [t, { seen: 0, bought: 0, loved: 0 }])),
  };

  const takeLemons = (n) => {
    if (lemons.reduce((a, b) => a + b.qty, 0) < n) return false;
    let need = n;
    for (const b of lemons) { const k = Math.min(b.qty, need); b.qty -= k; need -= k; if (!need) break; }
    return true;
  };

  let id = 0;
  for (const a of arrivals) {
    const C = CUSTOMERS[a.type];
    const ev = { id: id++, t: a.t, type: a.type, outcome: 'pass', thought: '', serveT: null, sat: null };
    res.byType[a.type].seen++;
    res.events.push(ev);
    // stop?
    const hotStop = a.type === 'jogger' ? 0.7 + heat * 0.7 : 1;
    const stopP = clamp(L.stop * signMult * adMult * buzzMult * hotStop * (evHere && event.stop ? event.stop : 1), 0, 0.95);
    if (r() >= stopP) continue;
    res.stopped++;
    // drop finished people from queue
    while (queue.length && queue[0] <= a.t) queue.shift();

    if (soldOut) { ev.outcome = 'soldout'; ev.thought = '😢 Sold out?!'; res.lost.soldout++; continue; }

    // willingness to pay
    const like = flavor ? FLAVORS[flavor].like[a.type] * C.flavorLove : 0;
    const wtp = C.budget * L.priceMult * (evHere && event.price ? event.price : 1)
      * (0.75 + s.rep / 150) * (1 + Math.max(0, temp - 24) * 0.025) * standWtp
      * (1 + Math.max(0, like) * 1.2) * (trendOn ? 1.15 : 1) * Math.exp(gauss(r) * 0.17);

    // rival
    if (rivalHere) {
      const myValue = wtp - plan.price + s.rep / 60;
      const rivalValue = wtp * (0.75 + s.rival.quality * 0.4) - s.rival.price;
      const pRival = 0.42 / (1 + Math.exp((myValue - rivalValue) * 2.2));
      if (r() < pRival) { ev.outcome = 'rival'; ev.thought = plan.price > s.rival.price ? '🥤 Fizz Co. is cheaper' : '🥤 Trying Fizz Co.'; res.lost.rival++; continue; }
    }
    if (plan.price > wtp) {
      ev.outcome = 'pricey'; ev.thought = plan.price > wtp * 1.4 ? '😱 Way too pricey!' : '💸 Pricey…';
      res.lost.pricey++; continue;
    }
    // line
    if (queue.length >= C.patience + parasol) { ev.outcome = 'line'; ev.thought = '⏳ Line\'s too long'; res.lost.line++; continue; }

    // stock: need a pitcher?
    let extra = 0;
    if (pitcher === 0) {
      if (sugar < plan.S || cups < 1 || !takeLemons(plan.L)) {
        soldOut = true; ev.outcome = 'soldout'; ev.thought = '😢 Sold out?!'; res.lost.soldout++; continue;
      }
      sugar -= plan.S; used.lemons += plan.L; used.sugar += plan.S;
      pitcher = CUPS_PER_PITCHER; extra = pitcherMin;
      pitcherFlavored = flavor && flav > 0;
      if (pitcherFlavored) { flav--; used.flavor++; }
    }
    if (cups < 1) { soldOut = true; ev.outcome = 'soldout'; ev.thought = '😢 Out of cups!'; res.lost.soldout++; continue; }
    const iceIn = Math.min(plan.ice, ice);
    ice -= iceIn; used.ice += iceIn; cups--; used.cups++; pitcher--;

    const start = Math.max(a.t, serverFree) + extra;
    const done = start + serveBase * (0.8 + r() * 0.4);
    serverFree = done;
    queue.push(done);
    ev.outcome = 'bought'; ev.serveT = Math.round(done * 10) / 10;

    // taste
    const iIdeal = idealIce(temp) + C.iceBias;
    const dl = plan.L - C.idealL, ds = plan.S - (C.idealS + sugarShift), di = iceIn - iIdeal;
    const penalty = (Math.abs(dl) * 0.085 + Math.abs(ds) * 0.085 + Math.abs(di) * 0.05) / C.tol;
    const flavorBonus = pitcherFlavored ? like + (trendOn ? 0.06 : 0) : 0;
    const value = clamp((wtp - plan.price) / wtp, 0, 0.4) * 0.35;
    const score = 1 - penalty + flavorBonus + value;
    const worst = [['sour', dl > 0 ? Math.abs(dl) * 0.085 : 0], ['weak', dl < 0 ? Math.abs(dl) * 0.085 : 0],
      ['sweet', ds > 0 ? Math.abs(ds) * 0.085 : 0], ['bland', ds < 0 ? Math.abs(ds) * 0.085 : 0],
      ['warm', di < 0 ? Math.abs(di) * 0.05 : 0], ['icy', di > 0 ? Math.abs(di) * 0.05 : 0]].sort((x, y) => y[1] - x[1])[0];
    const words = { sour: 'Too sour 😖', weak: 'Too watery 😕', sweet: 'Too sweet 🍬', bland: 'Needs sugar', warm: 'Needs ice 🥵', icy: 'Too icy 🥶' };
    if (score >= 0.8) {
      ev.sat = 'loved'; res.loved++; res.byType[a.type].loved++;
      ev.thought = pitcherFlavored && r() < 0.5 ? `${FLAVORS[flavor].icon} Love the ${FLAVORS[flavor].name.toLowerCase()}!` : pick(r, ['😋 Perfect!', '🤩 So good!', '💛 Best in town!', '😋 Yum!']);
    } else if (score >= 0.55) {
      ev.sat = 'ok'; res.ok++;
      ev.thought = worst[1] > 0.12 ? `🙂 Bit ${worst[0]}` : '🙂 Nice';
      if (worst[1] > 0.12) res.complaints[worst[0]] = (res.complaints[worst[0]] || 0) + 0.5;
    } else {
      ev.sat = 'meh'; res.meh++;
      ev.thought = words[worst[0]];
      res.complaints[worst[0]] = (res.complaints[worst[0]] || 0) + 1;
    }
    res.bought++; res.byType[a.type].bought++;
    res.revenue = round2(res.revenue + plan.price);
    if (pitcherFlavored) res.flavorCups++;
  }

  // apply stock
  s.stock.lemons = lemons.filter((b) => b.qty > 0);
  s.stock.sugar = sugar; s.stock.cups = cups;
  if (flavor) s.stock.flavor[flavor] = flav;
  // leftover pitcher is wasted; ice melts
  const keep = upVal(s, 'cooler', 'keep', 0);
  res.iceMelted = Math.round(ice * (1 - keep));
  s.stock.ice = Math.round(ice * keep);
  // lemons age & spoil
  let spoiled = 0;
  for (const b of s.stock.lemons) b.age++;
  s.stock.lemons = s.stock.lemons.filter((b) => { if (b.age >= SUPPLIES.lemons.life) { spoiled += b.qty; return false; } return true; });
  res.spoiled = spoiled;

  // money
  s.cash = round2(s.cash + res.revenue);
  const cogs = used.lemons * s.unitCost.lemons + used.sugar * s.unitCost.sugar + used.ice * s.unitCost.ice + used.cups * s.unitCost.cups
    + (flavor ? used.flavor * FLAVORS[flavor].unitPrice : 0);
  res.costs = { rent, wage, ads: plan.ads, ingredients: round2(cogs) };
  res.profit = round2(res.revenue - rent - wage - plan.ads - cogs);
  res.cashDelta = round2(s.cash - cashStart);

  // reputation & buzz
  const buyers = Math.max(1, res.bought);
  const satisfaction = (res.loved + res.ok * 0.5) / buyers;
  const repGain = (res.loved * 0.1 + res.ok * 0.03 - res.meh * 0.07 - res.lost.line * 0.01) * (1 - s.rep / 115);
  const repBefore = s.rep;
  s.rep = clamp(round2(s.rep + repGain), 0, 100);
  res.repDelta = round2(s.rep - repBefore);
  const score = 100 * (res.loved + res.ok * 0.5) / Math.max(1, res.bought + res.lost.pricey * 0.25 + res.lost.line * 0.6 + res.lost.soldout * 0.6);
  const buzzBefore = s.buzz;
  s.buzz = clamp(round2(s.buzz + (score - s.buzz) * 0.3 + Math.log2(1 + plan.ads / 10) * 2), 0, 100);
  res.buzzDelta = round2(s.buzz - buzzBefore);
  res.satisfaction = satisfaction;

  // rival comparison
  if (rivalHere) {
    res.rivalCups = res.lost.rival + Math.round(res.stopped * 0.12 + passers * 0.04);
    s.rivalStreak = res.bought > res.rivalCups ? s.rivalStreak + 1 : 0;
  } else res.rivalCups = null;

  // stats
  const st = s.stats;
  st.totalCups += res.bought; st.flavorCups += res.flavorCups; st.totalRevenue += res.revenue;
  st.bestDayCups = Math.max(st.bestDayCups, res.bought); st.bestDayProfit = Math.max(st.bestDayProfit, res.profit);
  st.loved += res.loved; st.buyers += res.bought;

  res.tips = makeTips(s, res);
  res.contractsDone = checkContracts(s, res);
  s.history.push({ day: res.day, loc: res.loc, cups: res.bought, profit: res.profit, revenue: res.revenue, price: plan.price, loved: res.loved, sky, temp });
  if (s.history.length > 60) s.history.shift();

  saveRng(s, r);
  s.day++;
  if (s.day > SEASON_DAYS && !s.seasonOver) { s.seasonOver = true; res.seasonEnd = seasonSummary(s); }
  rollMorning(s);
  return res;
}

function makeTips(s, res) {
  const tips = [];
  const lost = res.lost;
  const total = res.stopped || 1;
  const topComplaint = Object.entries(res.complaints).sort((a, b) => b[1] - a[1])[0];
  if (lost.soldout / total > 0.12) tips.push('You ran out of stock — buy more lemons, sugar and cups before opening.');
  if (lost.line / total > 0.12) tips.push('Lines got too long. A Power Juicer, Cash Register or a helper will serve faster.');
  if (lost.pricey / total > 0.3) tips.push('Many people found it pricey. Lower the price — or make it tastier, since reputation raises what people pay.');
  if (lost.pricey / total < 0.05 && res.bought > 15) tips.push('Almost nobody complained about price — you could probably charge more.');
  if (topComplaint && topComplaint[1] >= 3) {
    const fix = { sour: 'use fewer lemons', weak: 'use more lemons', sweet: 'use less sugar', bland: 'add more sugar', warm: 'add more ice', icy: 'use less ice' };
    tips.push(`Most common complaint: "${topComplaint[0]}" — try to ${fix[topComplaint[0]]}.`);
  }
  if (lost.rival / total > 0.15) tips.push('Fizz Co. is stealing customers. Beat them on price or on taste.');
  if (res.spoiled > 0) tips.push(`${res.spoiled} lemons spoiled overnight. Lemons last ${SUPPLIES.lemons.life} days — buy less at a time.`);
  if (res.stopped / Math.max(1, res.passers) < 0.25) tips.push('Few people stopped. A Signboard, ads, or happier customers (buzz) bring more in.');
  if (!tips.length) tips.push(res.loved / Math.max(1, res.bought) > 0.7 ? 'Customers love it! Keep it up and save for the next location.' : 'Steady day. Read the customer thoughts to fine-tune the recipe.');
  return tips.slice(0, 3);
}

// ---------- Contracts ----------
export function contractProgress(s, c, res) {
  switch (c.kind) {
    case 'totalCups': return s.stats.totalCups / c.target;
    case 'flavorCups': return s.stats.flavorCups / c.target;
    case 'dayCups': return s.stats.bestDayCups / c.target;
    case 'dayProfit': return s.stats.bestDayProfit / c.target;
    case 'unlock': return s.unlocked.includes(c.target) ? 1 : 0;
    case 'lovedPct': return res && res.bought >= 30 ? (res.loved / res.bought) / c.target : (s._bestLovedPct || 0) / c.target;
    case 'beatRival': return s.rivalStreak / c.target;
    default: return 0;
  }
}
function checkContracts(s, res) {
  if (res && res.bought >= 30) s._bestLovedPct = Math.max(s._bestLovedPct || 0, res.loved / res.bought);
  const done = [];
  for (const id of [...s.contracts.active]) {
    const c = CONTRACTS.find((x) => x.id === id);
    if (contractProgress(s, c, res) >= 1) {
      done.push(c); s.cash = round2(s.cash + c.reward); s.contracts.done.push(id);
      s.contracts.active = s.contracts.active.filter((x) => x !== id);
      if (s.contracts.next < CONTRACTS.length) s.contracts.active.push(CONTRACTS[s.contracts.next++].id);
    }
  }
  return done;
}
// Also call after unlocks (outside a day).
export function checkContractsNow(s) { return checkContracts(s, null); }

// ---------- Season ----------
export function netWorth(s) {
  const lemonVal = lemonCount(s) * s.unitCost.lemons;
  return round2(s.cash + s.upgradeSpend * 0.5 + (lemonVal + s.stock.sugar * s.unitCost.sugar + s.stock.cups * s.unitCost.cups) * 0.5
    + s.unlocked.reduce((a, id) => a + LOCATIONS[id].unlockCost * 0.5, 0));
}
export function seasonSummary(s) {
  const worth = netWorth(s);
  const medal = MEDALS.find((m) => worth >= m.worth) || null;
  return { worth, medal, stars: repStars(s.rep), cups: s.stats.totalCups, contracts: s.contracts.done.length, lovedPct: s.stats.loved / Math.max(1, s.stats.buyers) };
}

export { repStars };
