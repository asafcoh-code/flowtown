// Lemon Lane — static game data. Pure data, no DOM.

export const DAY_START_MIN = 9 * 60;   // 9:00
export const DAY_LENGTH_MIN = 540;     // until 18:00
export const CUPS_PER_PITCHER = 10;
export const SEASON_DAYS = 30;
export const START_CASH = 25;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Customer types. ideal = per-pitcher lemons / sugar, iceBias = cubes added to temperature-ideal.
export const CUSTOMERS = {
  kid:     { name: 'Kid',          emoji: '🧒', idealL: 4, idealS: 6, iceBias: 0,  tol: 1.0, budget: 1.60, patience: 4, flavorLove: 0.6 },
  jogger:  { name: 'Jogger',       emoji: '🏃', idealL: 5, idealS: 3, iceBias: 1,  tol: 0.9, budget: 2.00, patience: 3, flavorLove: 0.3 },
  office:  { name: 'Office worker',emoji: '💼', idealL: 5, idealS: 4, iceBias: 0,  tol: 0.9, budget: 3.10, patience: 2, flavorLove: 0.4 },
  tourist: { name: 'Tourist',      emoji: '📷', idealL: 5, idealS: 4, iceBias: 0,  tol: 1.1, budget: 2.70, patience: 5, flavorLove: 1.0 },
  foodie:  { name: 'Foodie',       emoji: '🎩', idealL: 7, idealS: 3, iceBias: -1, tol: 0.6, budget: 4.10, patience: 4, flavorLove: 0.9 },
};
export const CUSTOMER_IDS = Object.keys(CUSTOMERS);

// Locations. mix = share of passers per type. traffic = passers on a mild normal day.
export const LOCATIONS = {
  suburbs:  { name: 'Maple Suburbs', short: 'Suburbs',  traffic: 90,  stop: 0.42, priceMult: 0.90, rent: 0,  unlockRep: 0,  unlockCost: 0,
              mix: { kid: 0.40, jogger: 0.25, office: 0.20, tourist: 0.05, foodie: 0.10 }, weekend: 1.2, weekday: 1.0 },
  park:     { name: 'Willow Park',   short: 'Park',     traffic: 140, stop: 0.40, priceMult: 1.00, rent: 10, unlockRep: 8,  unlockCost: 90,
              mix: { kid: 0.30, jogger: 0.35, office: 0.10, tourist: 0.15, foodie: 0.10 }, weekend: 1.35, weekday: 0.95 },
  beach:    { name: 'Sunny Beach',   short: 'Beach',    traffic: 190, stop: 0.38, priceMult: 1.20, rent: 25, unlockRep: 22, unlockCost: 320,
              mix: { kid: 0.25, jogger: 0.20, office: 0.05, tourist: 0.35, foodie: 0.15 }, weekend: 1.35, weekday: 0.9, heat: 1.5 },
  downtown: { name: 'Downtown',      short: 'Downtown', traffic: 250, stop: 0.33, priceMult: 1.45, rent: 55, unlockRep: 40, unlockCost: 750,
              mix: { kid: 0.05, jogger: 0.10, office: 0.50, tourist: 0.15, foodie: 0.20 }, weekend: 0.65, weekday: 1.2 },
  fest:     { name: 'Summer Fest',   short: 'Fest',     traffic: 330, stop: 0.36, priceMult: 1.70, rent: 95, unlockRep: 60, unlockCost: 1300,
              mix: { kid: 0.20, jogger: 0.10, office: 0.10, tourist: 0.35, foodie: 0.25 }, weekend: 1.3, weekday: 1.0 },
};
export const LOCATION_IDS = Object.keys(LOCATIONS);

// Sky states: traffic multiplier, temp shift.
export const SKIES = {
  sunny:  { name: 'Sunny',   icon: '☀️', traffic: 1.0,  tempShift: 2 },
  partly: { name: 'Partly cloudy', icon: '⛅', traffic: 0.92, tempShift: 0 },
  cloudy: { name: 'Cloudy',  icon: '☁️', traffic: 0.8,  tempShift: -2 },
  rain:   { name: 'Rain',    icon: '🌧️', traffic: 0.45, tempShift: -4 },
  storm:  { name: 'Storm',   icon: '⛈️', traffic: 0.2,  tempShift: -5 },
};

