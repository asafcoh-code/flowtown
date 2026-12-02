// FLOWTOWN — tuning constants and palette. Orchestrator-owned.
import type { Inventory, ThemeId } from './types';

export const MAP_W = 56;
export const MAP_H = 32;          // v5.1: the map never grows past 56 x 32

// ---- simulation ----
export const CAR_SPEED = 1.8;          // tiles/sec cruise on road (v4: slower so road length clearly matters)
export const MOTORWAY_MULT = 2.4;      // speed multiplier on motorway edges
export const BRIDGE_MULT = 0.85;
export const TURN_SPEED_MULT = 0.65;   // cars slow to this fraction of cruise through sharp turns
export const CAR_ACCEL = 2.6;          // tiles/sec^2 (gentle, realistic acceleration)
export const CAR_BRAKE = 7;            // tiles/sec^2 braking
export const CAR_GAP = 0.5;            // min bumper-to-bumper-ish spacing on same directed segment (tiles)
export const VARIANT_SPEED = [1, 1, 0.88] as const;   // hatch, sedan, van
export const VARIANT_WEIGHTS = [0.55, 0.33, 0.12] as const;
export const DEST_STOP_SEC = 1.4;      // time a car occupies an unloading bay at a mall door
export const CARS_PER_HOUSE = 2;       // v4: every house owns exactly 2 cars (shown as 2 dots on the house)
export const HOUSE_DEPART_SEC = 0.7;   // v4: a car spends this long pulling out of the driveway before driving
// v4 roundabout geometry (tile units, around the junction tile centre)
export const ROUNDABOUT_RING_R = 0.52;  // radius of the lane cars drive on (cars circle the island, never cross it)
export const ROUNDABOUT_OUTER_R = 0.86; // drawn asphalt disc radius (bigger than a tile)
export const ROUNDABOUT_ISLAND_R = 0.32;// central island radius
// v4 motorway geometry: a quadratic curve bending MOTORWAY_BEND x length to the side (see core/geom.ts)
export const MOTORWAY_BEND = 0.18;
export const INTERSECTION_CAPACITY = { plain: 1, roundabout: 3 } as const;
// v3 junction model -------------------------------------------------------------------------
/** plain junction (degree >= 3, no roundabout) = all-way STOP: cars must come to a halt at the stop line,
 *  wait PLAIN_STOP_SEC, then enter only when the junction is empty and PLAIN_HEADWAY has passed since the
 *  previous car entered. Cars are served first-come-first-served by arrival time at the stop line. */
export const PLAIN_STOP_SEC = 0.45;
export const PLAIN_HEADWAY = 0.5;   // v5.1: gap after a car from ANOTHER approach entered
/** roundabout: no stop; cars slow to ROUNDABOUT_SPEED_MULT x cruise near it and yield only if
 *  INTERSECTION_CAPACITY.roundabout cars are already inside or the last entry was < ROUNDABOUT_HEADWAY ago. */
export const ROUNDABOUT_HEADWAY = 0.3;
export const ROUNDABOUT_SPEED_MULT = 0.6;
/** congestion heat: every car moving slower than HEAT_SLOW_FRAC x its cruise speed (and not parked)
 *  adds HEAT_RATE x (1 - v/cruise) x dt to the tile it is on; heat decays by HEAT_DECAY per second. */
export const HEAT_SLOW_FRAC = 0.5;
export const HEAT_RATE = 0.9;
/** mall alert thresholds (fraction of capacity) */
export const MALL_WARN_FRAC = 0.75;
export const INTERSECTION_COST = { plain: 1.1, roundabout: 0.2 } as const; // pathfinding penalty
export const CONGESTION_COST = 0.9;    // pathfinding cost added per car currently on an edge (spreads traffic over parallel roads)

// ---- malls (destinations) ----
/** per level: cap = pins before full, rate = pins/sec demand, bays = unloading bays PER DOOR,
 *  next = deliveries needed at this level to reach the next one,
 *  homes = v4: how many houses of the mall's colour this mall supports. The city keeps
 *  houses(colour) close to the SUM of homes over that colour's malls, so houses stay proportional to malls. */
export const MALL_LEVELS = [
  { cap: 4,  rate: 0.12, bays: 1, next: 18,  homes: 3 },
  { cap: 6,  rate: 0.2,  bays: 1, next: 45,  homes: 4 },
  { cap: 8,  rate: 0.3,  bays: 2, next: 90,  homes: 6 },
  { cap: 10, rate: 0.42, bays: 2, next: 160, homes: 8 },
  { cap: 12, rate: 0.55, bays: 3, next: Infinity, homes: 10 },
] as const;
/** v4 Classic: a mall that stays FULL (pins >= capacity) this long ends the game; warnings at these seconds left */
export const GAME_OVER_SEC = 20;
export const GAME_OVER_WARN_AT = [20, 10, 5] as const;
export const MALL_DOWNGRADE_SEC = 75;      // continuously overloaded (stress>0.8) this long -> lose a level
export const DEST_CAPACITY = MALL_LEVELS[0].cap;

// ---- growth & map expansion ----
export const GROWTH_INTERVAL = 24;         // seconds between growth ticks (x 1/growthRate)
export const GROWTH_MIN_EFFICIENCY = 70;   // below this the city stalls (never game over)
export const MALL_EVERY_TICKS = 7;         // v5: after EXTRA_MALL_FROM_TICK an extra mall every N growing ticks (once houses have caught up)
export const HOOD_RADIUS = 4;              // v4: houses of a colour cluster within this many tiles of its neighbourhood centre
export const HOOD_MIX_CHANCE = 0.12;       // chance a new house is built in ANOTHER colour's neighbourhood (v5: only from the 3rd colour on)
export const MALL_HOOD_DIST = [6, 14] as const; // v4: a mall is placed this far (min,max) from its colour's neighbourhood
export const MAX_COLORS = 5;
export const START_BOUNDS = { w: 18, h: 12 }; // initial playable area, centred
export const EXPAND_EVERY_TICKS = 8;       // growth ticks between map expansions (v5: new colours also bring new land)

