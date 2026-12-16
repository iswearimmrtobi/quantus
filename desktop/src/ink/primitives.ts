/**
 * Primitives (plans/hand-drawn-circuits.md, recogniser layer 2): what one stroke looks like. Each
 * fitter returns a score from 0 to 1 and the fitted geometry, or null where the shape cannot fit at
 * all; `primitives` runs them all and ranks what fits. Symbols (layer 3) are arrangements of these.
 *
 * Strokes come in drawing coordinates; `zoom` only scales the sizes meant in screen px (a dot, a
 * scribble's least size). Every threshold is in `InkParams`.
 */

import { INK_PARAMS, type InkParams } from './params';
import { isScratch } from './scratch';
import {
  boxOf,
  corners,
  diagonalOf,
  distance,
  fitEllipse,
  minAreaRect,
  outlineDistance,
  pathLength,
  radialError,
  resampled,
  segmentDistance,
  simplify,
  smoothed,
  turn,
  type Box,
  type EllipseFit,
  type OrientedRect,
  type Stroke,
  type XY,
} from './strokes';

/** A straight stroke from `a` to `b`. */
export interface LinePrimitive {
  kind: 'line';
  score: number;
  a: XY;
  b: XY;
}

/** An open stroke of a few straight pieces through `points` (at least three). */
export interface PolylinePrimitive {
  kind: 'polyline';
  score: number;
  points: XY[];
}

/** A closed round stroke: a circle when `rx` and `ry` are near. */
export interface EllipsePrimitive {
  kind: 'ellipse';
  score: number;
  ellipse: EllipseFit;
}

/** A closed stroke with four right corners. */
export interface RectanglePrimitive {
  kind: 'rectangle';
  score: number;
  rect: OrientedRect;
}

/** A stroke from `a` to `b` swinging to alternate sides `peaks` times; its body runs from `from` to `to`. */
export interface ZigzagPrimitive {
  kind: 'zigzag';
  score: number;
  a: XY;
  b: XY;
  from: XY;
  to: XY;
  peaks: number;
  /** The mean reach of a peak from the line `a`–`b`. */
  amplitude: number;
}

/** A stroke from `a` to `b` with `loops` loops or arcs to one side; its body runs from `from` to `to`. */
export interface CoilPrimitive {
  kind: 'coil';
  score: number;
  a: XY;
  b: XY;
  from: XY;
  to: XY;
  loops: number;
  /** Half the mean height of a loop. */
  radius: number;
}

/** A stroke too small to be anything else. */
export interface DotPrimitive {
  kind: 'dot';
  score: number;
  at: XY;
  /** The diagonal of its box. */
  size: number;
}

/** A shaft from `tail` to `tip` with a head at `tip`. */
export interface ArrowPrimitive {
  kind: 'arrow';
  score: number;
  tail: XY;
  tip: XY;
}

/** Back and forth over `box` (see `isScratch`). */
export interface ScribblePrimitive {
  kind: 'scribble';
  score: number;
  box: Box;
}

export type Primitive =
  | LinePrimitive
  | PolylinePrimitive
  | EllipsePrimitive
  | RectanglePrimitive
  | ZigzagPrimitive
  | CoilPrimitive
  | DotPrimitive
  | ArrowPrimitive
  | ScribblePrimitive;

export type PrimitiveKind = Primitive['kind'];

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const sub = (a: XY, b: XY): XY => ({ x: a.x - b.x, y: a.y - b.y });
const lerp = (a: XY, b: XY, s: number): XY => ({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s });
const mean = (values: readonly number[]) => values.reduce((s, v) => s + v, 0) / values.length;

/** The angle (radians, 0 to π) between directions `u` and `v`. */
const angleBetween = (u: XY, v: XY) => Math.abs(turn(u, v));

/** The coefficient of variation of `values` (0 when they are all equal). */
function spread(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  if (m === 0) return 0;
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2))) / Math.abs(m);
}

