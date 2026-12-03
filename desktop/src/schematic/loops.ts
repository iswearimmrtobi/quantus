import type { Point } from './geometry';
import { inPolygon, type Face } from './taps';

/**
 * A loop (mesh) of a circuit drawn along its wires: its face's outline moved inward, clear of the
 * parts and of the current and voltage arrows beside them, open at one small gap that holds the
 * arrowhead, its name beside the arrow.
 */

/** How far the loop runs inside its mesh; less in a small one. */
export const LOOP_INSET = 32;
/** The opening in the line, arrowhead included. */
export const LOOP_GAP = 18;
/** How many loop colours there are, cycled by the loop's index. */
export const LOOP_COLOURS = 4;
const CORNER = 6;
const HEAD = 7;

export interface LoopShape {
  /** The line, an SVG path from just after the gap round to the arrowhead. */
  d: string;
  /** The arrowhead's tip, where it points, and the gap's middle. */
  tip: Point;
  direction: Point;
  /** Where the name goes: beside the arrow, inside the loop. */
  nameAt: Point;
  /** The line's corners, closed, for hits and for keeping labels clear of it. */
  outline: Point[];
}

const sub = (p: Point, q: Point): Point => ({ x: p.x - q.x, y: p.y - q.y });
const add = (p: Point, q: Point): Point => ({ x: p.x + q.x, y: p.y + q.y });
const scale = (p: Point, k: number): Point => ({ x: p.x * k, y: p.y * k });
const length = (p: Point) => Math.hypot(p.x, p.y);
const unit = (p: Point): Point => scale(p, 1 / (length(p) || 1));

/** Twice the signed area; positive for a polygon that goes round clockwise on the screen (y down). */
const signedArea = (polygon: Point[]) =>
  polygon.reduce((sum, p, k) => {
    const q = polygon[(k + 1) % polygon.length];
    return sum + p.x * q.y - q.x * p.y;
  }, 0);

/** The corners alone: no repeated points, none on a straight run (pins split a side). */
function cornersOf(polygon: Point[]): Point[] {
  let points = polygon.filter((p, k) => {
    const q = polygon[(k + 1) % polygon.length];
    return Math.abs(p.x - q.x) > 1e-9 || Math.abs(p.y - q.y) > 1e-9;
  });
  let changed = true;
  while (changed && points.length > 3) {
    changed = false;
    for (let k = 0; k < points.length; k++) {
      const [p, v, n] = [points[(k - 1 + points.length) % points.length], points[k], points[(k + 1) % points.length]];
      const [a, b] = [sub(v, p), sub(n, v)];
      const cross = a.x * b.y - a.y * b.x;
      if (Math.abs(cross) < 1e-6 * (length(a) * length(b) || 1) && a.x * b.x + a.y * b.y > 0) {
        points = points.filter((_, j) => j !== k);
        changed = true;
        break;
      }
    }
  }
  return points;
}

/**
 * The outline moved `inset` inward, going round clockwise on the screen, its sides meeting at
 * mitred corners. In a small face the inset shrinks to keep the loop open.
 */
export function insetPolygon(polygon: Point[], inset: number): Point[] {
  let corners = cornersOf(polygon);
  if (corners.length < 3) return corners;
  if (signedArea(corners) < 0) corners = [...corners].reverse();
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const smaller = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const by = Math.min(inset, 0.3 * smaller);
  const n = corners.length;
  return corners.map((v, k) => {
    const [p, q] = [corners[(k - 1 + n) % n], corners[(k + 1) % n]];
    const [u1, u2] = [unit(sub(v, p)), unit(sub(q, v))];
    // Clockwise on the screen, the inside is on the right of the way round.
    const [n1, n2] = [{ x: -u1.y, y: u1.x }, { x: -u2.y, y: u2.x }];
    const dot = n1.x * n2.x + n1.y * n2.y;
    if (1 + dot < 0.1) return add(v, scale(n1, by));
    return add(v, scale(add(n1, n2), by / (1 + dot)));
  });
}

