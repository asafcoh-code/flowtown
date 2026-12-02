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
/** v4: five colours (index into config.BUILDING_COLORS) */
export type ColorId = 0 | 1 | 2 | 3 | 4;
/** v4: Classic = a mall that stays full for GAME_OVER_SEC ends the game; Endless = never ends (v3 behaviour). */
export type GameMode = 'classic' | 'endless';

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
 *  (elevated link drawn and driven as a smooth CURVE — see core/geom.ts motorwayCurve — cars go faster,
 *  ignores terrain under it; v4: both endpoints must be tiles already connected to the road network
 *  (a road node, house or mall door) so the motorway always lands on a real square).
 *  v4: removing = the player erased it but cars that already planned a trip over it may still finish
 *  that trip; new paths never use it; it is deleted for real once no car path uses it. */
export interface RoadEdge { id: number; a: number; b: number; kind: EdgeKind; removing?: boolean; }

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

/** A MALL (called "Destination" in code). v4: footprint is ALWAYS 3x3 tiles (w = h = 3) — the whole lot is
 *  reserved from the start so the building can grow inside it. TWO doors in the middle of two opposite
 *  edges: horizontal (vertical=false): doors[0] = (x, y+1) west, doors[1] = (x+2, y+1) east;
 *  vertical (vertical=true): doors[0] = (x+1, y) north, doors[1] = (x+1, y+2) south.
 *  Level 1..MALL_LEVELS.length grows with deliveries; the building SHAPE changes per level. */
export interface Destination {
  id: number;
  x: number; y: number;        // top-left of footprint
  w: number; h: number;        // v4: always 3 x 3
  vertical: boolean;           // door axis (see above)
  /** exactly 2 door tiles (see above); each is a road node cars can drive to */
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
  /** v4 Classic mode: seconds continuously FULL (pins >= capacity). Game over at GAME_OVER_SEC. Set by growth. */
  overflowTime: number;
  /** v4: true once some same-colour house has a road path to one of its doors. Unconnected malls make NO pins. */
  connected: boolean;
  /** v5: current shopper rate (pins/sec). Eases toward the level's target rate x city intensity, so a new mall
   *  warms up gently and a level-up raises demand smoothly instead of in a jump. */
  rate: number;
}

/** v5: a mall the city has announced but not opened yet (drawn as a dashed lot with a countdown).
 *  It opens on growth tick dueTick. newColour = it brings a new colour and neighbourhood. */
export interface PlannedMall {
  x: number; y: number; vertical: boolean; color: ColorId;
  dueTick: number;
  newColour: boolean;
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
  /** v5: seconds the city has spent GROWING (not stalled or frozen). Drives the difficulty curve. */
  age: number;
  /** v5: growth ticks done while growing (the city plan schedule runs on these) */
  ticks: number;
  /** v5: tick the last mall opened */
  lastMallTick: number;
  /** v5: next mall announced in advance (null = none planned yet) */
  plan: PlannedMall | null;
}

export interface Settings {
  growthEnabled: boolean;   // player can freeze growth at any time
  growthRate: number;       // multiplier (kept at 1 in v4; no slider)
  /** v4 GOD MODE toggle (in the HUD, any time): unlimited roads/motorways/bridges/tunnels/roundabouts.
   *  It does NOT change the map (no building or terrain editing in v4). */
  unlimited: boolean;
  /** v4: Classic or Endless, switchable any time from the HUD */
  gameMode: GameMode;
}

/** Playable rectangle in tiles: x0 <= x < x1, y0 <= y < y1. Starts small, grows (never shrinks).
 *  Roads and buildings may only exist inside it. */
export interface Bounds { x0: number; y0: number; x1: number; y1: number; }

export interface GameState {
  version: 5;
  bounds: Bounds;
  name: string;             // save display name
  seed: number;
  theme: ThemeId;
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
  /** v4: set when Classic mode ends the game (sim stops until the player continues in Endless or quits) */
  gameOver: { at: number; destId: number; deliveries: number; week: number } | null;
  /** v4: neighbourhood centre per colour (houses of a colour cluster around it). Index = ColorId; null = colour not in play yet */
  hoods: (TilePos | null)[];
}

// ------------------------------------------------------- transient UI ------
export type ToolId =
  | 'road' | 'motorway' | 'erase' | 'roundabout' | 'inspect';

export interface Camera { x: number; y: number; zoom: number; } // x,y = world point at screen center; zoom = pixels per tile

export interface UIState {
  tool: ToolId;
  camera: Camera;
  hoverTile: TilePos | null;
  /** ghost edges to draw while the player is dragging a road/motorway */
  preview: { a: number; b: number; kind: EdgeKind; ok: boolean }[];
  /** for the motorway tool: first endpoint picked */
  motorwayStart: number | null;
  heatmap: boolean;
  /** inspected / selected building */
  selected: { kind: 'house' | 'dest'; id: number } | null;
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
  // general
  setSpeed(s: 0 | 1 | 2 | 4): void;
  chooseUpgrade(index: number): void;
  toggleGrowth(): void;
  /** v4 God mode toggle */
  setUnlimited(on: boolean): void;
  /** v4 Classic / Endless */
  setGameMode(m: GameMode): void;
  /** v4: after a Classic game over: keep playing this city in Endless mode */
  continueEndless(): void;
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
