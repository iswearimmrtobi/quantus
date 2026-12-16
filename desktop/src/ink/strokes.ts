/**
 * Strokes of the pen (plans/hand-drawn-circuits.md, recogniser layer 1): the types, resampling,
 * smoothing, the box and the path length, and the geometry the primitives are fitted with
 * (`simplify`, `convexHull`, `minAreaRect`, `fitEllipse`, `corners`). No imports from the editors,
 * no Tauri: the recogniser runs wherever the editor runs.
 *
 * `simplify`, `segmentDistance`, `turn`, `convexHull`, `minAreaRect`, `fitEllipse` and `corners`
 * are ported from RInk (`crates/core/src/shape/fit.rs` and `shape/mod.rs`), and `smoothed`'s kernel
 * from RInk's `geom/smooth.rs`. Ported from RInk (GPL-3.0), relicensed under MIT by its author.
 */

import { INK_PARAMS, type InkParams } from './params';

/** A point in drawing coordinates. */
export interface XY {
  x: number;
  y: number;
}

/**
 * One sample of a stroke: drawing coordinates, the time in ms (the event's `timeStamp`), and the
 * pressure from 0 to 1 (0.5 where the device has none).
 */
export interface InkPoint extends XY {
  t: number;
  p: number;
}

/** A stroke: the samples from pen-down to pen-up, in order. */
export type Stroke = InkPoint[];

/** An axis-aligned box. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const sub = (a: XY, b: XY): XY => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: XY, b: XY) => a.x * b.x + a.y * b.y;
const cross = (a: XY, b: XY) => a.x * b.y - a.y * b.x;
const mid = (a: XY, b: XY): XY => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** The distance from `a` to `b`. */
export const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);

/** The length of the path through `points`. */
export function pathLength(points: readonly XY[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += distance(points[i - 1], points[i]);
  return length;
}

/**
 * Whether `next` is a pen bounce at the end of `last` (see `InkParams.bounceTime`): it starts right
 * after `last` ends, next to its end, and is over almost at once. `next` may still be growing; pass
 * its first point alone to ask at pen-down whether it may be one.
 */
export function isBounce(last: Stroke, next: Stroke, params: InkParams = INK_PARAMS): boolean {
  const end = last[last.length - 1];
  const start = next[0];
  if (!end || !start) return false;
  const gap = start.t - end.t;
  return gap >= 0 && gap <= params.bounceTime && distance(end, start) <= params.bounceGap && next[next.length - 1].t - start.t < params.bounceDuration;
}

/** `strokes` with every pen bounce joined onto the stroke before it; dots drawn on purpose stay. */
export function debounced(strokes: readonly Stroke[], params: InkParams = INK_PARAMS): Stroke[] {
  const out: Stroke[] = [];
  for (const stroke of strokes) {
    const last = out[out.length - 1];
    if (last && isBounce(last, stroke, params)) out[out.length - 1] = [...last, ...stroke];
    else out.push(stroke);
  }
  return out;
}

/** The smallest axis-aligned box around `points`; an empty box at the origin for none. */
export function boxOf(points: readonly XY[]): Box {
  if (!points.length) return { x: 0, y: 0, w: 0, h: 0 };
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The length of a box's diagonal. */
export const diagonalOf = (box: Box) => Math.hypot(box.w, box.h);

/**
 * `stroke` resampled to points `spacing` apart along its path, time and pressure interpolated.
 * The first and last point stay; the last step may be shorter. A stroke with no length keeps its
 * first point only.
 */
export function resampled(stroke: Stroke, spacing: number): Stroke {
  if (stroke.length < 2 || !(spacing > 0)) return stroke.slice(0, 1);
  const out: Stroke = [stroke[0]];
  /** How far along the path the next sample lies, from `prev`. */
  let need = spacing;
  let prev = stroke[0];
  for (let i = 1; i < stroke.length; i++) {
    const next = stroke[i];
    let step = distance(prev, next);
    while (step >= need && step > 0) {
      const s = need / step;
      const point: InkPoint = {
        x: prev.x + (next.x - prev.x) * s,
        y: prev.y + (next.y - prev.y) * s,
        t: prev.t + (next.t - prev.t) * s,
        p: prev.p + (next.p - prev.p) * s,
      };
      out.push(point);
      prev = point;
      step -= need;
      need = spacing;
    }
    need -= step;
    prev = next;
  }
  const last = stroke[stroke.length - 1];
  if (distance(out[out.length - 1], last) > spacing * 1e-6) out.push(last);
  else if (out.length > 1) out[out.length - 1] = last;
  return out;
}

/**
 * `passes` rounds of the `[¼, ½, ¼]` kernel over the positions; the first and last point stay
 * where they are, time and pressure are kept (RInk's `geom/smooth.rs`, `average`).
 */
export function smoothed(stroke: Stroke, passes = 1): Stroke {
  let cur = stroke.slice();
  if (cur.length < 3) return cur;
  for (let pass = 0; pass < passes; pass++) {
    const next = cur.slice();
    for (let i = 1; i < cur.length - 1; i++) {
      const [a, b, c] = [cur[i - 1], cur[i], cur[i + 1]];
      next[i] = { ...b, x: 0.25 * a.x + 0.5 * b.x + 0.25 * c.x, y: 0.25 * a.y + 0.5 * b.y + 0.25 * c.y };
    }
    cur = next;
  }
  return cur;
}

/** Distance from `p` to the segment `a`–`b`. */
export function segmentDistance(a: XY, b: XY, p: XY): number {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  const s = len2 > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), ab) / len2)) : 0;
  return Math.hypot(a.x + ab.x * s - p.x, a.y + ab.y * s - p.y);
}

