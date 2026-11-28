// FLOWTOWN — tuning constants and palette. Orchestrator-owned.
import type { Inventory, ThemeId } from './types';

export const MAP_W = 56;
export const MAP_H = 34;

// ---- simulation ----
export const CAR_SPEED = 2.4;          // tiles/sec on road
export const MOTORWAY_MULT = 2.5;      // speed multiplier on motorway edges
export const BRIDGE_MULT = 0.9;
export const CAR_ACCEL = 5;            // tiles/sec^2
export const CAR_GAP = 0.42;           // min spacing between cars on same directed segment (tiles)
export const DEST_STOP_SEC = 0.8;      // time a car parks at a destination
export const CARS_PER_HOUSE = 2;
export const INTERSECTION_CAPACITY = { plain: 1, light: 2, roundabout: 3 } as const;
export const INTERSECTION_COST = { plain: 0.35, light: 0.2, roundabout: 0.08 } as const; // pathfinding penalty

// ---- demand & growth (gentle by design) ----
export const DEST_CAPACITY = 8;            // pins before "stressed"
export const PIN_RATE_PER_HOUSE = 0.035;   // pins/sec generated per matching house
export const GROWTH_INTERVAL = 28;         // seconds between growth ticks (x 1/growthRate)
export const GROWTH_MIN_EFFICIENCY = 65;   // below this the city stalls (never game over)
export const HOUSES_PER_DEST = 5;          // spawn a new destination roughly every N houses
export const STATS_SAMPLE_SEC = 5;
export const STATS_HISTORY = 240;
export const HEAT_DECAY = 0.15;            // per second

export const START_INVENTORY: Inventory = { roads: 40, bridges: 4, tunnels: 2, motorways: 0, roundabouts: 1, lights: 1 };
export const WEEKLY_ROADS = 20;            // roads granted with each milestone
export const MILESTONES = [20, 60, 130, 230, 370, 550, 800, 1100, 1500, 2000, 2600, 3300]; // then growing gaps

// ---- look ----
/** Building colours (ColorId indexes this). Saturated but soft. */
export const BUILDING_COLORS = ['#ef6f5e', '#2fb5a8', '#f2b33d', '#8e6fd8', '#4a9de8', '#e86fae'];
export const BUILDING_COLORS_DARK = ['#c4503f', '#1f8a80', '#c98d1f', '#6b4fb3', '#2f78c0', '#bf4f8a'];
export const COLOR_NAMES = ['Coral', 'Teal', 'Amber', 'Violet', 'Sky', 'Rose'];

export interface ThemePalette {
  name: string;
  land: string; landAlt: string; water: string; waterEdge: string;
  hill: string; hillEdge: string; road: string; roadEdge: string;
  bridge: string; grid: string; shadow: string; ui: string;
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  meadow:    { name: 'Meadow River', land: '#f3efe4', landAlt: '#ece7d9', water: '#9fd3e6', waterEdge: '#7fbfd8', hill: '#d9d2bf', hillEdge: '#c6bda5', road: '#5d6470', roadEdge: '#474d57', bridge: '#8a929e', grid: 'rgba(0,0,0,0.035)', shadow: 'rgba(40,40,60,0.18)', ui: '#2b2f38' },
  coast:     { name: 'Sunny Coast',  land: '#f6efe0', landAlt: '#efe6d2', water: '#8ecfe0', waterEdge: '#6db9d0', hill: '#e0d3b5', hillEdge: '#ccbd99', road: '#5b616c', roadEdge: '#454a53', bridge: '#8b939f', grid: 'rgba(0,0,0,0.035)', shadow: 'rgba(40,40,60,0.18)', ui: '#2b2f38' },
  highlands: { name: 'Highlands',    land: '#eef0e6', landAlt: '#e5e8db', water: '#a5cde0', waterEdge: '#86b8d0', hill: '#cfd3c0', hillEdge: '#b7bca6', road: '#575e69', roadEdge: '#41474f', bridge: '#87909b', grid: 'rgba(0,0,0,0.035)', shadow: 'rgba(40,40,60,0.18)', ui: '#2b2f38' },
  delta:     { name: 'River Delta',  land: '#f1eee2', landAlt: '#e9e5d6', water: '#97cde3', waterEdge: '#77b7d2', hill: '#dbd3bd', hillEdge: '#c5bca2', road: '#5a616b', roadEdge: '#444a53', bridge: '#8a929e', grid: 'rgba(0,0,0,0.035)', shadow: 'rgba(40,40,60,0.18)', ui: '#2b2f38' },
};

export const FONT = '"Segoe UI", "Inter", system-ui, sans-serif';
