// Tiny global event bus. Orchestrator-owned. Sim modules emit; game.ts listens (sfx/toasts).
export type GameEvent =
  | { type: 'delivery'; destId: number; color: number }
  | { type: 'spawnHouse'; houseId: number }
  | { type: 'spawnDest'; destId: number }
  | { type: 'milestone'; deliveries: number }      // an upgrade choice was queued in state.pendingUpgrade
  | { type: 'stalled' }                            // growth paused because efficiency too low
  | { type: 'growthResumed' }
  | { type: 'stressed'; destId: number }           // destination went above capacity
  | { type: 'mallLevelUp'; destId: number; level: number }
  | { type: 'mallLevelDown'; destId: number; level: number }
  | { type: 'mapExpanded' }
  | { type: 'mallPlanned'; color: number; newColour: boolean }   // v5: a mall lot was announced
  /** v3: a car collected a shopper at a mall door (x,y = door tile centre in world units) */
  | { type: 'pickup'; destId: number; carId: number; color: number; x: number; y: number }
  /** v3: a car got home with its shopper (x,y = house tile centre) */
  | { type: 'dropoff'; houseId: number; color: number; x: number; y: number }
  /** v3: a mall alert level rose (1 warning, 2 critical) */
  | { type: 'mallAlert'; destId: number; level: 1 | 2 }
  /** v3: free pieces granted because newly revealed land needs them */
  | { type: 'gift'; key: 'bridges' | 'tunnels'; amount: number }
  /** v4 Classic: a full mall will end the game in secondsLeft (fired at each GAME_OVER_WARN_AT mark) */
  | { type: 'overflowWarning'; destId: number; secondsLeft: number }
  /** v4 Classic: game over (state.gameOver is set) */
  | { type: 'gameOver'; destId: number }
  /** v4: an erased road finished draining and was really removed */
  | { type: 'roadRemoved'; edgeId: number };                       // state.bounds grew

type Listener = (e: GameEvent) => void;
const listeners: Listener[] = [];
export function onEvent(l: Listener): () => void {
  listeners.push(l);
  return () => { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); };
}
export function emit(e: GameEvent): void { for (const l of listeners.slice()) l(e); }