/** `stroke` as the fitters take it: resampled to `spacing` and smoothed. */
export function prepared(stroke: Stroke, params: InkParams = INK_PARAMS): Stroke {
  if (stroke.length < 2) return stroke.slice();
  return smoothed(resampled(stroke, params.spacing), params.smoothing);
}

/** Whether the stroke ends near where it started (within `closeGap` of its box's diagonal). */
export function isClosed(points: readonly XY[], params: InkParams = INK_PARAMS): boolean {
  if (points.length < 3) return false;
  const diagonal = diagonalOf(boxOf(points));
  return diagonal > 0 && distance(points[0], points[points.length - 1]) <= params.closeGap * diagonal;
}

/** The distance from `p` to the polyline through `vertices`. */
function polylineDistance(vertices: readonly XY[], p: XY): number {
  let best = Infinity;
  for (let i = 1; i < vertices.length; i++) best = Math.min(best, segmentDistance(vertices[i - 1], vertices[i], p));
  return best;
}

/** A dot: a stroke whose box is within `dotSize` screen px. */
export function fitDot(points: readonly XY[], zoom = 1, params: InkParams = INK_PARAMS): DotPrimitive | null {
  if (!points.length) return null;
  const box = boxOf(points);
  const size = diagonalOf(box);
  const most = params.dotSize / zoom;
  if (size > most) return null;
  return { kind: 'dot', score: 1 - (0.5 * size) / most, at: { x: box.x + box.w / 2, y: box.y + box.h / 2 }, size };
}

/**
 * A line from the first point to the last: scored by the farthest point from that chord (relative
 * to its length, against `lineDeviation`), and by how little the path runs back and forth along it.
 */
export function fitLine(points: readonly XY[], params: InkParams = INK_PARAMS): LinePrimitive | null {
  if (points.length < 2) return null;
  const [a, b] = [points[0], points[points.length - 1]];
  const chord = distance(a, b);
  if (!(chord > 0)) return null;
  const deviation = Math.max(...points.map((p) => segmentDistance(a, b, p))) / chord;
  const detour = pathLength(points) / chord - 1;
  const score = clamp01(1 - deviation / params.lineDeviation) * clamp01(1 - detour / params.lineDetour);
  return score > 0 ? { kind: 'line', score, a, b } : null;
}

/**
 * The vertices of the open stroke `points`: RDP, then turns under `cornerMinTurn` dropped and a
 * short hook at either end (under `cornerMerge` of the diagonal and `hookMax`) folded into the piece
 * beside it.
 */
export function vertices(points: readonly XY[], params: InkParams = INK_PARAMS): XY[] {
  const diagonal = diagonalOf(boxOf(points));
  let v: XY[] = simplify(points, params.simplifyEpsilon * diagonal);
  const short = Math.min(params.cornerMerge * diagonal, params.hookMax);
  while (v.length > 2 && distance(v[0], v[1]) < short) v = [v[0], ...v.slice(2)];
  while (v.length > 2 && distance(v[v.length - 1], v[v.length - 2]) < short) v = [...v.slice(0, -2), v[v.length - 1]];
  for (;;) {
    if (v.length < 3) return v;
    let [weakest, least] = [-1, Infinity];
    for (let i = 1; i < v.length - 1; i++) {
      const t = Math.abs(turn(sub(v[i], v[i - 1]), sub(v[i + 1], v[i])));
      if (t < least) [weakest, least] = [i, t];
    }
    if (least >= params.cornerMinTurn) return v;
    v = [...v.slice(0, weakest), ...v.slice(weakest + 1)];
  }
}

/**
 * An open polyline of 2 to `polylineMaxSegments` pieces: scored by the farthest point from it
 * (relative to the box's diagonal, against `polylineDeviation`).
 */