// ---- v5 city plan: a predictable schedule that ramps from calm to demanding ----
/** growing tick at which colour k (0..4) arrives with its own neighbourhood and first mall (1 tick ~ 24 s) */
export const COLOUR_TICKS = [0, 6, 14, 24, 36] as const;
/** extra malls for colours already in play: the first at this tick, then every MALL_EVERY_TICKS */
export const EXTRA_MALL_FROM_TICK = 16;
/** a mall is announced this many growth ticks before it opens (dashed lot + countdown on the map) */
export const PLAN_LEAD_TICKS = 1;
/** a mall's shopper rate eases toward its target with this time constant (warm-up and smooth level-ups) */
export const RATE_EASE_SEC = 60;
/** city intensity (multiplies every mall's shopper rate) by growing age in seconds: calm start, then harder */
export const INTENSITY_START = 0.6;
export const INTENSITY_MID = 1.0;
export const INTENSITY_MID_AT = 600;
export const INTENSITY_LATE = 1.35;
export const INTENSITY_LATE_AT = 2400;
/** neighbourhood layout: rows of houses back to back between streets (period 3: street, house, house),
 *  cut into blocks by a cross street every HOOD_BLOCK tiles */
export const HOOD_ROW_PERIOD = 3;
export const HOOD_BLOCK = 5;
/** houses added per growing tick (more only when a colour is far behind its target) */
export const HOUSES_PER_TICK_V5 = 1;
export const EXPAND_STEP = { x: 4, y: 2 }; // tiles added on EACH side per expansion (clamped to map)
export const STATS_SAMPLE_SEC = 5;
export const STATS_HISTORY = 240;
export const HEAT_DECAY = 0.12;            // per second

/** bridges/tunnels here are the MAX; seedInitialCity zeroes them when the starting area has no water/hills */
export const START_INVENTORY: Inventory = { roads: 28, bridges: 2, tunnels: 2, motorways: 0, roundabouts: 1 };
export const WEEKLY_ROADS = 14;            // roads granted with each milestone
export const MILESTONES = [25, 70, 140, 240, 380, 560, 800, 1100, 1500, 2000, 2600, 3300]; // then growing gaps

// ---- look ----
/** Building colours (ColorId indexes this). Saturated but soft. */
export const BUILDING_COLORS = ["#e05f4e", "#23a395", "#e4a22e", "#7d5fcb", "#3a8bd8"];
export const BUILDING_COLORS_DARK = ["#b44434", "#177a6f", "#b8801a", "#5c42a6", "#256bb0"];
export const COLOR_NAMES = ['Coral', 'Teal', 'Amber', 'Violet', 'Sky'];

export interface ThemePalette {
  name: string;
  land: string; landAlt: string; water: string; waterEdge: string;
  hill: string; hillEdge: string; road: string; roadEdge: string;
  bridge: string; grid: string; shadow: string; ui: string;
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  meadow:    { name: "Meadow River", land: "#e6d9bf", landAlt: "#dfd1b4", water: "#86bfd4", waterEdge: "#679fb6", hill: "#cbbd9c", hillEdge: "#b1a07c", road: "#fbf8f1", roadEdge: "#a3967e", bridge: "#f1eee8", grid: "rgba(60,40,10,0.05)", shadow: "rgba(90,65,25,0.17)", ui: "#2b2f38" },
  coast:     { name: "Sunny Coast",  land: "#e9dcc0", landAlt: "#e2d3b3", water: "#7cbcd2", waterEdge: "#5d9db5", hill: "#d1c09a", hillEdge: "#b7a37a", road: "#fbf8f1", roadEdge: "#a3967e", bridge: "#f1eee8", grid: "rgba(60,40,10,0.05)", shadow: "rgba(90,65,25,0.17)", ui: "#2b2f38" },
  highlands: { name: "Highlands",    land: "#e0d8bf", landAlt: "#d8cfb3", water: "#8bbcd0", waterEdge: "#6c9db2", hill: "#c2bb9b", hillEdge: "#a69f7c", road: "#fbf8f1", roadEdge: "#a3967e", bridge: "#f1eee8", grid: "rgba(60,40,10,0.05)", shadow: "rgba(90,65,25,0.17)", ui: "#2b2f38" },
  delta:     { name: "River Delta",  land: "#e4d8bd", landAlt: "#ddd0b1", water: "#82bed6", waterEdge: "#629eb7", hill: "#cdbf9d", hillEdge: "#b3a27d", road: "#fbf8f1", roadEdge: "#a3967e", bridge: "#f1eee8", grid: "rgba(60,40,10,0.05)", shadow: "rgba(90,65,25,0.17)", ui: "#2b2f38" },
};

export const FONT = '"Segoe UI", "Inter", system-ui, sans-serif';

/** UI surface colours (darker cream glass) shared by HUD and menu */
export const UI_SURFACE = "rgba(246, 238, 220, 0.86)";
export const UI_SURFACE_SOLID = "#f3ead6";
export const UI_BORDER = "rgba(120, 95, 55, 0.14)";
export const VERSION_LABEL = "v5.1";
