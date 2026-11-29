// Input layer: mouse, wheel and keyboard handling for the game canvas.
// Owner: worker "input". Exported signature is fixed: attachInput(canvas, api): () => void.
import type { GameApi, TilePos, ToolId } from '../types';
import { idx, lineTiles, posOf } from '../core/grid';
import { screenToWorld, zoomAt } from '../core/camera';

type Mode = 'pan' | 'erase' | 'road';

interface Gesture {
  mode: Mode;
  pointerId: number;
  lastX: number;            // client px, used by pan
  lastY: number;
  last: TilePos | null;     // last tile visited by this gesture
  toastShown: boolean;      // at most one error toast per gesture
}

interface ClientPoint { clientX: number; clientY: number; }

const PAN_MARGIN = 6;
const ARROW_PAN_TILES = 1.5;
const ZOOM_STEP = 1.15;
const SFX_THROTTLE_MS = 70;

const TOOL_KEYS = new Map<string, ToolId>([
  ['1', 'road'], ['2', 'motorway'], ['3', 'roundabout'], ['4', 'erase'], ['5', 'inspect'],
]);

function cursorFor(tool: ToolId): string {
  switch (tool) {
    case 'inspect': return 'default';
    case 'erase': return 'cell';
    default: return 'crosshair';
  }
}

