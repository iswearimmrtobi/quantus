import type { Point } from './geometry';
import { zoomedAbout, type View } from './view';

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
 * Whether a press that went down at `start` and was let go at `now` (ms, `performance.now()` and
 * event time stamps) without moving was a tap: a hold let go opens nothing.
 */
export const isTap = (start: number, now: number) => now - start < HOLD;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Whether a pointer moved from `from` to `to` (screen px) is still within a tap's tolerance. */
export const withinSlop = (from: Point, to: Point) => distance(from, to) < TAP_SLOP;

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