export function fitPolyline(points: readonly XY[], params: InkParams = INK_PARAMS): PolylinePrimitive | null {
  if (points.length < 3 || isClosed(points, params)) return null;
  const v = vertices(points, params);
  if (v.length < 3 || v.length - 1 > params.polylineMaxSegments) return null;
  const diagonal = diagonalOf(boxOf(points));
  const deviation = Math.max(...points.map((p) => polylineDistance(v, p))) / diagonal;
  const score = clamp01(1 - deviation / params.polylineDeviation);
  return score > 0 ? { kind: 'polyline', score, points: v } : null;
}

/**
 * `points` cut where they come back closest to their start, when they run on past it (a circle
 * drawn round more than once); null when they never come back within `closeGap`.
 */
function closedPart(points: readonly XY[], params: InkParams): readonly XY[] | null {
  if (isClosed(points, params)) return points;
  if (points.length < 8) return null;
  const diagonal = diagonalOf(boxOf(points));
  // Look in the last half only, and only once the stroke has gone a third of its box away.
  let [best, at, gone] = [Infinity, -1, false];
  for (let i = 1; i < points.length; i++) {
    const d = distance(points[i], points[0]);
    if (d > 0.6 * diagonal) gone = true;
    if (gone && i >= points.length / 2 && d < best) [best, at] = [d, i];
  }
  return at > 0 && best <= params.closeGap * diagonal ? points.slice(0, at + 1) : null;
}

/** A closed ellipse: scored by the mean radial error of the points (against `ellipseError`). */
export function fitEllipseShape(all: readonly XY[], params: InkParams = INK_PARAMS): EllipsePrimitive | null {
  const points = closedPart(all, params);
  if (!points) return null;
  // Boxy: a U or a C, three sides of a box, closed only by the gap rule, hugs its rectangle.
  const rect = minAreaRect(points);
  const boxy = rect ? mean(points.map((p) => Math.abs(outlineDistance(rect, p)))) / Math.hypot(rect.w, rect.h) : 1;

  const ellipse = fitEllipse(points);
  if (!ellipse) return null;
  const error = mean(points.map((p) => radialError(ellipse, p)));
  const score = clamp01(1 - error / params.ellipseError);
  // A circle stays about 3.5 % of the diagonal off its rectangle's outline, a box's sides lie on it.
  if (boxy < 0.022 || (boxy < 0.03 && score < 0.5)) return null;
  return score > 0 ? { kind: 'ellipse', score, ellipse } : null;
}

/**
 * A closed rectangle: four corners turning the same way, each within `rectangleTurn` of a right
 * angle, and the points near the smallest rectangle around them (the mean distance relative to the
 * diagonal, against `rectangleError`).
 */
export function fitRectangle(points: readonly XY[], params: InkParams = INK_PARAMS): RectanglePrimitive | null {
  if (!isClosed(points, params)) return null;
  const found = corners(points, params);
  if (found.length !== 4 || !found.every((c) => Math.sign(c.turn) === Math.sign(found[0].turn))) return null;
  const rect = minAreaRect(points);
  if (!rect) return null;
  const square = Math.min(...found.map((c) => clamp01(1 - Math.abs(Math.abs(c.turn) - Math.PI / 2) / params.rectangleTurn)));
  const error = mean(points.map((p) => Math.abs(outlineDistance(rect, p)))) / Math.hypot(rect.w, rect.h);
  const score = square * clamp01(1 - error / params.rectangleError);
  return score > 0 ? { kind: 'rectangle', score, rect } : null;
}

/** An open stroke measured along the line from its first point `a` to its last `b`, and across it. */
export interface Swings {
  a: XY;
  b: XY;
  length: number;
  along: number[];
  across: number[];
  /** Where the stroke turns back across the line, as indices into the points, in order. */
  extremes: number[];
}

/**
 * The swings of the open stroke `points` across the line from its first point to its last: the
 * points where it turns back after moving at least half its widest reach (`swingRetreat`). Null when
 * it never leaves that line by `swingMin` of its length.
 */
