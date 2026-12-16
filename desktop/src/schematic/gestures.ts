import type { Point } from './geometry';
import { zoomedAbout, type View } from './view';
import { INK_PARAMS } from '../ink/params';
import { isBounce, type Stroke } from '../ink/strokes';

/**
 * Touch on the canvas (design/ink.md §2): one finger pans on empty canvas or works as the mouse on
 * a part; held still it starts a selection rectangle; two fingers pan and zoom.
 */

/** How far a finger may move, screen px, and still count as a tap or a hold. */
export const TAP_SLOP = 4;
/** The longest press, ms, that still counts as a tap of the pen. */
export const TAP_TIME = 250;
/** How long a finger must rest, ms, before a hold starts a selection rectangle (a pen's: a move, a wire or a rectangle). */
export const HOLD = 400;

/**
 * Whether the pen stroke `next` (drawing coordinates) is a bounce at the end of `last`: the pen
 * touching down again as it lifts (design/ink.md §4.1), which would otherwise be a tap. The gap is
 * in screen px, so it follows `zoom`.
 */
export const isPenBounce = (last: Stroke | null, next: Stroke, zoom: number) =>
  !!last && isBounce(last, next, { ...INK_PARAMS, bounceGap: INK_PARAMS.bounceGap / zoom });

/**
 * Whether a press that went down at `start` and was let go at `now` (ms, `performance.now()` and
 * event time stamps) without moving was a tap: a hold let go opens nothing.
 */
export const isTap = (start: number, now: number) => now - start < HOLD;

/** How close, screen px, a pen stroke's end must come to its start to close a loop (a lasso). */
export const LOOP_GAP = 24;
/** The shortest loop, screen px, that counts as a lasso. */
export const LOOP_LENGTH = 60;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Whether a pointer moved from `from` to `to` (screen px) is still within a tap's tolerance. */
export const withinSlop = (from: Point, to: Point) => distance(from, to) < TAP_SLOP;

/**
 * Forgets the touches of `pointers` (by `pointerId`): with a pen down or near, a touch still down
 * is the palm, even one that came before the pen was seen. Returns the ids it forgot.
 */
export function forgetTouches(pointers: Map<number, { type: string }>): number[] {
  const touches = [...pointers].filter(([, p]) => p.type === 'touch').map(([id]) => id);
  for (const id of touches) pointers.delete(id);
  return touches;
}

/**
 * The view after two fingers went from `from` to `to` (canvas px), starting from `origin`: moved
 * with their midpoint and zoomed by how far they spread, so that the drawing under the midpoint at
 * the start stays under it. Fingers that met give no zoom.
 */
export function pinched(origin: View, from: [Point, Point], to: [Point, Point]): View {
  const [start, now] = [midpoint(...from), midpoint(...to)];
  const panned = { ...origin, x: origin.x + now.x - start.x, y: origin.y + now.y - start.y };
  const [before, after] = [distance(...from), distance(...to)];
  const factor = before > 0 && after > 0 ? after / before : 1;
  return zoomedAbout(panned, factor, now);
}

/**
 * Whether a pen stroke (drawing coordinates, at `zoom`) closes on itself, so it may be a lasso: its
 * end within `LOOP_GAP` screen px of its start, and its path at least `LOOP_LENGTH` and three times
 * that gap long.
 */
export function closedLoop(points: Point[], zoom: number): boolean {
  if (points.length < 3) return false;
  const gap = distance(points[0], points[points.length - 1]) * zoom;
  let length = 0;
  for (let k = 1; k < points.length; k++) length += distance(points[k - 1], points[k]) * zoom;
  return gap <= LOOP_GAP && length >= LOOP_LENGTH && length >= 3 * gap;
}
