// Lemon Lane fuzz test: random "monkey" and "all-in spender" players over many seeds.
// Collects invariant failures (never throws on first) and prints a summary.
// Run: node sim/fuzz.mjs   (from the LemonLane folder)

import {
  newGame, runDay, buySupply, buyFlavorUnits, unlockFlavor, buyUpgrade,
  unlockLoc, moveTo, cupsPossible, lemonCount, packPrice, makeRng,
} from '../js/sim.js';
import { SUPPLIES, FLAVOR_IDS, UPGRADE_IDS, LOCATION_IDS } from '../js/data.js';

const SEEDS = 300;
const DAYS = 45;
const MAX_EXAMPLES = 3;

const failures = new Map(); // invariant -> { count, examples[] }
let totalFailures = 0;
let daysSimulated = 0;
let actionsDone = 0;
let maxStuck = { streak: 0, seed: null, endDay: null };
let totalGifts = 0;
let maxNoCupsStreak = { streak: 0, seed: null, endDay: null };

function fail(invariant, where, detail) {
  totalFailures++;
  let e = failures.get(invariant);
  if (!e) { e = { count: 0, examples: [] }; failures.set(invariant, e); }
  e.count++;
  if (e.examples.length < MAX_EXAMPLES) e.examples.push(`${where}: ${detail}`);
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const errText = (e) => String((e && e.stack) || e).split('\n').slice(0, 2).join(' | ');

// Run an engine action; on exception record it and rethrow a marked error to abort the seed.
function act(where, fn) {
  try {
    return fn();
  } catch (e) {
    fail('exception', where, errText(e));
    const marked = new Error('aborted');
    marked.recorded = true;
    throw marked;
  }
}

function isCount(v) { return Number.isInteger(v) && v >= 0; }

// Per-action / per-day state invariants.
function checkState(s, where) {
  if (typeof s.cash !== 'number' || !Number.isFinite(s.cash)) fail('cash_finite_nonneg', where, `cash=${s.cash}`);
  else if (s.cash < -0.01) fail('cash_finite_nonneg', where, `cash=${s.cash} (negative)`);

  const stock = { lemons: lemonCount(s), sugar: s.stock.sugar, ice: s.stock.ice, cups: s.stock.cups };
  for (const f of FLAVOR_IDS) stock[`flavor.${f}`] = s.stock.flavor[f];
  for (const [k, v] of Object.entries(stock)) {
    if (!isCount(v)) fail('stock_int_nonneg', where, `${k}=${v}`);
  }
  for (const k of ['rep', 'buzz']) {
    const v = s[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) fail(`${k}_range_0_100`, where, `${k}=${v}`);
  }
}

// Recursively find NaN / non-finite numbers in an object.
function findNonFinite(v, path, out) {
  if (typeof v === 'number') { if (!Number.isFinite(v)) out.push(`${path}=${v}`); return; }
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) findNonFinite(v[k], `${path}.${k}`, out);
  }
}