export function swings(points: readonly XY[], params: InkParams = INK_PARAMS, centred = false): Swings | null {
  if (points.length < 3) return null;
  const [a, b] = [points[0], points[points.length - 1]];
  const length = distance(a, b);
  if (!(length > 0)) return null;
  const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const along = points.map((p) => (p.x - a.x) * u.x + (p.y - a.y) * u.y);
  let across = points.map((p) => -(p.x - a.x) * u.y + (p.y - a.y) * u.x);
  if (centred) {
    // Across from the least-squares line through the points (along → across): a zigzag begun or
    // ended at a peak has its ends off its middle, and the line between them tilted.
    const [ma, mc] = [mean(along), mean(across)];
    const sxx = along.reduce((s, v) => s + (v - ma) ** 2, 0);
    const slope = sxx > 0 ? along.reduce((s, v, i) => s + (v - ma) * (across[i] - mc), 0) / sxx : 0;
    across = across.map((v, i) => v - mc - slope * (along[i] - ma));
  }
  const reach = Math.max(...across.map(Math.abs));
  if (reach < params.swingMin * length) return null;
  const retreat = params.swingRetreat * reach;
  const extremes: number[] = [];
  let [lo, hi, dir, extreme] = [0, 0, 0, 0];
  across.forEach((v, i) => {
    if (dir === 0) {
      if (v > across[hi]) hi = i;
      if (v < across[lo]) lo = i;
      if (across[hi] - across[lo] >= retreat) [dir, extreme] = hi > lo ? [1, hi] : [-1, lo];
    } else if ((v - across[extreme]) * dir >= 0) {
      extreme = i;
    } else if ((across[extreme] - v) * dir >= retreat) {
      extremes.push(extreme);
      [dir, extreme] = [-dir, i];
    }
  });
  return { a, b, length, along, across, extremes };
}

/**
 * How sharp the tops of a row are, in radians: the mean turn at each top between the stroke a short
 * way (an eighth of the period, along the line) before it and after it. A zigzag's teeth turn
 * nearly all their angle there; a coil's round arcs only a little.
 */
export function sharpness(points: readonly XY[], s: Swings, tops: readonly number[]): number {
  const period = tops.length > 1 ? (s.along[tops[tops.length - 1]] - s.along[tops[0]]) / (tops.length - 1) : s.length;
  const reach = 0.125 * period;
  const turns = tops.map((t) => {
    let [i, j] = [t, t];
    while (i > 0 && distance(points[i - 1], points[t]) <= reach) i--;
    while (j < points.length - 1 && distance(points[j + 1], points[t]) <= reach) j++;
    if (i === t || j === t) return 0;
    const [u, v] = [sub(points[t], points[i]), sub(points[j], points[t])];
    return Math.abs(Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y));
  });
  return mean(turns);
}

/**
 * The sharpness (`sharpness`) of the tops on the side the stroke swings farthest from the line
 * between its ends, and of its other turns: a coil's arcs are round and its cusps sharp, a
 * zigzag's teeth sharp on both sides. Null without a row of two tops, or when they are closer than
 * ten resampling steps.
 */
export function roundness(points: readonly XY[], params: InkParams = INK_PARAMS): { tops: number; others: number } | null {
  const s = swings(points, params);
  if (!s || s.extremes.length < 3) return null;
  const reach = Math.max(...s.across.map(Math.abs));
  const big = s.extremes.reduce((b, e) => (Math.abs(s.across[e]) > Math.abs(s.across[b]) ? e : b), s.extremes[0]);
  const side = Math.sign(s.across[big]);
  const tops = s.extremes.filter((e) => s.across[e] * side >= params.peakReach * reach);
  const others = s.extremes.filter((e) => !tops.includes(e));
  if (tops.length < 2) return null;
  // Teeth only a few resampled points wide are rounded by the smoothing: too small to tell.
  if ((s.along[tops[tops.length - 1]] - s.along[tops[0]]) / (tops.length - 1) < 10 * params.spacing) return null;
  return { tops: sharpness(points, s, tops), others: others.length ? sharpness(points, s, others) : Math.PI };
}