/** The signed turn from direction `d0` to `d1`, in radians (−π to π). */
export const turn = (d0: XY, d1: XY) => Math.atan2(cross(d0, d1), dot(d0, d1));

/**
 * Ramer–Douglas–Peucker: the points of `points` that keep the polyline within `epsilon` of the
 * original. Always keeps the first and last point.
 */
export function simplify<P extends XY>(points: readonly P[], epsilon: number): P[] {
  if (points.length < 3) return points.slice();
  const keep = points.map(() => false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let [far, farthest] = [-1, -Infinity];
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistance(points[first], points[last], points[i]);
      if (d > farthest) [far, farthest] = [i, d];
    }
    if (far >= 0 && farthest > epsilon) {
      keep[far] = true;
      stack.push([first, far], [far, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Convex hull (Andrew's monotone chain), counter-clockwise in a y-up frame, without repeating the
 * first point.
 */
export function convexHull(points: readonly XY[]): XY[] {
  const pts = points
    .map((p) => ({ x: p.x, y: p.y }))
    .sort((a, b) => a.x - b.x || a.y - b.y)
    .filter((p, i, all) => i === 0 || p.x !== all[i - 1].x || p.y !== all[i - 1].y);
  if (pts.length < 3) return pts;
  const hull: XY[] = [];
  for (const pass of [pts, pts.slice().reverse()]) {
    const start = hull.length;
    for (const p of pass) {
      while (hull.length >= start + 2 && cross(sub(hull[hull.length - 1], hull[hull.length - 2]), sub(p, hull[hull.length - 2])) <= 0) hull.pop();
      hull.push(p);
    }
    hull.pop();
  }
  return hull;
}

/** A rectangle with sides along `angle` and `angle + 90°`; `w` is the side along `angle`. */
export interface OrientedRect {
  center: XY;
  w: number;
  h: number;
  /** Radians. */
  angle: number;
}

/** `p` in the frame of a box at `center` turned by `angle`: the centre at the origin, its first side along x. */
export function toLocal(frame: { center: XY; angle: number }, p: XY): XY {
  const d = sub(p, frame.center);
  const [sin, cos] = [Math.sin(frame.angle), Math.cos(frame.angle)];
  return { x: d.x * cos + d.y * sin, y: -d.x * sin + d.y * cos };
}

/** Distance from `p` to the rectangle's outline. */
export function outlineDistance(r: OrientedRect, p: XY): number {
  const l = toLocal(r, p);
  const [dx, dy] = [Math.abs(l.x) - r.w / 2, Math.abs(l.y) - r.h / 2];
  return dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : -Math.max(dx, dy);
}

/**
 * The smallest-area rectangle containing `points`: one of its sides lies on an edge of the convex
 * hull (rotating calipers, here by trying each edge). Null for fewer than two distinct points.
 */
export function minAreaRect(points: readonly XY[]): OrientedRect | null {
  const hull = convexHull(points);
  if (hull.length < 2) return null;
  let best: { area: number; rect: OrientedRect } | null = null;
  for (let i = 0; i < hull.length; i++) {
    const edge = sub(hull[(i + 1) % hull.length], hull[i]);
    if (edge.x === 0 && edge.y === 0) continue;
    const angle = Math.atan2(edge.y, edge.x);
    let [lx, ly, hx, hy] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of hull) {
      const l = toLocal({ center: { x: 0, y: 0 }, angle }, p);
      [lx, ly, hx, hy] = [Math.min(lx, l.x), Math.min(ly, l.y), Math.max(hx, l.x), Math.max(hy, l.y)];
    }
    const [w, h] = [hx - lx, hy - ly];
    if (!best || w * h < best.area) {
      const [mx, my] = [(lx + hx) / 2, (ly + hy) / 2];
      const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
      best = { area: w * h, rect: { center: { x: mx * cos - my * sin, y: mx * sin + my * cos }, w, h, angle } };
    }
  }
  return best?.rect ?? null;
}

/** An ellipse with its `rx` axis along `angle`. */
export interface EllipseFit {
  center: XY;
  rx: number;
  ry: number;
  /** Radians. */
  angle: number;
}

/**
 * How far `p` is from the ellipse, as a fraction of the radius in its direction: |r − 1| for the
 * point's normalised radius r.
 */
export function radialError(e: EllipseFit, p: XY): number {
  const l = toLocal(e, p);
  return Math.abs(Math.hypot(l.x / e.rx, l.y / e.ry) - 1);
}

type Mat3 = number[][];
type Vec3 = [number, number, number];

const mul = (a: Mat3, b: Mat3): Mat3 => [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]));
const add = (a: Mat3, b: Mat3): Mat3 => a.map((row, i) => row.map((v, j) => v + b[i][j]));
const transpose = (a: Mat3): Mat3 => [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[j][i]));
const det = (m: Mat3) =>
  m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

function inverse(m: Mat3): Mat3 | null {
  const d = det(m);
  const norm = Math.max(...m.flat().map(Math.abs));
  if (Math.abs(d) <= 1e-12 * norm ** 3) return null;
  const c = (r0: number, r1: number, c0: number, c1: number) => m[r0][c0] * m[r1][c1] - m[r0][c1] * m[r1][c0];
  return [
    [c(1, 2, 1, 2) / d, -c(0, 2, 1, 2) / d, c(0, 1, 1, 2) / d],
    [-c(1, 2, 0, 2) / d, c(0, 2, 0, 2) / d, -c(0, 1, 0, 2) / d],
    [c(1, 2, 0, 1) / d, -c(0, 2, 0, 1) / d, c(0, 1, 0, 1) / d],
  ];
}

/** Real roots of x³ + a x² + b x + c. */
export function cubicRoots(a: number, b: number, c: number): number[] {
  // Depressed: x = t − a/3, t³ + p t + q = 0.
  const p = b - (a * a) / 3;
  const q = (2 * a * a * a) / 27 - (a * b) / 3 + c;
  const shift = -a / 3;
  const disc = (q / 2) ** 2 + (p / 3) ** 3;
  if (Math.abs(p) < 1e-300 && Math.abs(q) < 1e-300) return [shift];
  if (disc > 0) {
    const s = Math.sqrt(disc);
    return [Math.cbrt(-q / 2 + s) + Math.cbrt(-q / 2 - s) + shift];
  }
  // Three real roots (trigonometric form); p < 0 here.
  const r = Math.sqrt(-p / 3);
  const phi = Math.acos(Math.min(1, Math.max(-1, -q / (2 * r * r * r))));
  return [0, 1, 2].map((k) => 2 * r * Math.cos((phi + 2 * Math.PI * k) / 3) + shift);
}

/** The real eigenvalues of `m`: roots of its characteristic polynomial. */
function eigenvalues(m: Mat3): number[] {
  const tr = m[0][0] + m[1][1] + m[2][2];
  const minors = m[0][0] * m[1][1] - m[0][1] * m[1][0] + (m[0][0] * m[2][2] - m[0][2] * m[2][0]) + (m[1][1] * m[2][2] - m[1][2] * m[2][1]);
  // λ³ − tr λ² + minors λ − det = 0.
  return cubicRoots(-tr, minors, -det(m));
}

/** An eigenvector of `m` for eigenvalue `l`: the largest cross product of two rows of `m − l·I`. */
function eigenvector(m: Mat3, l: number): Vec3 | null {
  const r = m.map((row, i) => row.map((v, j) => (i === j ? v - l : v)));
  const x = (u: number[], v: number[]): Vec3 => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const norm = (v: Vec3) => v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  const best = [x(r[0], r[1]), x(r[0], r[2]), x(r[1], r[2])].reduce((a, b) => (norm(b) > norm(a) ? b : a));
  return norm(best) > 0 ? best : null;
}

/**
 * Fitzgibbon, Pilu and Fisher's direct least-squares ellipse fit, in the numerically stable form of
 * Halíř and Flusser. Null if the points don't determine an ellipse (fewer than 6, collinear, …).
 */
export function fitEllipse(points: readonly XY[]): EllipseFit | null {
  if (points.length < 6) return null;
  // Centre and scale the points so the sums stay well conditioned.
  const n = points.length;
  const mean = { x: points.reduce((s, p) => s + p.x, 0) / n, y: points.reduce((s, p) => s + p.y, 0) / n };
  const scale = Math.sqrt(points.reduce((s, p) => s + (p.x - mean.x) ** 2 + (p.y - mean.y) ** 2, 0) / n);
  if (!(scale > 0)) return null;
  const zero = (): Mat3 => [0, 1, 2].map(() => [0, 0, 0]);
  const [s1, s2, s3] = [zero(), zero(), zero()];
  for (const p of points) {
    const [x, y] = [(p.x - mean.x) / scale, (p.y - mean.y) / scale];
    const d1 = [x * x, x * y, y * y];
    const d2 = [x, y, 1];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        s1[i][j] += d1[i] * d1[j];
        s2[i][j] += d1[i] * d2[j];
        s3[i][j] += d2[i] * d2[j];
      }
    }
  }
  // T = -S3⁻¹ S2ᵀ; M = C1⁻¹ (S1 + S2 T).
  const s3i = inverse(s3);
  if (!s3i) return null;
  const t = mul(s3i, transpose(s2)).map((row) => row.map((v) => -v));
  const m0 = add(s1, mul(s2, t));
  const m = [m0[2].map((v) => v / 2), m0[1].map((v) => -v), m0[0].map((v) => v / 2)];
  const a1 = eigenvalues(m)
    .map((l) => eigenvector(m, l))
    .find((v): v is Vec3 => !!v && 4 * v[0] * v[2] - v[1] * v[1] > 0);
  if (!a1) return null;
  const [d, e, f] = [0, 1, 2].map((i) => t[i][0] * a1[0] + t[i][1] * a1[1] + t[i][2] * a1[2]);
  const [a, b, c] = a1;
  // Centre: where the conic's gradient vanishes.
  const dt = 4 * a * c - b * b;
  const [x0, y0] = [(b * e - 2 * c * d) / dt, (b * d - 2 * a * e) / dt];
  const f0 = a * x0 * x0 + b * x0 * y0 + c * y0 * y0 + d * x0 + e * y0 + f;
  let angle = 0.5 * Math.atan2(b, a - c);
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const along = a * cos * cos + b * cos * sin + c * sin * sin;
  const across = a * sin * sin - b * cos * sin + c * cos * cos;
  const [rx2, ry2] = [-f0 / along, -f0 / across];
  if (!(rx2 > 0 && ry2 > 0)) return null;
  // The longer axis first, at an angle in (−90°, 90°].
  let [rx, ry] = [Math.sqrt(rx2), Math.sqrt(ry2)];
  if (rx2 < ry2) {
    [rx, ry] = [ry, rx];
    angle += Math.PI / 2;
    if (angle > Math.PI / 2) angle -= Math.PI;
  }
  const fit = { center: { x: x0 * scale + mean.x, y: y0 * scale + mean.y }, rx: rx * scale, ry: ry * scale, angle };
  return [fit.center.x, fit.center.y, fit.rx, fit.ry, fit.angle].every(Number.isFinite) ? fit : null;
}

