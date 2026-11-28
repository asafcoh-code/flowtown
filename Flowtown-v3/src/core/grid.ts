// Grid helpers. Orchestrator-owned.
import type { TilePos, Terrain } from '../types';

export const idx = (x: number, y: number, w: number): number => y * w + x;
export const posOf = (i: number, w: number): TilePos => ({ x: i % w, y: Math.floor(i / w) });
export const inBounds = (x: number, y: number, t: Terrain): boolean => x >= 0 && y >= 0 && x < t.width && y < t.height;
export const tileAt = (t: Terrain, x: number, y: number): number => (inBounds(x, y, t) ? t.tiles[y * t.width + x] : -1);

/** 8 neighbour offsets, orthogonal first */
export const DIRS8: ReadonlyArray<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** true if tiles a and b (indices) are 8-neighbours */
export function isAdjacent8(a: number, b: number, w: number): boolean {
  if (a === b) return false;
  const pa = posOf(a, w), pb = posOf(b, w);
  return Math.abs(pa.x - pb.x) <= 1 && Math.abs(pa.y - pb.y) <= 1;
}
export function isDiagonal(a: number, b: number, w: number): boolean {
  const pa = posOf(a, w), pb = posOf(b, w);
  return pa.x !== pb.x && pa.y !== pb.y;
}
/** euclidean distance between tile centers */
export function tileDist(a: number, b: number, w: number): number {
  const pa = posOf(a, w), pb = posOf(b, w);
  return Math.hypot(pa.x - pb.x, pa.y - pb.y);
}
/** world-space center of tile index */
export const centerOf = (i: number, w: number): { x: number; y: number } => ({ x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5 });

/** Bresenham-like supercover in 8-connectivity: tiles from a to b inclusive, each step 8-adjacent */
export function lineTiles(ax: number, ay: number, bx: number, by: number): TilePos[] {
  const out: TilePos[] = [];
  let x = ax, y = ay;
  out.push({ x, y });
  while (x !== bx || y !== by) {
    x += Math.sign(bx - x);
    y += Math.sign(by - y);
    // prefer straight lines: if one axis already aligned only the other moves (sign handles it)
    out.push({ x, y });
  }
  return out;
}

export const edgeKey = (a: number, b: number): string => (a < b ? `${a}-${b}` : `${b}-${a}`);