/** The body of a row of evenly spaced swings at `at` (along the line), half a spacing past each end. */
function bodyOf(s: Swings, at: readonly number[]): { from: XY; to: XY } {
  const half = at.length > 1 ? (at[at.length - 1] - at[0]) / (at.length - 1) / 2 : 0;
  const [first, last] = [Math.max(0, at[0] - half), Math.min(s.length, at[at.length - 1] + half)];
  return { from: lerp(s.a, s.b, first / s.length), to: lerp(s.a, s.b, last / s.length) };
}

/**
 * A zigzag (an ANSI resistor): at least `zigzagMinPeaks` peaks to alternate sides of the line
 * between its ends, moving forward along it, scored by how even their spacing and reach are
 * (against `zigzagIrregularity`).
 */
export function fitZigzag(points: readonly XY[], params: InkParams = INK_PARAMS): ZigzagPrimitive | null {
  if (isClosed(points, params)) return null;
  const s = swings(points, params, true);
  if (!s) return null;
  const reach = Math.max(...s.across.map(Math.abs));
  // Weak swings at the ends are hooks; inside the row a small tooth is still a tooth.
  const strong = (i: number) => Math.abs(s.across[i]) >= params.peakReach * reach;
  const first = s.extremes.findIndex(strong);
  const last = s.extremes.length - 1 - [...s.extremes].reverse().findIndex(strong);
  if (first < 0) return null;
  const peaks = s.extremes.slice(first, last + 1);
  if (peaks.length < params.zigzagMinPeaks) return null;
  const at = peaks.map((i) => s.along[i]);
  // The period, from a peak to the next on the same side: a sawtooth (one flank steep, one
  // slanted) puts its peaks in pairs, unevenly spaced from one to the next but evenly by period.
  const gaps = at.slice(2).map((v, k) => v - at[k]);
  if (gaps.some((g) => g <= 0)) return null;
  // The steep flank may lean back a little: a peak may lie behind the one before by a quarter period.
  const back = 0.25 * mean(gaps);
  for (let k = 1; k < peaks.length; k++) {
    if (Math.sign(s.across[peaks[k]]) === Math.sign(s.across[peaks[k - 1]])) return null;
    if (at[k] < at[k - 1] - back) return null;
  }
  // The middle line through the midpoints of neighbouring peaks: the least-squares line leans
  // towards the side with one peak more.
  const mids = peaks.slice(1).map((p, k) => ({ x: (at[k] + at[k + 1]) / 2, y: (s.across[peaks[k]] + s.across[p]) / 2 }));
  const [mx, my] = [mean(mids.map((m) => m.x)), mean(mids.map((m) => m.y))];
  const sxx = mids.reduce((t, m) => t + (m.x - mx) ** 2, 0);
  const slope = sxx > 0 ? mids.reduce((t, m) => t + (m.x - mx) * (m.y - my), 0) / sxx : 0;
  const off = (i: number) => s.across[i] - my - slope * (s.along[i] - mx);
  const reaches = peaks.map((i) => Math.abs(off(i)));
  // A zigzag starts or ends on its middle line (where its leads go on); a coil's arcs, measured
  // from their middle, swing to both sides too, but its ends lie on the baseline, a whole reach off.
  if (Math.min(Math.abs(off(0)), Math.abs(off(s.across.length - 1))) > 0.5 * mean(reaches)) return null;
  // Round tops on the side it swings farthest to are a coil's arcs, not teeth.
  const round = roundness(points, params);
  if (round && round.tops < params.roundTop) return null;
  // Evenness from peak to peak, which does not hang on where the middle line lies.
  const heights = peaks.slice(1).map((p, k) => Math.abs(s.across[p] - s.across[peaks[k]]));
  const score = clamp01(1 - spread(gaps) / params.zigzagIrregularity) * clamp01(1 - spread(heights) / params.zigzagIrregularity);
  if (!(score > 0)) return null;
  return { kind: 'zigzag', score, a: s.a, b: s.b, ...bodyOf(s, at), peaks: peaks.length, amplitude: mean(heights) / 2 };
}