/** Turns sharper than this (radians) are where the pen doubled back, as when it overshoots the start and stops: not corners. */
const SPIKE_TURN = (150 * Math.PI) / 180;

/** A corner of a closed stroke and the turn there, radians (signed). */
export interface Corner {
  at: XY;
  turn: number;
}

/**
 * The corners of the closed stroke `points`: RDP vertices, taken as a loop, that turn by at least
 * `cornerMinTurn`, with their turns. Short edges (see `cornerMerge`) collapse into their midpoint:
 * a rounded corner, or where the stroke starts and ends around a corner, short of it or past it.
 * Spikes where the pen doubled back are dropped.
 */
export function corners(points: readonly XY[], params: InkParams = INK_PARAMS): Corner[] {
  const diagonal = diagonalOf(boxOf(points));
  const gap = points.length ? distance(points[0], points[points.length - 1]) : 0;
  const minEdge = Math.max(params.cornerMerge * diagonal, 1.5 * gap);
  let v: XY[] = simplify(points, params.simplifyEpsilon * diagonal);
  for (;;) {
    const n = v.length;
    if (n < 3) return [];
    const turns = v.map((p, i) => turn(sub(p, v[(i + n - 1) % n]), sub(v[(i + 1) % n], p)));
    const spike = turns.findIndex((t) => Math.abs(t) > SPIKE_TURN);
    if (spike >= 0) {
      v.splice(spike, 1);
      continue;
    }
    let weakest = 0;
    turns.forEach((t, i) => {
      if (Math.abs(t) < Math.abs(turns[weakest])) weakest = i;
    });
    if (Math.abs(turns[weakest]) < params.cornerMinTurn) {
      v.splice(weakest, 1);
      continue;
    }
    let [shortest, length] = [0, Infinity];
    v.forEach((p, i) => {
      const d = distance(p, v[(i + 1) % n]);
      if (d < length) [shortest, length] = [i, d];
    });
    if (length >= minEdge) return v.map((at, i) => ({ at, turn: turns[i] }));
    v = v.slice();
    v[shortest] = mid(v[shortest], v[(shortest + 1) % n]);
    v.splice((shortest + 1) % n, 1);
  }
}