// Supplies: packs with bulk discount. Lemons spoil after `life` days (null = never).
export const SUPPLIES = {
  lemons: { name: 'Lemons', icon: '🍋', life: 4,    packs: [[12, 4.80], [48, 16.80], [144, 43.20]] },
  sugar:  { name: 'Sugar',  icon: '🧂', life: null, packs: [[10, 2.40], [40, 8.00], [120, 21.60]], unit: 'cups' },
  ice:    { name: 'Ice',    icon: '🧊', life: 0,    packs: [[50, 1.50], [200, 5.00], [600, 12.60]], unit: 'cubes' },
  cups:   { name: 'Cups',   icon: '🥤', life: null, packs: [[25, 1.00], [100, 3.50], [300, 9.00]] },
};

// Flavours: one unit per pitcher. like = per-type taste bonus (0..0.25).
export const FLAVORS = {
  mint:       { name: 'Mint',          icon: '🌿', unlockRep: 6,  cost: 40,  unitPrice: 0.60, like: { kid: 0.02, jogger: 0.14, office: 0.10, tourist: 0.12, foodie: 0.10 } },
  strawberry: { name: 'Strawberry',    icon: '🍓', unlockRep: 15, cost: 90,  unitPrice: 0.90, like: { kid: 0.22, jogger: 0.06, office: 0.06, tourist: 0.14, foodie: 0.08 } },
  ginger:     { name: 'Ginger',        icon: '🫚', unlockRep: 28, cost: 160, unitPrice: 0.80, like: { kid: -0.10, jogger: 0.12, office: 0.14, tourist: 0.10, foodie: 0.20 } },
  lavender:   { name: 'Honey-Lavender',icon: '🪻', unlockRep: 42, cost: 260, unitPrice: 1.30, like: { kid: 0.02, jogger: 0.04, office: 0.12, tourist: 0.18, foodie: 0.26 } },
  peach:      { name: 'Peach Iced Tea',icon: '🍑', unlockRep: 55, cost: 380, unitPrice: 1.10, like: { kid: 0.14, jogger: 0.12, office: 0.16, tourist: 0.18, foodie: 0.14 } },
};
export const FLAVOR_IDS = Object.keys(FLAVORS);

// Upgrades. levels[i] = {cost, ...effect}.
export const UPGRADES = {
  juicer:   { name: 'Power Juicer',  icon: '⚙️', desc: 'Squeeze faster — serve customers quicker.',
              levels: [{ cost: 55, serve: 0.80 }, { cost: 220, serve: 0.62 }] },
  register: { name: 'Cash Register', icon: '🧾', desc: 'Quick change — shorter lines.',
              levels: [{ cost: 85, serve: 0.85 }] },
  cooler:   { name: 'Ice Cooler',    icon: '❄️', desc: 'Keeps leftover ice overnight.',
              levels: [{ cost: 70, keep: 0.5 }, { cost: 210, keep: 0.9 }] },
  parasol:  { name: 'Big Parasol',   icon: '⛱️', desc: 'Shade keeps people patient on hot days.',
              levels: [{ cost: 45, patience: 2 }] },
  sign:     { name: 'Signboard',     icon: '🪧', desc: 'More passers stop to look.',
              levels: [{ cost: 65, stop: 1.15 }, { cost: 240, stop: 1.32 }] },
  stand:    { name: 'Stand Makeover',icon: '🎨', desc: 'A gorgeous stand — people expect (and pay) more.',
              levels: [{ cost: 150, wtp: 1.08 }, { cost: 450, wtp: 1.16 }] },
};
export const UPGRADE_IDS = Object.keys(UPGRADES);
export const HELPER_WAGE = 30;      // per day
export const HELPER_SERVE = 0.55;   // serve-time multiplier
export const BASE_SERVE_MIN = 3.6;  // game minutes per cup