/** Attach mouse + keyboard handling to the game canvas. Returns detach(). */
export function attachInput(canvas: HTMLCanvasElement, api: GameApi): () => void {
  const ui = api.ui;
  let gesture: Gesture | null = null;
  let spaceDown = false;
  let spaceUsed = false;          // a pan happened while Space was held -> no pause toggle on release
  let rememberedSpeed: 1 | 2 | 4 = 1;
  let lastEraseSfx = -Infinity;
  let lastPlaceSfx = -Infinity;

  // ------------------------------------------------------------ helpers ----
  function tileAtClient(p: ClientPoint): TilePos | null {
    const r = canvas.getBoundingClientRect();
    const w = screenToWorld(ui.camera, p.clientX - r.left, p.clientY - r.top, canvas.clientWidth, canvas.clientHeight);
    const x = Math.floor(w.x), y = Math.floor(w.y);
    const t = api.state.terrain;
    if (x < 0 || y < 0 || x >= t.width || y >= t.height) return null;
    return { x, y };
  }

  const tileIndex = (t: TilePos): number => idx(t.x, t.y, api.state.terrain.width);

  function clampCamera(): void {
    const b = api.state.bounds;
    ui.camera.x = Math.min(b.x1 + PAN_MARGIN, Math.max(b.x0 - PAN_MARGIN, ui.camera.x));
    ui.camera.y = Math.min(b.y1 + PAN_MARGIN, Math.max(b.y0 - PAN_MARGIN, ui.camera.y));
  }

  function blocked(): boolean {
    return ui.paused || !!api.state.pendingUpgrade || !!api.state.gameOver;
  }

  function isTextTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function playPlace(): void {
    const now = performance.now();
    if (now - lastPlaceSfx >= SFX_THROTTLE_MS) { lastPlaceSfx = now; api.sfx('place'); }
  }

  function playErase(): void {
    const now = performance.now();
    if (now - lastEraseSfx >= SFX_THROTTLE_MS) { lastEraseSfx = now; api.sfx('erase'); }
  }

  function updateCursor(): void {
    let c: string;
    if (gesture) {
      if (gesture.mode === 'pan') c = 'grabbing';
      else if (gesture.mode === 'erase') c = 'cell';
      else c = 'crosshair';
    } else {
      c = cursorFor(ui.tool);
    }
    if (canvas.style.cursor !== c) canvas.style.cursor = c;
  }

  function makeGesture(mode: Mode, p: ClientPoint & { pointerId: number }, tile: TilePos | null): Gesture {
    return {
      mode, pointerId: p.pointerId, lastX: p.clientX, lastY: p.clientY, last: tile,
      toastShown: false,
    };
  }

  function begin(e: PointerEvent, g: Gesture): void {
    gesture = g;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic or inactive pointer */ }
    updateCursor();
  }

  /** Tiles to visit when the drag enters `tile`: gap-filled line from the last tile, excluding the last tile itself. */
  function stepTiles(g: Gesture, tile: TilePos): TilePos[] {
    const from = g.last;
    g.last = tile;
    if (!from) return [tile];
    if (from.x === tile.x && from.y === tile.y) return [];
    return lineTiles(from.x, from.y, tile.x, tile.y).slice(1);
  }

  function eraseTiles(tiles: TilePos[]): void {
    let removed = 0;
    for (const t of tiles) removed += api.actions.eraseAt(tileIndex(t));
    if (removed > 0) playErase();
  }

  /** Road drag: connect lastTile -> tile through every gap tile. */
  function roadStep(g: Gesture, tile: TilePos): void {
    const from = g.last;
    g.last = tile;
    if (!from || (from.x === tile.x && from.y === tile.y)) return;
    const path = lineTiles(from.x, from.y, tile.x, tile.y);
    const w = api.state.terrain.width;
    for (let i = 1; i < path.length; i++) {
      const a = idx(path[i - 1].x, path[i - 1].y, w);
      const b = idx(path[i].x, path[i].y, w);
      const r = api.actions.addRoad(a, b);
      if (r.ok) {
        playPlace();
      } else if (r.reason !== 'Already connected' && !g.toastShown) {
        g.toastShown = true;
        api.sfx('error');
        api.toast(r.reason ?? 'Cannot build road here', 'warn');
      }
    }
  }

  /** A motorway endpoint must sit on a connected square: a live road node, a house, or a mall door. */
  function isConnectedSquare(tile: TilePos): boolean {
    const i = tileIndex(tile);
    const b = api.buildingAt(i);
    if (b && b.kind === 'house') return true;
    if (api.state.roads.edges.some((e) => !e.removing && (e.a === i || e.b === i))) return true;
    return api.state.destinations.some((d) => d.doors.some((door) => door.x === tile.x && door.y === tile.y));
  }

  function motorwayClick(tile: TilePos): void {
    const t = tileIndex(tile);
    if (ui.motorwayStart === null) {
      if (!isConnectedSquare(tile)) {
        api.sfx('error');
        api.toast('Start the motorway on a road', 'warn');
        return;
      }
      ui.motorwayStart = t;
      ui.preview = [];
      return;
    }
    const r = api.actions.addMotorway(ui.motorwayStart, t); // plays its own sounds / toast
    if (r.ok) { ui.motorwayStart = null; ui.preview = []; }
  }

  function updateMotorwayPreview(tile: TilePos | null): void {
    const start = ui.motorwayStart;
    if (ui.tool !== 'motorway') {
      ui.motorwayStart = null;
      if (ui.preview.length > 0) ui.preview = [];
      return;
    }
    if (start === null || !tile) {
      if (ui.preview.length > 0) ui.preview = [];
      return;
    }
    const s = posOf(start, api.state.terrain.width);
    const ok = Math.hypot(tile.x - s.x, tile.y - s.y) >= 3 && isConnectedSquare(tile);
    ui.preview = [{ a: start, b: tileIndex(tile), kind: 'motorway', ok }];
  }

  function endGesture(): void {
    const g = gesture;
    if (!g) return;
    gesture = null;
    try { canvas.releasePointerCapture(g.pointerId); } catch { /* not captured */ }
    updateCursor();
  }

  // ----------------------------------------------------------- pointer ----
  const onPointerDown = (e: PointerEvent): void => {
    if (gesture) return;
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    if (blocked()) return;
    const tile = tileAtClient(e);

    if (e.button === 1) { begin(e, makeGesture('pan', e, tile)); return; }

    if (e.button === 2) {
      if (ui.motorwayStart !== null) { ui.motorwayStart = null; ui.preview = []; return; }
      const g = makeGesture('erase', e, tile);
      begin(e, g);
      if (tile) eraseTiles([tile]);
      return;
    }

    // left button
    if (spaceDown) { spaceUsed = true; begin(e, makeGesture('pan', e, tile)); return; }

    switch (ui.tool) {
      case 'road':
        begin(e, makeGesture('road', e, tile));
        return;
      case 'erase': {
        const g = makeGesture('erase', e, tile);
        begin(e, g);
        if (tile) eraseTiles([tile]);
        return;
      }
      case 'motorway':
        if (tile) motorwayClick(tile);
        return;
      case 'roundabout':
        if (tile) api.actions.placeSpecial(tileIndex(tile), 'roundabout');
        return;
      case 'inspect': {
        const b = tile ? api.buildingAt(tileIndex(tile)) : null;
        if (b) { ui.selected = b; return; }
        ui.selected = null;
        begin(e, makeGesture('pan', e, tile));
        return;
      }
    }
  };

  const onPointerMove = (e: PointerEvent): void => {
    const tile = tileAtClient(e);
    ui.hoverTile = tile ? { x: tile.x, y: tile.y } : null;
    updateMotorwayPreview(tile);

    const g = gesture;
    if (!g || e.pointerId !== g.pointerId) return;
    if (e.buttons === 0) { endGesture(); return; } // button released without a pointerup

    switch (g.mode) {
      case 'pan': {
        const z = ui.camera.zoom;
        ui.camera.x -= (e.clientX - g.lastX) / z;
        ui.camera.y -= (e.clientY - g.lastY) / z;
        g.lastX = e.clientX;
        g.lastY = e.clientY;
        clampCamera();
        return;
      }
      case 'road':
        if (tile) roadStep(g, tile);
        return;
      case 'erase':
        if (tile) eraseTiles(stepTiles(g, tile));
        return;
    }
  };

  const onPointerUp = (e: PointerEvent): void => {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    endGesture();
  };

  const onPointerCancel = (e: PointerEvent): void => {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    endGesture();
  };

  const onPointerLeave = (): void => {
    if (!gesture) ui.hoverTile = null;
  };

  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const vw = canvas.clientWidth, vh = canvas.clientHeight;
    zoomAt(ui.camera, Math.pow(1.0015, -e.deltaY), sx, sy, vw, vh);
    const tile = tileAtClient(e);
    ui.hoverTile = tile ? { x: tile.x, y: tile.y } : null;
  };

  const onContextMenu = (e: Event): void => { e.preventDefault(); };

  const onMouseDown = (e: MouseEvent): void => {
    if (e.button === 1) e.preventDefault(); // no middle-click autoscroll
  };

  // ----------------------------------------------------------- keyboard ----
  function setTool(tool: ToolId): void {
    if (ui.tool !== tool) api.sfx('click');
    ui.tool = tool;
    ui.motorwayStart = null;
    ui.preview = [];
    updateCursor();
  }

  function panKeys(dx: number, dy: number): void {
    ui.camera.x += dx;
    ui.camera.y += dy;
    clampCamera();
  }

  function zoomCentre(factor: number): void {
    zoomAt(ui.camera, factor, canvas.clientWidth / 2, canvas.clientHeight / 2, canvas.clientWidth, canvas.clientHeight);
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (isTextTarget(e.target)) return;

    if (e.key === ' ') {
      e.preventDefault();
      if (e.repeat || spaceDown || blocked()) return;
      spaceDown = true;
      spaceUsed = false;
      return;
    }

    if (blocked()) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    const tool = TOOL_KEYS.get(key);
    if (tool) { setTool(tool); return; }

    switch (key) {
      case ',': api.actions.setSpeed(1); return;
      case '.': api.actions.setSpeed(2); return;
      case 'F1': e.preventDefault(); api.actions.setSpeed(1); return;
      case 'F2': e.preventDefault(); api.actions.setSpeed(2); return;
      case 'F3': e.preventDefault(); api.actions.setSpeed(4); return;
      case 'h': ui.heatmap = !ui.heatmap; return;
      case 'g': api.actions.toggleGrowth(); return;
      case 'Tab': e.preventDefault(); ui.showStats = !ui.showStats; return;
      case 'ArrowLeft': e.preventDefault(); panKeys(-ARROW_PAN_TILES, 0); return;
      case 'ArrowRight': e.preventDefault(); panKeys(ARROW_PAN_TILES, 0); return;
      case 'ArrowUp': e.preventDefault(); panKeys(0, -ARROW_PAN_TILES); return;
      case 'ArrowDown': e.preventDefault(); panKeys(0, ARROW_PAN_TILES); return;
      case '+': case '=': zoomCentre(ZOOM_STEP); return;
      case '-': case '_': zoomCentre(1 / ZOOM_STEP); return;
      default:
        return;
    }
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.key !== ' ' || !spaceDown) return;
    spaceDown = false;
    if (spaceUsed || blocked()) return;
    const sp = api.state.time.speed;
    if (sp !== 0) {
      rememberedSpeed = sp;
      api.actions.setSpeed(0);
    } else {
      api.actions.setSpeed(rememberedSpeed);
    }
  };

  const onBlur = (): void => {
    spaceDown = false;
    spaceUsed = false;
  };

  // ------------------------------------------------------------ wiring ----
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('mousedown', onMouseDown);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  updateCursor();

  return () => {
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerCancel);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onContextMenu);
    canvas.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    gesture = null;
  };
}
