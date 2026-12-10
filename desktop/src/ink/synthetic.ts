/**
 * Seeded, noisy strokes for tests: lines and polylines, boxes, ellipses and circles, zigzags, coils,
 * arrows, dots and scribbles, drawn as a hand would (a slow wobble, jitter, and the pen held still
 * at the end of a closed shape). The same seed gives the same stroke. The closed shapes follow RInk's test helper
 * `hand_drawn` (`shape/tests.rs`); RInk's `synthetic.rs` only makes handwriting.
 */

import type { InkPoint, Stroke, XY } from './strokes';

/** A seeded generator, uniform in 0–1 (xorshift32). */
export function random(seed: number): () => number {
  let state = Math.imul(seed | 0, 0x9e3779b1) | 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

/** How a synthetic stroke is drawn. */
export interface Hand {
  seed: number;
  /** The slow wobble across the path, drawing px. */
  wobble?: number;
  /** The jitter of every sample, drawing px. */
  jitter?: number;
  /** The pen's speed, drawing px per ms. */
  speed?: number;
}

const rotate = (v: XY, angle: number): XY => ({ x: v.x * Math.cos(angle) - v.y * Math.sin(angle), y: v.x * Math.sin(angle) + v.y * Math.cos(angle) });

/** The length of the curve `at(s)` for s from `from` to `to`, measured on 400 pieces. */
function curveLength(at: (s: number) => XY, from: number, to: number) {
  let length = 0;
  let prev = at(from);
  for (let i = 1; i <= 400; i++) {
    const next = at(from + ((to - from) * i) / 400);
    length += Math.hypot(next.x - prev.x, next.y - prev.y);
    prev = next;
  }
  return length;
}

/**
 * A hand-drawn version of the curve `at(s)` from s = `from` to `to`: a sample every ~2 px, offset
 * across the path by a slow wobble, with jitter; then, when `hold` is set, the pen held still at the
 * end for 30 samples.
 */
export function handDrawn(at: (s: number) => XY, hand: Hand, from = 0, to = 1, hold = false): Stroke {
  const { wobble = 1, jitter = 0.3, speed = 0.5 } = hand;
  const next = random(hand.seed);
  const signed = () => 2 * next() - 1;
  const [phase1, phase2] = [next() * 2 * Math.PI, next() * 2 * Math.PI];
  const length = curveLength(at, from, to);
  const n = Math.max(8, Math.ceil(length / 2));
  const points: InkPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const s = from + (to - from) * u;
    const p = at(s);
    const ahead = at(s + 1e-4 * Math.sign(to - from || 1));
    const [dx, dy] = [ahead.x - p.x, ahead.y - p.y];
    const norm = Math.hypot(dx, dy) || 1;
    const off = wobble * (0.6 * Math.sin(2 * Math.PI * 2 * u + phase1) + 0.4 * Math.sin(2 * Math.PI * 5 * u + phase2));
    points.push({
      x: p.x - (dy / norm) * off + signed() * jitter,
      y: p.y + (dx / norm) * off + signed() * jitter,
      t: (u * length) / speed,
      p: 0.4 + 0.2 * next(),
    });
  }
  if (hold) {
    const end = points[points.length - 1];
    for (let i = 1; i <= 30; i++) points.push({ x: end.x + signed() * 0.8, y: end.y + signed() * 0.8, t: end.t + 4 * i, p: end.p });
  }
  return points;
}

/** A straight line from `a` to `b`. */
export const line = (a: XY, b: XY, hand: Hand): Stroke => handDrawn((s) => ({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s }), hand);

/** Where a closed stroke starts (0–1 once around) and how far short it stops (negative: past the start). */
export interface Closing {
  start?: number;
  gap?: number;
}

/** A rectangle `w` × `h` about `center`, turned by `angle`, drawn once around. */
export function box(center: XY, w: number, h: number, angle: number, hand: Hand, { start = 0, gap = 0 }: Closing = {}): Stroke {
  const at = (s: number) => {
    const d = (((s % 1) + 1) % 1) * 2 * (w + h);
    const local =
      d < w ? { x: -w / 2 + d, y: -h / 2 } : d < w + h ? { x: w / 2, y: -h / 2 + d - w } : d < 2 * w + h ? { x: w / 2 - (d - w - h), y: h / 2 } : { x: -w / 2, y: h / 2 - (d - 2 * w - h) };
    const r = rotate(local, angle);
    return { x: center.x + r.x, y: center.y + r.y };
  };
  return handDrawn(at, hand, start, start + 1 - gap, true);
}

/** An ellipse with radii `rx` (along `angle`) and `ry` about `center`, drawn once around. */
export function ellipse(center: XY, rx: number, ry: number, angle: number, hand: Hand, { start = 0, gap = 0 }: Closing = {}): Stroke {
  const at = (s: number) => {
    const r = rotate({ x: rx * Math.cos(2 * Math.PI * s), y: ry * Math.sin(2 * Math.PI * s) }, angle);
    return { x: center.x + r.x, y: center.y + r.y };
  };
  return handDrawn(at, hand, start, start + 1 - gap, true);
}

