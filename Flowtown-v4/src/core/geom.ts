// v4 shared geometry. Orchestrator-owned. Traffic (car positions) and the renderer (drawing) MUST both
// use these so cars stay exactly on the drawn motorway curve and roundabout ring.
import { MOTORWAY_BEND, ROUNDABOUT_RING_R } from '../config';

export interface Pt { x: number; y: number; }

/** Quadratic Bézier for a motorway between tile indices a and b (any order).
 *  The curve always bends to the same side for the same pair: it is defined from the smaller index
 *  to the larger one, with the control point pushed to the LEFT of that direction by MOTORWAY_BEND × length. */
export function motorwayCurve(a: number, b: number, w: number): { p0: Pt; c: Pt; p1: Pt } {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const p0 = { x: (lo % w) + 0.5, y: Math.floor(lo / w) + 0.5 };
  const p1 = { x: (hi % w) + 0.5, y: Math.floor(hi / w) + 0.5 };
  const dx = p1.x - p0.x, dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy) || 1;
  // left normal of (dx,dy) in screen coords (y down) is (dy, -dx)
  const k = MOTORWAY_BEND * len;
  const c = { x: (p0.x + p1.x) / 2 + (dy / len) * k, y: (p0.y + p1.y) / 2 + (-dx / len) * k };
  return { p0, c, p1 };
}

export function quadPoint(p0: Pt, c: Pt, p1: Pt, t: number): Pt {
  const u = 1 - t;
  return { x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x, y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y };
}
export function quadTangentAngle(p0: Pt, c: Pt, p1: Pt, t: number): number {
  const dx = 2 * (1 - t) * (c.x - p0.x) + 2 * t * (p1.x - c.x);
  const dy = 2 * (1 - t) * (c.y - p0.y) + 2 * t * (p1.y - c.y);
  return Math.atan2(dy, dx);
}
/** arc length of a quadratic Bézier (16-step polyline; plenty for gentle curves) */
export function quadLength(p0: Pt, c: Pt, p1: Pt): number {
  let L = 0, prev = p0;
  for (let i = 1; i <= 16; i++) { const q = quadPoint(p0, c, p1, i / 16); L += Math.hypot(q.x - prev.x, q.y - prev.y); prev = q; }
  return L;
}

/** Position on a motorway when a car travels FROM tile `from` TO tile `to` with progress t in 0..1 */
export function motorwayPos(from: number, to: number, w: number, t: number): { x: number; y: number; angle: number } {
  const { p0, c, p1 } = motorwayCurve(from, to, w);
  const forward = from < to;
  const tt = forward ? t : 1 - t;
  const p = quadPoint(p0, c, p1, tt);
  let ang = quadTangentAngle(p0, c, p1, tt);
  if (!forward) ang += Math.PI;
  return { x: p.x, y: p.y, angle: ang };
}

/** Roundabout ring: cars circulate COUNTER-CLOCKWISE as seen on screen (right-hand traffic).
 *  With screen y pointing down, that means the polar angle (atan2(dy,dx)) DECREASES while driving.
 *  Entry point = centre + R * (unit vector toward where the car comes FROM),
 *  exit point  = centre + R * (unit vector toward where the car goes TO).
 *  Returns the point at fraction s (0..1) of the arc from entry to exit, plus the heading. */
export function roundaboutArc(cx: number, cy: number, fromAngle: number, toAngle: number, s: number): { x: number; y: number; angle: number } {
  // sweep negative (counter-clockwise on screen); ensure a sweep in (0, 2π]
  let sweep = fromAngle - toAngle;
  while (sweep <= 0.05) sweep += Math.PI * 2;
  while (sweep > Math.PI * 2) sweep -= Math.PI * 2;
  const a = fromAngle - sweep * s;
  const R = ROUNDABOUT_RING_R;
  // heading is tangent in the direction of decreasing angle: derivative of (cos a, sin a) w.r.t. -a
  return { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a), angle: Math.atan2(-Math.cos(a), Math.sin(a)) };
}
/** length of that arc (for speed-correct animation) */
export function roundaboutArcLength(fromAngle: number, toAngle: number): number {
  let sweep = fromAngle - toAngle;
  while (sweep <= 0.05) sweep += Math.PI * 2;
  while (sweep > Math.PI * 2) sweep -= Math.PI * 2;
  return sweep * ROUNDABOUT_RING_R;
}
