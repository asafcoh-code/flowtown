// ============================================================================
// FLOWTOWN — SHARED CONTRACTS. Every module codes against this file.
// DO NOT EDIT unless you are the orchestrator.
// ----------------------------------------------------------------------------
// Coordinates: the map is a grid of tiles. A tile is addressed either by
// TilePos {x,y} or by its index i = y * width + x  (see core/grid.ts).
// "World units" are tile units: tile (x,y) covers [x, x+1) x [y, y+1); its
// center is (x + 0.5, y + 0.5). The renderer converts world -> pixels.
// All GameState data is plain JSON (no Maps/Sets/typed arrays) so it saves.
// ============================================================================

export interface TilePos { x: number; y: number; }

/** 0 = land, 1 = water (needs bridge), 2 = hill/mountain (needs tunnel) */
export type TileKind = 0 | 1 | 2;
export const LAND: TileKind = 0;
export const WATER: TileKind = 1;
export const HILL: TileKind = 2;

export type ThemeId = 'meadow' | 'coast' | 'highlands' | 'delta';
export type ColorId = 0 | 1 | 2 | 3 | 4 | 5; // index into config.BUILDING_COLORS
export type GameMode = 'normal' | 'god';

export interface Terrain {
  width: number;
  height: number;
  /** length width*height, values TileKind */
  tiles: number[];
}

// ---------------------------------------------------------------- roads ----
export type EdgeKind = 'road' | 'motorway';
/** v3: traffic lights removed. */
export type SpecialKind = 'roundabout';

/** An undirected connection between two tile centers. Always a < b (tile indices).
 *  'road' edges join 8-neighbour tiles. 'motorway' edges join any two tiles
 *  (straight elevated link, cars go 2.5x faster, ignores terrain under it). */
export interface RoadEdge { id: number; a: number; b: number; kind: EdgeKind; }

export interface RoadState {
  edges: RoadEdge[];
  /** key = tile index (as string, JSON), value = special placed on that intersection tile */
  specials: Record<string, SpecialKind>;
  /** incremented on EVERY mutation of edges/specials or buildings; caches key off it */
  rev: number;
}

// ------------------------------------------------------------ buildings ----
export interface House {
  id: number;
  x: number; y: number;        // the 1x1 tile it occupies (this tile is its road node)
  color: ColorId;
  cars: number;                // cars owned (normally 2)
  bornAt: number;              // state.time.t when spawned (for pop-in animation)
}

/** A MALL (called "Destination" in code). v2: rectangular footprint w x h (3x2 or 2x3),
 *  TWO entrances (doors) at its two short ends, and a level 1..MALL_LEVELS.length that grows
 *  with deliveries (more demand, more capacity, more unloading bays) and can drop when overloaded. */
export interface Destination {
  id: number;
  x: number; y: number;        // top-left of footprint
  w: number; h: number;        // footprint size in tiles: 3x2 (horizontal) or 2x3 (vertical)
  /** exactly 2 footprint tiles at the two short ends; each is a road node cars can drive to.
   *  Horizontal 3x2: doors[0] = (x, y+1) west end, doors[1] = (x+2, y) east end.
   *  Vertical 2x3:   doors[0] = (x, y) north end,   doors[1] = (x+1, y+2) south end. */
  doors: TilePos[];
  color: ColorId;
  pins: number;                // waiting demand (unserved trips)
  assigned: number;            // pins that already have a car dispatched (assigned <= pins)
  capacity: number;            // pins above which the mall is "stressed" (set from MALL_LEVELS[level-1].cap)
  stress: number;              // 0..1 smoothed overload indicator (drawn as ring)
  served: number;              // lifetime deliveries
  demandAcc: number;           // accumulator 0..1 for pin generation
  bornAt: number;
  level: number;               // 1..MALL_LEVELS.length
  levelProgress: number;       // deliveries since reaching current level
  overloadTime: number;        // seconds continuously with stress > 0.8 (drops a level after MALL_DOWNGRADE_SEC)
  levelChangedAt: number;      // state.time.t of last level change (for grow animation)
  /** v3: 0 ok, 1 warning (pins >= MALL_WARN_FRAC*capacity), 2 critical (pins >= capacity). Set by growth. */
  alert: 0 | 1 | 2;
}

// ----------------------------------------------------------------- cars ----
export type CarPhase = 'toDest' | 'atDest' | 'toHome';

export interface Car {
  id: number;
  houseId: number;
  destId: number;
  color: ColorId;
  phase: CarPhase;
  /** path as tile indices, path[0] = start node, last = goal node */
  path: number[];
  /** car is on segment path[seg] -> path[seg+1] */
  seg: number;
  /** 0..1 along current segment */
  t: number;
  /** current world position (tile units, centers at +0.5) and heading radians, for rendering */
  x: number; y: number; angle: number;
  /** current speed in tiles/sec (smoothly accelerates/brakes) */
  v: number;
  waitTime: number;     // seconds stuck this trip (for stats)
  tripTime: number;     // seconds since leaving home
  timer: number;        // generic countdown (used while 'atDest')
  roadRev: number;      // RoadState.rev the path was computed with
  /** v2 realism */
  variant: 0 | 1 | 2;   // 0 hatchback, 1 sedan, 2 van (vans are longer and a bit slower)
  braking: boolean;     // decelerating or stopped -> renderer lights brake lights
  doorIdx: number;      // which of the mall's doors this trip uses
}