/** A circle of radius `r` about `center`. */
export const circle = (center: XY, r: number, hand: Hand, closing?: Closing): Stroke => ellipse(center, r, r, 0, hand, closing);

/** A zigzag from `a` to `b` with `peaks` peaks reaching `amplitude` to either side: a resistor (ANSI). */
export function zigzag(a: XY, b: XY, peaks: number, amplitude: number, hand: Hand): Stroke {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const at = (s: number) => {
    // A triangle wave: 0 at both ends, ±amplitude at the peaks.
    const phase = (s * peaks) / 2;
    const tri = 1 - 2 * Math.abs(((((phase + 0.25) % 1) + 1) % 1) * 2 - 1);
    const r = rotate({ x: length * s, y: amplitude * tri }, angle);
    return { x: a.x + r.x, y: a.y + r.y };
  };
  return handDrawn(at, { wobble: 0.3, ...hand });
}

/** A coil from `a` to `b` with `loops` loops of radius `radius` on one side: an inductor (loops). */
export function coil(a: XY, b: XY, loops: number, radius: number, hand: Hand): Stroke {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const at = (s: number) => {
    // A prolate cycloid: it loops back when the circle turns faster than it rolls.
    const theta = 2 * Math.PI * loops * s;
    const r = rotate({ x: length * s - radius * Math.sin(theta), y: -radius * (1 - Math.cos(theta)) }, angle);
    return { x: a.x + r.x, y: a.y + r.y };
  };
  return handDrawn(at, { wobble: 0.3, ...hand });
}

/**
 * A scribble over the box `w` × `h` about `center`: `reversals` strokes back and forth of uneven
 * reach and pace, slowly moving down. No zigzag regularity.
 */
export function scribble(center: XY, w: number, h: number, reversals: number, hand: Hand): Stroke {
  const next = random(hand.seed + 7919);
  // Each back-and-forth gets its own reach and length.
  const reach = Array.from({ length: reversals + 2 }, () => 0.6 + 0.4 * next());
  const shares = Array.from({ length: reversals + 1 }, () => 0.5 + next());
  const total = shares.reduce((s, v) => s + v, 0);
  const at = (s: number) => {
    let u = Math.min(Math.max(s, 0), 1) * total;
    let k = 0;
    while (k < reversals && u > shares[k]) u -= shares[k++];
    const f = u / shares[k];
    // From one side to the other: k even goes right, odd goes left.
    const side = (from: number, to: number) => from + (to - from) * (0.5 - 0.5 * Math.cos(Math.PI * f));
    const x = (w / 2) * (k % 2 ? side(reach[k], -reach[k + 1]) : side(-reach[k], reach[k + 1]));
    return { x: center.x + x, y: center.y - h / 2 + h * Math.min(Math.max(s, 0), 1) };
  };
  return handDrawn(at, { wobble: 0.5, ...hand });
}

/** The curve through `points` in straight pieces, s from 0 to 1 spread by length. */
function through(points: readonly XY[]): (s: number) => XY {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  const total = lengths.reduce((s, v) => s + v, 0);
  return (s) => {
    let d = Math.min(Math.max(s, 0), 1) * total;
    let i = 0;
    while (i < lengths.length - 1 && d > lengths[i]) d -= lengths[i++];
    const f = lengths[i] ? d / lengths[i] : 0;
    return { x: points[i].x + (points[i + 1].x - points[i].x) * f, y: points[i].y + (points[i + 1].y - points[i].y) * f };
  };
}

/** Straight pieces through `points`, in one stroke: a wire with bends. */
export const polyline = (points: readonly XY[], hand: Hand): Stroke => handDrawn(through(points), { wobble: 0.5, ...hand });

/** The two barbs of a head at `tip` for a shaft from `tail`, each `size` long and `spread` radians off the shaft. */
function barbs(tail: XY, tip: XY, size: number, spread: number): [XY, XY] {
  const angle = Math.atan2(tail.y - tip.y, tail.x - tip.x);
  const at = (a: number) => ({ x: tip.x + size * Math.cos(a), y: tip.y + size * Math.sin(a) });
  return [at(angle + spread), at(angle - spread)];
}

/** An arrow in one stroke: the shaft to `tip`, out along one barb, back to the tip, out along the other. */
export function arrow(tail: XY, tip: XY, size: number, hand: Hand, spread = Math.PI / 6): Stroke {
  const [left, right] = barbs(tail, tip, size, spread);
  return handDrawn(through([tail, tip, left, tip, right]), { wobble: 0.3, ...hand });
}

/** An arrow's head alone, as a V drawn from one barb through `tip` to the other. */
export function head(tail: XY, tip: XY, size: number, hand: Hand, spread = Math.PI / 6): Stroke {
  const [left, right] = barbs(tail, tip, size, spread);
  return handDrawn(through([left, tip, right]), { wobble: 0.2, ...hand });
}

/** A dot at `at`: a few samples of a pen that barely moves. */
export function dot(at: XY, hand: Hand): Stroke {
  const next = random(hand.seed);
  return Array.from({ length: 12 }, (_, i) => ({ x: at.x + (next() - 0.5) * 2, y: at.y + (next() - 0.5) * 2, t: 5 * i, p: 0.5 }));
}