/**
 * A coil (an inductor drawn as loops or arcs): at least `coilMinLoops` swings to one side of the
 * line between its ends, coming back near it between them, scored by how even their spacing and
 * height are (against `zigzagIrregularity`).
 */
export function fitCoil(points: readonly XY[], params: InkParams = INK_PARAMS): CoilPrimitive | null {
  if (isClosed(points, params)) return null;
  const s = swings(points, params);
  if (!s) return null;
  const reach = Math.max(...s.across.map(Math.abs));
  const side = Math.sign(s.across[s.across.reduce((best, v, i) => (Math.abs(v) > Math.abs(s.across[best]) ? i : best), 0)]);
  const tops = s.extremes.filter((i) => s.across[i] * side >= params.peakReach * reach);
  const others = s.extremes.filter((i) => s.across[i] * side < params.peakReach * reach);
  if (tops.length < params.coilMinLoops) return null;
  // Teeth sharp on both sides are a zigzag's, drawn to one side.
  const round = roundness(points, params);
  if (round && Math.min(round.tops, round.others) >= params.sharpTooth) return null;
  // Between two tops the stroke comes back near the line, and never swings to the other side; past
  // round arcs, a cusp may overshoot it.
  const over = round && round.tops < params.roundTop ? params.coilCusp : params.coilBack;
  if (others.some((i) => s.across[i] * side < -over * reach)) return null;
  if (others.some((i) => s.across[i] * side > params.coilBack * reach)) return null;
  const at = tops.map((i) => s.along[i]);
  const gaps = at.slice(1).map((v, k) => v - at[k]);
  if (gaps.some((g) => g <= 0)) return null;
  const heights = tops.map((i) => Math.abs(s.across[i]));
  const score = clamp01(1 - spread(gaps) / params.zigzagIrregularity) * clamp01(1 - spread(heights) / params.zigzagIrregularity);
  if (!(score > 0)) return null;
  return { kind: 'coil', score, a: s.a, b: s.b, ...bodyOf(s, at), loops: tops.length, radius: mean(heights) / 2 };
}

/**
 * Whether `arm` (seen from `tip`) is a barb of an arrow whose shaft runs from `tail` to `tip`: it
 * points back along the shaft within `arrowAngle`, and reaches at most `arrowHead` of the shaft.
 * Returns the side it lies on (±1), or 0.
 */
function barb(tail: XY, tip: XY, arm: XY, params: InkParams): number {
  const back = sub(tail, tip);
  const out = sub(arm, tip);
  const shaft = Math.hypot(back.x, back.y);
  const reach = Math.hypot(out.x, out.y);
  if (reach < params.arrowTipNear * shaft || reach > params.arrowHead * shaft) return 0;
  if (angleBetween(back, out) > params.arrowAngle) return 0;
  return Math.sign(back.x * out.y - back.y * out.x) || 1;
}

/** The score of an arrow from its barbs' sides: two on both sides is sure, one is `arrowOneBarb`. */
const headScore = (sides: readonly number[], params: InkParams) => (sides.length >= 2 && new Set(sides).size === 2 ? 1 : sides.length ? params.arrowOneBarb : 0);

/**
 * An arrow in one stroke: the longest piece is the shaft, first or last, and every vertex past its
 * tip is the tip again or a barb.
 */