// Newspaper events. weight = random weight, minDay = earliest day.
export const EVENTS = [
  { id: 'none',      weight: 30, headline: 'A quiet day in town.', body: 'Nothing special in the papers today.' },
  { id: 'heatwave',  weight: 6, minDay: 3, headline: 'HEATWAVE ROLLS IN!', body: 'Temperatures soar — everyone is thirsty.', temp: 6 },
  { id: 'marathon',  weight: 4, minDay: 4, loc: 'park', headline: 'CITY MARATHON IN WILLOW PARK', body: 'Thousands of thirsty joggers expected at the Park.', boost: { jogger: 3 }, traffic: 1.4 },
  { id: 'tourbus',   weight: 4, minDay: 6, loc: 'beach', headline: 'TOUR BUSES HEAD TO THE BEACH', body: 'Tourists flood Sunny Beach today.', boost: { tourist: 2.5 }, traffic: 1.3 },
  { id: 'schoolout', weight: 4, minDay: 2, loc: 'suburbs', headline: "SCHOOL'S OUT EARLY!", body: 'Kids everywhere in the Suburbs.', boost: { kid: 2.5 }, traffic: 1.25 },
  { id: 'conference',weight: 3, minDay: 12, loc: 'downtown', headline: 'BIG CONFERENCE DOWNTOWN', body: 'Busy office crowds with fat wallets.', boost: { office: 2 }, traffic: 1.3, price: 1.15 },
  { id: 'critic',    weight: 3, minDay: 10, headline: 'FOOD CRITIC IN TOWN', body: 'Foodies are out hunting for the best lemonade.', boost: { foodie: 2.5 } },
  { id: 'shortage',  weight: 3, minDay: 5, headline: 'LEMON SHORTAGE!', body: 'Lemon prices jump 70% today.', lemonPrice: 1.7 },
  { id: 'sale',      weight: 3, minDay: 3, headline: 'FARMERS MARKET SALE', body: 'Lemons 30% off today only.', lemonPrice: 0.7 },
  { id: 'healthy',   weight: 2, minDay: 8, headline: 'DOCTORS WARN: TOO MUCH SUGAR', body: 'People prefer less-sweet drinks today.', sugarShift: -1.5 },
  { id: 'concert',   weight: 3, minDay: 15, loc: 'fest', headline: 'HEADLINER PLAYS SUMMER FEST', body: 'Huge crowds at the Fest tonight.', traffic: 1.6 },
  { id: 'viral',     weight: 2, minDay: 7, headline: 'YOUR STAND GOES VIRAL!', body: 'A video of your stand is everywhere. More people stop by.', stop: 1.3 },
];

// Summer contracts: goals with rewards. check(stats, state) evaluated after each day.
export const CONTRACTS = [
  { id: 'first100',  text: 'Sell 100 cups in total',            reward: 30,  kind: 'totalCups', target: 100 },
  { id: 'park',      text: 'Open at Willow Park',               reward: 40,  kind: 'unlock', target: 'park' },
  { id: 'day60',     text: 'Sell 60 cups in a single day',      reward: 60,  kind: 'dayCups', target: 60 },
  { id: 'flavor',    text: 'Sell 50 flavoured cups',            reward: 60,  kind: 'flavorCups', target: 50 },
  { id: 'beach',     text: 'Open at Sunny Beach',               reward: 80,  kind: 'unlock', target: 'beach' },
  { id: 'loved90',   text: 'Have 90% of buyers love it (30+ cups)', reward: 100, kind: 'lovedPct', target: 0.9 },
  { id: 'profit300', text: 'Make $300 profit in one day',       reward: 150, kind: 'dayProfit', target: 300 },
  { id: 'downtown',  text: 'Open Downtown',                     reward: 150, kind: 'unlock', target: 'downtown' },
  { id: 'rival',     text: 'Outsell Fizz Co. 3 days in a row',  reward: 200, kind: 'beatRival', target: 3 },
  { id: 'cups2000',  text: 'Sell 2,000 cups in total',          reward: 250, kind: 'totalCups', target: 2000 },
  { id: 'fest',      text: 'Open at Summer Fest',               reward: 300, kind: 'unlock', target: 'fest' },
  { id: 'profit1k',  text: 'Make $1,000 profit in one day',     reward: 400, kind: 'dayProfit', target: 1000 },
];
export const ACTIVE_CONTRACTS = 3;

// Medal thresholds on net worth (cash + upgrade value counted at 50%) at end of day 30.
export const MEDALS = [
  { id: 'gold',   name: 'Golden Lemon', icon: '🥇', worth: 9000 },
  { id: 'silver', name: 'Silver Lemon', icon: '🥈', worth: 4500 },
  { id: 'bronze', name: 'Bronze Lemon', icon: '🥉', worth: 1800 },
];

export const RIVAL = { name: 'Fizz Co.', startDay: 10, quality: 0.6 };

// Reputation: 0..100 points, 5 stars.
export const STAR_REP = [0, 8, 22, 40, 60, 80];
export const repStars = (rep) => STAR_REP.filter((r) => rep >= r).length - 1;