// -------------------------------------------------------------- economy ----
export interface Inventory {
  roads: number;        // each road edge on land costs 1
  bridges: number;      // a road edge touching a WATER tile costs 1 bridge instead of a road
  tunnels: number;      // a road edge touching a HILL tile costs 1 tunnel instead of a road
  motorways: number;    // each motorway edge costs 1
  roundabouts: number;
}
export type InventoryKey = keyof Inventory;

export interface UpgradeOption { key: InventoryKey; amount: number; label: string; }
export interface UpgradeChoice { options: UpgradeOption[]; } // player picks ONE

export interface Stats {
  deliveries: number;
  /** rolling average trip seconds (house->dest->house) */
  avgTrip: number;
  /** 0..100 current efficiency score */
  efficiency: number;
  /** sampled efficiency every config.STATS_SAMPLE_SEC, capped config.STATS_HISTORY */
  history: number[];
  /** deliveries per minute, sampled alongside history */
  throughputHistory: number[];
  /** per-tile congestion heat, length width*height, 0..1 (decays) */
  heat: number[];
  bestEfficiency: number;
}

export interface GrowthState {
  timer: number;            // seconds until next growth tick
  nextMilestone: number;    // deliveries count that triggers next upgrade choice
  milestoneIndex: number;
  week: number;             // cosmetic week counter
  status: 'growing' | 'stalled' | 'paused'; // shown in HUD; stalled = efficiency too low
}

export interface Settings {
  growthEnabled: boolean;   // player can freeze growth at any time
  growthRate: number;       // multiplier 0.25..4 (god mode slider; normal = 1)
  unlimited: boolean;       // god mode: inventory never consumed
}

/** Playable rectangle in tiles: x0 <= x < x1, y0 <= y < y1. Starts small, grows (never shrinks).
 *  Roads and buildings may only exist inside it. God mode starts with the full map. */
export interface Bounds { x0: number; y0: number; x1: number; y1: number; }

export interface GameState {
  version: 3;
  bounds: Bounds;
  name: string;             // save display name
  seed: number;
  theme: ThemeId;
  mode: GameMode;
  terrain: Terrain;
  roads: RoadState;
  houses: House[];
  destinations: Destination[];
  cars: Car[];
  inventory: Inventory;
  stats: Stats;
  growth: GrowthState;
  time: { t: number; speed: 0 | 1 | 2 | 4 };  // t = simulated seconds
  settings: Settings;
  nextId: number;           // id allocator for houses/destinations/cars/edges
  pendingUpgrade: UpgradeChoice | null;
}

// ------------------------------------------------------- transient UI ------
export type ToolId =
  | 'road' | 'motorway' | 'erase' | 'roundabout' | 'inspect'
  // god-mode tools:
  | 'god-house' | 'god-dest' | 'god-move' | 'god-delete' | 'god-recolor'
  | 'god-water' | 'god-hill' | 'god-land';

export interface Camera { x: number; y: number; zoom: number; } // x,y = world point at screen center; zoom = pixels per tile

export interface UIState {
  tool: ToolId;
  camera: Camera;
  hoverTile: TilePos | null;
  /** ghost edges to draw while the player is dragging a road/motorway */
  preview: { a: number; b: number; kind: EdgeKind; ok: boolean }[];
  /** for the motorway tool: first endpoint picked */
  motorwayStart: number | null;
  godColor: ColorId;
  /** god-dest placement orientation: false = horizontal 3x2, true = vertical 2x3 */
  godVertical: boolean;
  heatmap: boolean;
  /** inspected / selected building */
  selected: { kind: 'house' | 'dest'; id: number } | null;
  /** building being dragged with god-move */
  moving: { kind: 'house' | 'dest'; id: number } | null;
  showStats: boolean;
  paused: boolean;          // true when a menu is open (sim does not advance)
}

export type SfxName = 'place' | 'erase' | 'deliver' | 'spawn' | 'upgrade' | 'click' | 'error' | 'milestone';

/** Result of a mutating action. reason is a short human string for a toast. */
export interface ActionResult { ok: boolean; reason?: string; }

/** Everything the input and HUD layers may call. Implemented in game.ts. */
export interface Actions {
  addRoad(a: number, b: number): ActionResult;           // 8-neighbour tiles
  addMotorway(a: number, b: number): ActionResult;
  /** removes all edges touching tile + special on it. returns count removed */
  eraseAt(tile: number): number;
  placeSpecial(tile: number, kind: SpecialKind): ActionResult;
  // god mode
  placeHouse(tile: number, color: ColorId): ActionResult;
  placeDestination(tile: number, color: ColorId, vertical: boolean): ActionResult; // tile = top-left
  removeBuildingAt(tile: number): ActionResult;
  moveBuilding(kind: 'house' | 'dest', id: number, tile: number): ActionResult;
  recolorAt(tile: number, color: ColorId): ActionResult;
  setTerrain(tile: number, kind: TileKind): ActionResult;
  // general
  setSpeed(s: 0 | 1 | 2 | 4): void;
  chooseUpgrade(index: number): void;
  toggleGrowth(): void;
  setGrowthRate(r: number): void;
  setUnlimited(on: boolean): void;
  save(slot: string): void;
  quitToMenu(): void;
}

export interface GameApi {
  state: GameState;
  ui: UIState;
  actions: Actions;
  toast(msg: string, kind?: 'info' | 'good' | 'warn'): void;
  sfx(name: SfxName): void;
  /** find building occupying a tile */
  buildingAt(tile: number): { kind: 'house' | 'dest'; id: number } | null;
}
