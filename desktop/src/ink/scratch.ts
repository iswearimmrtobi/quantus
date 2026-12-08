/**
 * Scribble to delete (plans/hand-drawn-circuits.md, E3): scribbling back and forth over a part, a
 * wire or a note deletes it. Ported from RInk's `scratch.rs` (GPL-3.0), relicensed under MIT by its
 * author.
 *
 * `isScratch` classifies a finished stroke:
 * 1. Its main direction is the principal axis of its path (segments weighted by length), and its
 *    extent along that axis is at least `minSize`.
 * 2. Along that axis the pen must turn back at least `minReversals` times, each time after
 *    travelling `minPass` of the extent (so wobbles don't count), and sharply: the path just before
 *    and just after the turn (`turnWindow` of the extent each) point at least `minTurn` apart.
 *    Circling a thing turns back too, but around the ends of an ellipse, about 100° to 126°, while
 *    a scribble's turns are 160–180°.
 *
 * A resistor's zigzag runs along its main axis: its back-and-forth is across it, so it is no
 * scratch. What a scratch covers is the editor's (`schematic/scribble.ts`); a scribble over
 * nothing is ink.
 */

import type { XY } from './strokes';

export interface ScratchParams {
  /** Turns back along the main axis, at least. */
  minReversals: number;
  /** How far the pen must travel back from a turn for it to count, as a fraction of the extent. */
  minPass: number;
  /** Smallest angle (radians) between the path before and after a turn. */
  minTurn: number;
  /** Length of the path before and after a turn that its angle is measured over, as a fraction of the extent. */
  turnWindow: number;
  /** Smallest extent along the main axis, screen px (divided by the zoom). */
  minSize: number;
}

/** RInk's thresholds; tune them with the corpus' scribble class. */
export const SCRATCH_PARAMS: ScratchParams = {
  minReversals: 4,
  minPass: 0.4,
  minTurn: (140 * Math.PI) / 180,
  turnWindow: 0.15,
  minSize: 16,
};

/** Whether the stroke through `points` (drawing coordinates, at `zoom`) is a scribble. */
export function isScratch(points: readonly XY[], zoom = 1, params: ScratchParams = SCRATCH_PARAMS): boolean {
  const axis = mainAxis(points);
  if (!axis) return false;
  const along = points.map((p) => p.x * axis.x + p.y * axis.y);
  const extent = Math.max(...along) - Math.min(...along);
  if (extent <= 0 || extent < params.minSize / zoom) return false;
  const distance = cumulativeLength(points);
  const window = params.turnWindow * extent;
  const sharp = reversals(along, params.minPass * extent).filter((i) => turnAt(points, distance, i, window) >= params.minTurn);
  return sharp.length >= params.minReversals;
}

/**
 * The unit direction the path through `points` spreads along most: the principal axis of its
 * segments, weighted by their length. Null for a path without length.
 */
function mainAxis(points: readonly XY[]): XY | null {
  const segments: { m: XY; len: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    segments.push({ m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, len: Math.hypot(b.x - a.x, b.y - a.y) });
  }
  const total = segments.reduce((sum, s) => sum + s.len, 0);
  if (total <= 0) return null;
  const mean = segments.reduce((acc, s) => ({ x: acc.x + s.m.x * s.len, y: acc.y + s.m.y * s.len }), { x: 0, y: 0 });
  mean.x /= total;
  mean.y /= total;
  let [xx, xy, yy] = [0, 0, 0];
  for (const { m, len } of segments) {
    const [dx, dy] = [m.x - mean.x, m.y - mean.y];
    xx += dx * dx * len;
    xy += dx * dy * len;
    yy += dy * dy * len;
  }
  // The angle of the covariance's major eigenvector.
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

/** Path length from the first point to each point. */
function cumulativeLength(points: readonly XY[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  return out;
}

/** Indices where `along` turns back after having moved at least `minPass` one way: the extreme before each retreat of `minPass`. */
function reversals(along: readonly number[], minPass: number): number[] {
  const out: number[] = [];
  let [lo, hi] = [0, 0];
  // The direction once known (+1 or -1) and its running extreme.
  let dir = 0;
  let extreme = 0;
  along.forEach((s, i) => {
    if (dir === 0) {
      if (s > along[hi]) hi = i;
      if (s < along[lo]) lo = i;
      if (along[hi] - along[lo] >= minPass) [dir, extreme] = hi > lo ? [1, hi] : [-1, lo];
    } else if ((s - along[extreme]) * dir >= 0) {
      extreme = i;
    } else if ((along[extreme] - s) * dir >= minPass) {
      out.push(extreme);
      dir = -dir;
      extreme = i;
    }
  });
  return out;
}

/** The angle (radians, 0 to π) between the path's direction over `window` before point `i` and over `window` after it. */
function turnAt(points: readonly XY[], distance: readonly number[], i: number, window: number): number {
  let before = points[0];
  for (let k = i - 1; k >= 0; k--) {
    if (distance[i] - distance[k] >= window) {
      before = points[k];
      break;
    }
  }
  let after = points[points.length - 1];
  for (let k = i + 1; k < points.length; k++) {
    if (distance[k] - distance[i] >= window) {
      after = points[k];
      break;
    }
  }
  const a = { x: points[i].x - before.x, y: points[i].y - before.y };
  const b = { x: after.x - points[i].x, y: after.y - points[i].y };
  const [la, lb] = [Math.hypot(a.x, a.y), Math.hypot(b.x, b.y)];
  if (la <= 0 || lb <= 0) return 0;
  return Math.acos(Math.min(1, Math.max(-1, (a.x * b.x + a.y * b.y) / (la * lb))));
}
