// FLOWTOWN — tuning constants and palette. Orchestrator-owned.
import type { Inventory, ThemeId } from './types';

export const MAP_W = 56;
export const MAP_H = 34;

// ---- simulation ----
export const CAR_SPEED = 2.2;          // tiles/sec cruise on road
export const MOTORWAY_MULT = 2.4;      // speed multiplier on motorway edges
export const BRIDGE_MULT = 0.85;
export const TURN_SPEED_MULT = 0.5;    // cars slow to this fraction of cruise through sharp turns
export const CAR_ACCEL = 2.6;          // tiles/sec^2 (gentle, realistic acceleration)
export const CAR_BRAKE = 7;            // tiles/sec^2 braking
export const CAR_GAP = 0.5;            // min bumper-to-bumper-ish spacing on same directed segment (tiles)
export const VARIANT_SPEED = [1, 1, 0.88] as const;   // hatch, sedan, van
export const VARIANT_WEIGHTS = [0.55, 0.33, 0.12] as const;
export const DEST_STOP_SEC = 1.4;      // time a car occupies an unloading bay at a mall door
export const CARS_PER_HOUSE = 2;
export const INTERSECTION_CAPACITY = { plain: 1, light: 2, roundabout: 3 } as const;
export const INTERSECTION_COST = { plain: 0.6, light: 0.35, roundabout: 0.12 } as const; // pathfinding penalty
export const CONGESTION_COST = 0.9;    // pathfinding cost added per car currently on an edge (spreads traffic over parallel roads)

// ---- malls (destinations) ----
/** per level: cap = pins before stressed, rate = pins/sec demand, bays = unloading bays PER DOOR,
 *  next = deliveries needed at this level to reach the next one, houses = houses spawned on level-up */
export const MALL_LEVELS = [
  { cap: 4,  rate: 0.14, bays: 1, next: 18,  houses: 1 },
  { cap: 6,  rate: 0.26, bays: 1, next: 45,  houses: 2 },
  { cap: 8,  rate: 0.4, bays: 2, next: 90,  houses: 2 },
  { cap: 10, rate: 0.55, bays: 2, next: 160, houses: 3 },
  { cap: 12, rate: 0.72, bays: 3, next: Infinity, houses: 0 },
] as const;
export const MALL_DOWNGRADE_SEC = 75;      // continuously overloaded (stress>0.8) this long -> lose a level
export const DEST_CAPACITY = MALL_LEVELS[0].cap;

// ---- growth & map expansion ----
export const GROWTH_INTERVAL = 24;         // seconds between growth ticks (x 1/growthRate)
export const GROWTH_MIN_EFFICIENCY = 70;   // below this the city stalls (never game over)
export const HOUSES_PER_DEST = 6;          // a new mall roughly every N houses
export const FOREIGN_HOUSE_CHANCE = 0.4;   // chance a new house spawns near a DIFFERENT-coloured mall (forces crossings)
export const START_BOUNDS = { w: 18, h: 12 }; // initial playable area, centred
export const EXPAND_EVERY_TICKS = 6;       // growth ticks between map expansions
export const EXPAND_STEP = { x: 4, y: 2 }; // tiles added on EACH side per expansion (clamped to map)
export const STATS_SAMPLE_SEC = 5;
export const STATS_HISTORY = 240;
export const HEAT_DECAY = 0.12;            // per second

export const START_INVENTORY: Inventory = { roads: 28, bridges: 2, tunnels: 1, motorways: 0, roundabouts: 0, lights: 1 };
export const WEEKLY_ROADS = 14;            // roads granted with each milestone
export const MILESTONES = [25, 70, 140, 240, 380, 560, 800, 1100, 1500, 2000, 2600, 3300]; // then growing gaps

// ---- look ----
/** Building colours (ColorId indexes this). Saturated but soft. */
export const BUILDING_COLORS = ["#e05f4e", "#23a395", "#e4a22e", "#7d5fcb", "#3a8bd8", "#d95c9d"];
export const BUILDING_COLORS_DARK = ["#b44434", "#177a6f", "#b8801a", "#5c42a6", "#256bb0", "#ac3f78"];
export const COLOR_NAMES = ['Coral', 'Teal', 'Amber', 'Violet', 'Sky', 'Rose'];

export interface ThemePalette {
  name: string;
  land: string; landAlt: string; water: string; waterEdge: string;
  hill: string; hillEdge: string; road: string; roadEdge: string;
  bridge: string; grid: string; shadow: string; ui: string;
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  meadow:    { name: "Meadow River", land: "#e6d9bf", landAlt: "#dfd1b4", water: "#86bfd4", waterEdge: "#679fb6", hill: "#cbbd9c", hillEdge: "#b1a07c", road: "#4f545c", roadEdge: "#3a3e45", bridge: "#7d8590", grid: "rgba(60,40,10,0.05)", shadow: "rgba(50,35,15,0.22)", ui: "#2b2f38" },
  coast:     { name: "Sunny Coast",  land: "#e9dcc0", landAlt: "#e2d3b3", water: "#7cbcd2", waterEdge: "#5d9db5", hill: "#d1c09a", hillEdge: "#b7a37a", road: "#4d525a", roadEdge: "#393d44", bridge: "#7c848f", grid: "rgba(60,40,10,0.05)", shadow: "rgba(50,35,15,0.22)", ui: "#2b2f38" },
  highlands: { name: "Highlands",    land: "#e0d8bf", landAlt: "#d8cfb3", water: "#8bbcd0", waterEdge: "#6c9db2", hill: "#c2bb9b", hillEdge: "#a69f7c", road: "#4c5159", roadEdge: "#383c43", bridge: "#7b838e", grid: "rgba(60,40,10,0.05)", shadow: "rgba(50,35,15,0.22)", ui: "#2b2f38" },
  delta:     { name: "River Delta",  land: "#e4d8bd", landAlt: "#ddd0b1", water: "#82bed6", waterEdge: "#629eb7", hill: "#cdbf9d", hillEdge: "#b3a27d", road: "#4e535b", roadEdge: "#3a3e45", bridge: "#7d8590", grid: "rgba(60,40,10,0.05)", shadow: "rgba(50,35,15,0.22)", ui: "#2b2f38" },
};

export const FONT = '"Segoe UI", "Inter", system-ui, sans-serif';

/** UI surface colours (darker cream glass) shared by HUD and menu */
export const UI_SURFACE = "rgba(246, 238, 220, 0.86)";
export const UI_SURFACE_SOLID = "#f3ead6";
export const UI_BORDER = "rgba(120, 95, 55, 0.14)";
export const VERSION_LABEL = "v2.0";