function checkResult(res, dayBefore, dayAfter, where) {
  const lostSum = res.lost.pricey + res.lost.line + res.lost.soldout + res.lost.rival;
  if (res.bought !== res.loved + res.ok + res.meh) {
    fail('bought_eq_loved_ok_meh', where, `bought=${res.bought} loved=${res.loved} ok=${res.ok} meh=${res.meh}`);
  }
  const nonPass = res.events.filter((e) => e.outcome !== 'pass').length;
  if (res.stopped !== nonPass) {
    fail('stopped_eq_nonpass_events', where, `stopped=${res.stopped} nonPassEvents=${nonPass}`);
  }
  if (res.stopped !== res.bought + lostSum) {
    fail('stopped_eq_bought_plus_lost', where, `stopped=${res.stopped} bought=${res.bought} lost=${lostSum} (${JSON.stringify(res.lost)})`);
  }
  const boughtEvents = res.events.filter((e) => e.outcome === 'bought').length;
  if (boughtEvents !== res.bought) {
    fail('bought_eq_bought_events', where, `bought=${res.bought} boughtEvents=${boughtEvents}`);
  }
  if (Math.abs(res.revenue - res.bought * res.price) > 0.05) {
    fail('revenue_eq_bought_times_price', where, `revenue=${res.revenue} bought=${res.bought} price=${res.price}`);
  }
  for (let i = 1; i < res.events.length; i++) {
    if (res.events[i].t < res.events[i - 1].t) {
      fail('events_sorted_by_t', where, `event ${i} t=${res.events[i].t} < prev t=${res.events[i - 1].t}`);
      break;
    }
  }
  for (const e of res.events) {
    if (e.outcome === 'bought' && (e.serveT === null || e.serveT === undefined || e.serveT < e.t)) {
      fail('bought_serveT_ge_t', where, `event id=${e.id} t=${e.t} serveT=${e.serveT}`);
      break;
    }
  }
  const bad = [];
  findNonFinite(res, 'res', bad);
  if (bad.length) fail('no_nan_in_result', where, bad.slice(0, 3).join(', '));
  if (dayAfter !== dayBefore + 1) fail('day_increments_by_1', where, `day ${dayBefore} -> ${dayAfter}`);
}

// ---------- Plans ----------
function randomPlan(rng) {
  const flavorOpts = [null, ...FLAVOR_IDS];
  return {
    L: 1 + Math.floor(rng() * 10),
    S: 1 + Math.floor(rng() * 10),
    ice: Math.floor(rng() * 9),
    flavor: pick(rng, flavorOpts),
    price: 0.05 + rng() * 11.95,
    ads: Math.floor(rng() * 101),
  };
}

// ---------- Players ----------
// Random monkey: 0-8 random actions this morning.
function monkeyActions(s, rng, where) {
  const n = Math.floor(rng() * 9);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(rng() * 7);
    let label;
    let fn;
    switch (a) {
      case 0: {
        const item = pick(rng, ['lemons', 'sugar', 'ice', 'cups']);
        const idx = Math.floor(rng() * 3);
        label = `buySupply(${item},${idx})`;
        fn = () => buySupply(s, item, idx);
        break;
      }
      case 1: {
        const f = pick(rng, FLAVOR_IDS);
        const qty = 1 + Math.floor(rng() * 30);
        label = `buyFlavorUnits(${f},${qty})`;
        fn = () => buyFlavorUnits(s, f, qty);
        break;
      }
      case 2: {
        const f = pick(rng, FLAVOR_IDS);
        label = `unlockFlavor(${f})`;
        fn = () => unlockFlavor(s, f);
        break;
      }
      case 3: {
        const u = pick(rng, UPGRADE_IDS);
        label = `buyUpgrade(${u})`;
        fn = () => buyUpgrade(s, u);
        break;
      }
      case 4: {
        const l = pick(rng, LOCATION_IDS);
        label = `unlockLoc(${l})`;
        fn = () => unlockLoc(s, l);
        break;
      }
      case 5: {
        const l = pick(rng, LOCATION_IDS);
        label = `moveTo(${l})`;
        fn = () => moveTo(s, l);
        break;
      }
      default:
        label = 'toggleHelper';
        fn = () => { s.helper = !s.helper; };
    }
    actionsDone++;
    const w = `${where} after ${label}`;
    act(w, fn);
    checkState(s, w);
  }
}

// All-in spender: spend all cash on upgrades, buy nothing else.
function spenderActions(s, where) {
  let progress = true;
  while (progress) {
    progress = false;
    for (const u of UPGRADE_IDS) {
      while (act(`${where} buyUpgrade(${u})`, () => buyUpgrade(s, u))) {
        progress = true;
        actionsDone++;
        checkState(s, `${where} after buyUpgrade(${u})`);
      }
    }
  }
}

// ---------- Main loop ----------
const t0 = Date.now();

