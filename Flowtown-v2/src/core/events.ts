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
  | { type: 'mapExpanded' };                       // state.bounds grew

type Listener = (e: GameEvent) => void;
const listeners: Listener[] = [];
export function onEvent(l: Listener): () => void {
  listeners.push(l);
  return () => { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); };
}
export function emit(e: GameEvent): void { for (const l of listeners.slice()) l(e); }
