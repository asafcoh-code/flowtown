// OWNER: worker "systems". Implement. Keep exported signatures EXACTLY.
import type { Destination, GameMode, GameState, House, Settings, ThemeId } from '../types';

export interface SaveInfo { slot: string; name: string; savedAt: number; deliveries: number; theme: string; mode: string; }
export const AUTOSAVE_SLOT = 'autosave';

const SAVE_PREFIX = 'flowtown5.save.';
const META_PREFIX = 'flowtown5.meta.';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function isObj(v: unknown): v is Loose {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function num(v: unknown, fallback: number): number {
  return isNum(v) ? v : fallback;
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback;
}

function makeInfo(state: GameState | Loose, slot: string, savedAt: number): SaveInfo {
  return {
    slot,
    name: str(state.name, 'City'),
    savedAt,
    deliveries: num(state.stats?.deliveries, 0),
    theme: str(state.theme, ''),
    mode: str(state.settings?.gameMode, 'endless'),
  };
}

export function saveGame(state: GameState, slot: string): boolean {
  try {
    const ls = storage();
    if (!ls) return false;
    // copy, do not mutate the live state
    const heat = state.stats.heat.map((h) => Math.round(h * 100) / 100);
    const copy: GameState = { ...state, stats: { ...state.stats, heat } };
    const meta = makeInfo(state, slot, Date.now());
    const json = JSON.stringify({ meta, state: copy });
    ls.setItem(SAVE_PREFIX + slot, json); // throws on quota; old save stays intact
    ls.setItem(META_PREFIX + slot, JSON.stringify(meta));
    return true;
  } catch {
    return false;
  }
}

/** Validates and repairs a parsed GameState. Returns null if unusable. */
function repairState(s: Loose): GameState | null {
  if (s.version !== 5 || !s.bounds) return null;

  const t = s.terrain;
  if (!isObj(t) || !isNum(t.width) || !isNum(t.height)) return null;
  const n = t.width * t.height;
  if (!Array.isArray(t.tiles) || t.tiles.length !== n) return null;

  if (!isObj(s.roads) || !Array.isArray(s.roads.edges)) return null;
  if (!Array.isArray(s.houses) || !Array.isArray(s.destinations) || !Array.isArray(s.cars)) return null;
  if (!isObj(s.inventory) || !isObj(s.growth)) return null;

  const theme = str(s.theme, 'meadow') as ThemeId;

  const st: Loose = isObj(s.stats) ? s.stats : {};
  const stats = {
    deliveries: num(st.deliveries, 0),
    avgTrip: num(st.avgTrip, 0),
    efficiency: num(st.efficiency, 100),
    bestEfficiency: num(st.bestEfficiency, 100),
    history: Array.isArray(st.history) ? st.history : [],
    throughputHistory: Array.isArray(st.throughputHistory) ? st.throughputHistory : [],
    heat: Array.isArray(st.heat) && st.heat.length === n ? st.heat : new Array<number>(n).fill(0),
  };

  const se: Loose = isObj(s.settings) ? s.settings : {};
  const settings: Settings = {
    growthEnabled: typeof se.growthEnabled === 'boolean' ? se.growthEnabled : true,
    growthRate: isNum(se.growthRate) ? se.growthRate : 1,
    unlimited: typeof se.unlimited === 'boolean' ? se.unlimited : false,
    gameMode: (se.gameMode === 'classic' ? 'classic' : 'endless') as GameMode,
  };

  const tm: Loose = isObj(s.time) ? s.time : {};
  const time = {
    t: num(tm.t, 0),
    speed: (tm.speed === 1 || tm.speed === 2 || tm.speed === 4 ? tm.speed : 1) as 1 | 2 | 4,
  };

  // nextId: use the saved value, or derive one above every existing id
  let nextId = isNum(s.nextId) ? s.nextId : 0;
  if (!isNum(s.nextId)) {
    let maxId = 0;
    for (const list of [s.houses, s.destinations, s.roads.edges]) {
      for (const e of list) if (isObj(e) && isNum(e.id)) maxId = Math.max(maxId, e.id);
    }
    nextId = maxId + 1;
  }

  const state: GameState = {
    version: 5,
    bounds: s.bounds as GameState['bounds'],
    name: str(s.name, 'City'),
    seed: num(s.seed, 1),
    theme,
    terrain: { width: t.width, height: t.height, tiles: t.tiles },
    roads: {
      edges: (s.roads.edges as GameState['roads']['edges']).filter((e) => !e.removing),
      specials: isObj(s.roads.specials) ? Object.fromEntries(Object.entries(s.roads.specials).filter(([, v]) => v === 'roundabout')) as Record<string, 'roundabout'> : {},
      rev: num(s.roads.rev, 1) + 1, // bump so caches rebuild
    },
    houses: s.houses as House[],
    destinations: (s.destinations as Destination[]).map((d) => ({ ...d, assigned: 0, overflowTime: 0, rate: num(d.rate, 0) })),
    cars: [], // cars are transient
    inventory: s.inventory as GameState['inventory'],
    stats,
    growth: {
      ...(s.growth as GameState['growth']),
      age: num(s.growth.age, 0), ticks: num(s.growth.ticks, 0), lastMallTick: num(s.growth.lastMallTick, 0),
      plan: isObj(s.growth.plan) ? (s.growth.plan as GameState['growth']['plan']) : null,
    },
    time,
    settings,
    nextId,
    pendingUpgrade: s.pendingUpgrade ?? null,
    gameOver: isObj(s.gameOver) ? (s.gameOver as GameState['gameOver']) : null,
    hoods: Array.isArray(s.hoods) ? (s.hoods as GameState['hoods']) : [null, null, null, null, null],
  };
  return state;
}

export function loadGame(slot: string): GameState | null {
  try {
    const ls = storage();
    if (!ls) return null;
    const raw = ls.getItem(SAVE_PREFIX + slot);
    if (!raw) return null;
    const file: unknown = JSON.parse(raw);
    if (!isObj(file) || !isObj(file.state)) return null;
    return repairState(file.state);
  } catch {
    return null;
  }
}

function readMeta(ls: Storage, slot: string): SaveInfo | null {
  try {
    const rawMeta = ls.getItem(META_PREFIX + slot);
    if (rawMeta) {
      const m: unknown = JSON.parse(rawMeta);
      if (isObj(m)) return toInfo(m, slot);
    }
    // fallback: no cheap meta, parse the full save
    const raw = ls.getItem(SAVE_PREFIX + slot);
    if (!raw) return null;
    const file: unknown = JSON.parse(raw);
    if (!isObj(file)) return null;
    if (isObj(file.meta)) return toInfo(file.meta, slot);
    if (isObj(file.state)) return makeInfo(file.state, slot, 0);
    return null;
  } catch {
    return null;
  }
}

function toInfo(m: Loose, slot: string): SaveInfo {
  return {
    slot,
    name: str(m.name, 'City'),
    savedAt: num(m.savedAt, 0),
    deliveries: num(m.deliveries, 0),
    theme: str(m.theme, ''),
    mode: str(m.mode, 'normal'),
  };
}

export function listSaves(): SaveInfo[] {
  const ls = storage();
  if (!ls) return [];
  const out: SaveInfo[] = [];
  try {
    const slots: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith(SAVE_PREFIX)) slots.push(k.slice(SAVE_PREFIX.length));
    }
    for (const slot of slots) {
      const info = readMeta(ls, slot);
      if (info) out.push(info);
    }
  } catch {
    // ignore storage errors, return what we have
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

export function deleteSave(slot: string): void {
  try {
    const ls = storage();
    if (!ls) return;
    ls.removeItem(SAVE_PREFIX + slot);
    ls.removeItem(META_PREFIX + slot);
  } catch {
    // ignore
  }
}