for (let seed = 1; seed <= SEEDS; seed++) {
  const spender = seed % 10 === 0;
  const rng = makeRng(seed * 7919 + 13);
  let s = null;
  let stuckStreak = 0;
  let noCupsStreak = 0;
  let gifts = 0;
  try {
    s = act(`seed=${seed} newGame`, () => newGame(seed));
    checkState(s, `seed=${seed} day=${s.day} newGame`);

    for (let d = 1; d <= DAYS; d++) {
      const dayBefore = s.day;
      const where = `seed=${seed} day=${dayBefore}`;

      // Morning stuck check (after the engine's morning roll and gift).
      const minCost = packPrice(s, 'lemons', 0) + SUPPLIES.sugar.packs[0][1] + SUPPLIES.cups.packs[0][1];
      const noCups = cupsPossible(s, s.plan) === 0;
      if (noCups && s.cash < minCost) stuckStreak++; else stuckStreak = 0;
      if (stuckStreak > maxStuck.streak) maxStuck = { streak: stuckStreak, seed, endDay: dayBefore };
      if (noCups) noCupsStreak++; else noCupsStreak = 0;
      if (noCupsStreak > maxNoCupsStreak.streak) maxNoCupsStreak = { streak: noCupsStreak, seed, endDay: dayBefore };

      // Morning actions.
      if (spender) spenderActions(s, where);
      else monkeyActions(s, rng, where);

      // Build plan and play the day.
      const plan = randomPlan(rng);

      if (dayBefore === 15) {
        // Serialization round-trip, and the copy must still be playable.
        const copyWhere = `${where} json`;
        let copy = null;
        try {
          copy = JSON.parse(JSON.stringify(s));
        } catch (e) {
          fail('json_roundtrip', copyWhere, errText(e));
        }
        if (copy) {
          try {
            runDay(copy, { ...plan });
          } catch (e) {
            fail('json_copy_can_continue', copyWhere, errText(e));
          }
        }
      }

      const res = act(`${where} runDay`, () => runDay(s, { ...plan }));
      daysSimulated++;
      if (s.today && s.today.gift > 0) gifts++; // gift granted in the next morning's roll
      checkResult(res, dayBefore, s.day, where);
      checkState(s, `${where} after runDay`);
    }
  } catch (e) {
    if (!e || !e.recorded) fail('exception', `seed=${seed}`, errText(e));
  }
  totalGifts += gifts;
}

const elapsed = ((Date.now() - t0) / 1000).toFixed(2);

// ---------- Summary ----------
console.log('=== Lemon Lane fuzz summary ===');
console.log(`seeds run: ${SEEDS} (spender policy on seeds divisible by 10: ${SEEDS / 10})`);
console.log(`days simulated: ${daysSimulated} (target ${SEEDS * DAYS})`);
console.log(`player actions performed: ${actionsDone}`);
console.log(`safety-net gifts received (morning): ${totalGifts}`);
console.log(`total failures: ${totalFailures}`);
if (failures.size) {
  console.log('failures by invariant:');
  for (const [name, e] of failures) {
    console.log(`  ${name}: ${e.count}`);
    for (const ex of e.examples) console.log(`      - ${ex}`);
  }
} else {
  console.log('failures by invariant: none');
}
console.log(`max stuck streak (cupsPossible==0 AND cash < cheapest lemons+sugar+cups total): ${maxStuck.streak} days` +
  (maxStuck.seed !== null && maxStuck.streak > 0 ? ` (seed ${maxStuck.seed}, ending day ${maxStuck.endDay})` : ''));
console.log(`info: max streak of mornings with cupsPossible==0 regardless of cash: ${maxNoCupsStreak.streak} days` +
  (maxNoCupsStreak.seed !== null && maxNoCupsStreak.streak > 0 ? ` (seed ${maxNoCupsStreak.seed}, ending day ${maxNoCupsStreak.endDay})` : ''));
console.log(`runtime: ${elapsed}s`);

process.exitCode = totalFailures > 0 ? 1 : 0;
