// Camera math. Orchestrator-owned. World units = tiles.
import type { Camera } from '../types';

/** world (tile units) -> screen CSS pixels */
export function worldToScreen(cam: Camera, wx: number, wy: number, vw: number, vh: number): { x: number; y: number } {
  return { x: (wx - cam.x) * cam.zoom + vw / 2, y: (wy - cam.y) * cam.zoom + vh / 2 };
}
/** screen CSS pixels -> world (tile units) */
export function screenToWorld(cam: Camera, sx: number, sy: number, vw: number, vh: number): { x: number; y: number } {
  return { x: (sx - vw / 2) / cam.zoom + cam.x, y: (sy - vh / 2) / cam.zoom + cam.y };
}
/** fit the whole map into the viewport with some margin */
export function fitCamera(cam: Camera, mapW: number, mapH: number, vw: number, vh: number): void {
  cam.x = mapW / 2; cam.y = mapH / 2;
  cam.zoom = Math.max(8, Math.min((vw - 80) / mapW, (vh - 160) / mapH));
}
export const MIN_ZOOM = 8;
export const MAX_ZOOM = 90;
/** zoom keeping the world point under (sx,sy) fixed */
export function zoomAt(cam: Camera, factor: number, sx: number, sy: number, vw: number, vh: number): void {
  const before = screenToWorld(cam, sx, sy, vw, vh);
  cam.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * factor));
  const after = screenToWorld(cam, sx, sy, vw, vh);
  cam.x += before.x - after.x; cam.y += before.y - after.y;
}