/**
 * The loop in a face, turning clockwise or the other way. The gap is in the middle of the top
 * side (the longest of the topmost ones), else of the longest side.
 */
export function loopShape(polygon: Point[], clockwise: boolean, inset = LOOP_INSET): LoopShape | null {
  const outline = insetPolygon(polygon, inset);
  if (outline.length < 3) return null;
  const points = clockwise ? outline : [...outline].reverse();
  const n = points.length;
  const sides = points.map((a, k) => ({ k, a, b: points[(k + 1) % n] }));
  const along = (s: (typeof sides)[number]) => length(sub(s.b, s.a));
  const fits = sides.filter((s) => along(s) >= LOOP_GAP + 2 * CORNER);
  const top = Math.min(...fits.filter((s) => Math.abs(s.a.y - s.b.y) < 1e-6).map((s) => s.a.y));
  const candidates = fits.filter((s) => Math.abs(s.a.y - s.b.y) < 1e-6 && Math.abs(s.a.y - top) < 1e-6);
  const pool = candidates.length ? candidates : fits.length ? fits : sides;
  const side = pool.reduce((best, s) => (along(s) > along(best) ? s : best));

  const u = unit(sub(side.b, side.a));
  const middle = scale(add(side.a, side.b), 0.5);
  const gap = Math.min(LOOP_GAP, along(side) / 2);
  const start = add(middle, scale(u, gap / 2));
  const end = sub(middle, scale(u, gap / 2));

  // From just after the gap round every corner to just before it, each corner rounded.
  const route = [start, ...Array.from({ length: n }, (_, j) => points[(side.k + 1 + j) % n]), end];
  let d = `M${start.x} ${start.y}`;
  for (let j = 1; j < route.length - 1; j++) {
    const [p, v, q] = [route[j - 1], route[j], route[j + 1]];
    const r = Math.min(CORNER, length(sub(v, p)) / 2, length(sub(q, v)) / 2);
    const a = sub(v, scale(unit(sub(v, p)), r));
    const b = add(v, scale(unit(sub(q, v)), r));
    d += `L${a.x} ${a.y}Q${v.x} ${v.y} ${b.x} ${b.y}`;
  }
  d += `L${end.x} ${end.y}`;

  // The inside lies on the right of the way round when clockwise, on the left the other way.
  const inward = clockwise ? { x: -u.y, y: u.x } : { x: u.y, y: -u.x };
  return {
    d,
    tip: add(end, scale(u, HEAD)),
    direction: u,
    nameAt: add(middle, scale(inward, 11)),
    outline,
  };
}

/** A part's id from the engine's piece id (`W1#b1` is a piece of `W1`). */
const baseId = (id: string) => id.split('#')[0];

/**
 * The face a loop of the engine (or a drawn one) goes round: the one with the same parts, wires
 * aside, that holds `anchor` if several do. `null` for a loop that is no face, such as one round
 * two meshes.
 */
export function faceOfLoop(faces: Face[], members: string[], isWire: (id: string) => boolean, anchor?: Point): Face | null {
  const parts = new Set(members.map(baseId).filter((id) => !isWire(id)));
  if (!parts.size) return null;
  const same = faces.filter((face) => {
    const own = new Set(face.members.map(baseId).filter((id) => !isWire(id)));
    return own.size === parts.size && [...own].every((id) => parts.has(id));
  });
  if (same.length <= 1 || !anchor) return same[0] ?? null;
  return same.find((face) => inPolygon(face.polygon, anchor)) ?? same[0];
}

/** How far `p` lies from the loop's line. */
export function distanceToLoop(outline: Point[], p: Point): number {
  let best = Infinity;
  outline.forEach((a, k) => {
    const b = outline[(k + 1) % outline.length];
    const ab = sub(b, a);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / (ab.x * ab.x + ab.y * ab.y || 1)));
    best = Math.min(best, length(sub(p, add(a, scale(ab, t)))));
  });
  return best;
}