export function fitArrow(points: readonly XY[], params: InkParams = INK_PARAMS): ArrowPrimitive | null {
  if (points.length < 3) return null;
  const v = vertices(points, params);
  if (v.length < 3) return null;
  const lengths = v.slice(1).map((p, i) => distance(v[i], p));
  const longest = lengths.indexOf(Math.max(...lengths));
  const options: [XY, XY, XY[]][] = [];
  if (longest === 0) options.push([v[0], v[1], v.slice(2)]);
  if (longest === lengths.length - 1) options.push([v[v.length - 1], v[v.length - 2], v.slice(0, -2)]);
  let best: ArrowPrimitive | null = null;
  for (const [tail, tip, head] of options) {
    const shaft = distance(tail, tip);
    const sides: number[] = [];
    let ok = true;
    let reach = 0;
    for (const p of head) {
      if (distance(p, tip) < params.arrowTipNear * shaft) continue;
      const side = barb(tail, tip, p, params);
      if (!side) ok = false;
      else sides.push(side);
      reach = Math.max(reach, distance(p, tip));
    }
    // One short barb is a hook as the pen lifts (a plate's end), not a head.
    if (new Set(sides).size === 1 && reach < 2 * params.arrowTipNear * shaft) ok = false;
    const score = ok ? headScore(sides, params) : 0;
    if (score > (best?.score ?? 0)) best = { kind: 'arrow', score, tail, tip };
  }
  return best;
}

/**
 * An arrow drawn as a shaft and a separate head: `head` (prepared points) is a V whose point lies
 * near one end of `shaft` and whose arms are barbs of it.
 */
export function headedArrow(shaft: LinePrimitive, head: readonly XY[], params: InkParams = INK_PARAMS): ArrowPrimitive | null {
  let v = vertices(head, params);
  // A tick at the point (the pen turning there) is a short middle edge: one point.
  if (v.length === 4 && distance(v[1], v[2]) < 0.25 * diagonalOf(boxOf(head))) v = [v[0], { x: (v[1].x + v[2].x) / 2, y: (v[1].y + v[2].y) / 2 }, v[3]];
  if (v.length !== 3) return null;
  const length = distance(shaft.a, shaft.b);
  const [point, arms] = [v[1], [v[0], v[2]]];
  const [tail, tip] = distance(point, shaft.b) <= distance(point, shaft.a) ? [shaft.a, shaft.b] : [shaft.b, shaft.a];
  if (distance(point, tip) > params.arrowHeadGap * length) return null;
  // A head drawn on its own is plainly one: its arms may reach farther along a short shaft.
  const sides = arms.map((arm) => barb(tail, point, arm, { ...params, arrowHead: Math.max(params.arrowHead, 0.8) }));
  if (sides.some((s) => !s)) return null;
  const score = shaft.score * headScore(sides, params);
  return score > 0 ? { kind: 'arrow', score, tail, tip: point } : null;
}

/** A scribble: `isScratch` at `zoom`. */
export function fitScribble(points: readonly XY[], zoom = 1): ScribblePrimitive | null {
  return isScratch(points, zoom) ? { kind: 'scribble', score: 1, box: boxOf(points) } : null;
}

/**
 * Every primitive `stroke` fits, best first. A dot is nothing else; the others are all tried, since
 * a symbol may want a lower reading (a box's side drawn alone is a line and maybe a short zigzag).
 */
export function primitives(stroke: Stroke, zoom = 1, params: InkParams = INK_PARAMS): Primitive[] {
  const points = prepared(stroke, params);
  const dot = fitDot(points, zoom, params);
  if (dot) return [dot];
  const fits: (Primitive | null)[] = [
    fitLine(points, params),
    fitPolyline(points, params),
    fitEllipseShape(points, params),
    fitRectangle(points, params),
    fitZigzag(points, params),
    fitCoil(points, params),
    fitArrow(points, params),
    fitScribble(points, zoom),
  ];
  return fits.filter((f): f is Primitive => !!f && f.score > 0).sort((x, y) => y.score - x.score);
}
