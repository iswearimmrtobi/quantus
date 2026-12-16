import { pointKey, wirePoints, type Placeable, type Point } from './geometry';
import { inPolygon, type Face } from './taps';

/**
 * A loop (mesh) of a circuit drawn along its wires: its face's outline moved inward, clear of the
 * parts and of the current and voltage arrows beside them, open at one small gap that holds the
 * arrowhead, its name beside the arrow.
 */

/** How far the loop runs inside its mesh; less in a small one. */
export const LOOP_INSET = 32;
/** How much further in a loop round several meshes runs, per mesh more, clear of theirs. */
export const OUTER_STEP = 14;
/** The opening in the line, arrowhead included. */
export const LOOP_GAP = 18;
/** How many loop colours there are, cycled by the loop's index. */
export const LOOP_COLOURS = 4;
const CORNER = 6;
const HEAD = 7;
/** How far the gap keeps from a branch the loop crosses. */
const CLEAR = 10;

/** A straight line of the drawing: a wire's piece, or a part between its pins. */
export type Line = [Point, Point];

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

/** Where along a–b (0 to 1) the lines cross it. */
function crossings(a: Point, b: Point, lines: Line[]): number[] {
  const r = sub(b, a);
  const at: number[] = [];
  for (const [p, q] of lines) {
    const s = sub(q, p);
    const denominator = r.x * s.y - r.y * s.x;
    if (Math.abs(denominator) < 1e-9) continue;
    const ap = sub(p, a);
    const t = (ap.x * s.y - ap.y * s.x) / denominator;
    const u = (ap.x * r.y - ap.y * r.x) / denominator;
    if (t > 1e-6 && t < 1 - 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) at.push(t);
  }
  return at.sort((x, y) => x - y);
}

/**
 * The loop in a face, turning clockwise or the other way. The gap is in the middle of the top
 * side (the longest of the topmost ones; the bottom one with `low`, as a loop round several meshes
 * has it, away from theirs), else of the longest side; on a loop that crosses branches of the
 * drawing (`lines`), in the longest stretch between them.
 */
export function loopShape(polygon: Point[], clockwise: boolean, inset = LOOP_INSET, lines: Line[] = [], low = false): LoopShape | null {
  const outline = insetPolygon(polygon, inset);
  if (outline.length < 3) return null;
  const points = clockwise ? outline : [...outline].reverse();
  const n = points.length;
  // Each side's free stretches: between its corners and the branches crossing it.
  const stretches = points.flatMap((a, k) => {
    const b = points[(k + 1) % n];
    const along = length(sub(b, a));
    const cuts = crossings(a, b, lines);
    const ends = [0, ...cuts, 1];
    return ends.slice(1).map((t1, j) => {
      const t0 = ends[j];
      const margin = (j === 0 ? CORNER : CLEAR) + (j === ends.length - 2 ? CORNER : CLEAR);
      return { k, a, b, t: (t0 + t1) / 2, free: (t1 - t0) * along - margin, along };
    });
  });
  const fits = stretches.filter((s) => s.free >= LOOP_GAP);
  const flat = (s: (typeof stretches)[number]) => Math.abs(s.a.y - s.b.y) < 1e-6;
  const ys = fits.filter(flat).map((s) => s.a.y);
  const top = low ? Math.max(...ys) : Math.min(...ys);
  const candidates = fits.filter((s) => flat(s) && Math.abs(s.a.y - top) < 1e-6);
  const pool = candidates.length ? candidates : fits.length ? fits : stretches;
  const side = pool.reduce((best, s) => (s.free > best.free ? s : best));
  const u = unit(sub(side.b, side.a));
  const middle = add(side.a, scale(sub(side.b, side.a), side.t));
  const gap = Math.min(LOOP_GAP, side.along / 2);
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

/** The straight lines of the elements: each piece of a wire, a part from pin to pin (or from its middle to each of three). */
function linesOf<E extends Placeable>(elements: E[], pins: (element: E) => Point[]): (Line & { id: string })[] {
  const lines: (Line & { id: string })[] = [];
  const push = (a: Point, b: Point, id: string) => lines.push(Object.assign([a, b] as Line, { id }));
  for (const element of elements) {
    if (element.kind === 'wire') {
      const path = wirePoints(element);
      for (let k = 1; k < path.length; k++) push(path[k - 1], path[k], element.id);
      continue;
    }
    const points = pins(element);
    if (points.length === 2) push(points[0], points[1], element.id);
    else if (points.length > 2) for (const point of points) push({ x: element.x, y: element.y }, point, element.id);
  }
  return lines;
}

/** Whether `p` lies on a–b, strictly between its ends. */
function between(a: Point, b: Point, p: Point): boolean {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > 1e-6) return false;
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
  return dot > 1e-6 && dot < (b.x - a.x) ** 2 + (b.y - a.y) ** 2 - 1e-6;
}

/**
 * The outline a loop goes round: the lines of its parts, and of the wires it names (all wires if
 * it names none, as the engine's loops do), with every branch that leads nowhere taken away.
 * `null` unless one single ring is left.
 */
export function loopPolygon<E extends Placeable>(elements: E[], pins: (element: E) => Point[], members: string[]): Point[] | null {
  const ids = new Set(members.map(baseId));
  const namesWires = elements.some((e) => e.kind === 'wire' && ids.has(e.id));
  const taken = elements.filter((e) => (e.kind === 'wire' ? !namesWires || ids.has(e.id) : ids.has(e.id)));
  const lines = linesOf(taken, pins);

  // Split where an end of another line lies on one, as the faces are.
  const vertices = new Map<string, Point>();
  for (const [a, b] of lines) for (const p of [a, b]) vertices.set(pointKey(p), p);
  const next = new Map<string, Set<string>>();
  const link = (p: Point, q: Point) => {
    if (pointKey(p) === pointKey(q)) return;
    for (const [x, y] of [[p, q], [q, p]]) {
      const set = next.get(pointKey(x)) ?? new Set<string>();
      set.add(pointKey(y));
      next.set(pointKey(x), set);
    }
  };
  for (const [a, b] of lines) {
    const inner = [...vertices.values()].filter((p) => between(a, b, p));
    inner.sort((p, q) => length(sub(p, a)) - length(sub(q, a)));
    const chain = [a, ...inner, b];
    for (let k = 1; k < chain.length; k++) link(chain[k - 1], chain[k]);
  }

  // Take away the ends that lead nowhere, until none is left.
  let pruned = true;
  while (pruned) {
    pruned = false;
    for (const [key, set] of next) {
      if (set.size > 1) continue;
      for (const other of set) next.get(other)?.delete(key);
      next.delete(key);
      pruned = true;
    }
  }
  if (next.size < 3 || [...next.values()].some((set) => set.size !== 2)) return null;

  const [first] = next.keys();
  const ring: Point[] = [];
  let [previous, current] = ['', first];
  do {
    ring.push(vertices.get(current)!);
    const step = [...next.get(current)!].find((key) => key !== previous)!;
    [previous, current] = [current, step];
  } while (current !== first && ring.length <= next.size);
  return ring.length === next.size ? ring : null;
}

/**
 * The faces taken together, as the loop round all of them: the sides they share drop out. `null`
 * unless they make one area with one outline (no hole, not apart, not meeting at a corner only).
 */
export function mergeFaces(faces: Face[]): Face | null {
  if (faces.length === 1) return faces[0];
  if (!faces.length) return null;
  const sides = new Map<string, { from: Point; to: Point; id: string }>();
  for (const face of faces) {
    face.polygon.forEach((from, k) => {
      const to = face.polygon[(k + 1) % face.polygon.length];
      sides.set(`${pointKey(from)}>${pointKey(to)}`, { from, to, id: face.sides[k] });
    });
  }
  for (const key of [...sides.keys()]) {
    const [from, to] = key.split('>');
    if (sides.has(`${to}>${from}`)) {
      sides.delete(key);
      sides.delete(`${to}>${from}`);
    }
  }
  const leaving = new Map<string, { from: Point; to: Point; id: string }[]>();
  for (const side of sides.values()) {
    const list = leaving.get(pointKey(side.from)) ?? [];
    list.push(side);
    leaving.set(pointKey(side.from), list);
  }
  if ([...leaving.values()].some((list) => list.length !== 1)) return null;
  const [start] = sides.values();
  const polygon: Point[] = [];
  const ids: string[] = [];
  let side = start;
  do {
    polygon.push(side.from);
    ids.push(side.id);
    side = leaving.get(pointKey(side.to))![0];
  } while (side !== start && polygon.length <= sides.size);
  if (polygon.length !== sides.size) return null;
  const members = ids.filter((id, k) => ids.indexOf(id) === k);
  return { polygon, members, sides: ids, area: faces.reduce((sum, f) => sum + f.area, 0) };
}

/** A face's centre of area. */
export function centreOf(polygon: Point[]): Point {
  let [area, x, y] = [0, 0, 0];
  polygon.forEach((p, k) => {
    const q = polygon[(k + 1) % polygon.length];
    const cross = p.x * q.y - q.x * p.y;
    area += cross;
    x += (p.x + q.x) * cross;
    y += (p.y + q.y) * cross;
  });
  if (Math.abs(area) < 1e-9) return polygon[0];
  return { x: x / (3 * area), y: y / (3 * area) };
}

/** What drawing loops in a circuit needs of it, found once: its faces and its lines. */
export interface LoopCircuit<E extends Placeable> {
  elements: E[];
  pins: (element: E) => Point[];
  faces: Face[];
  lines: Line[];
}

export function loopCircuit<E extends Placeable>(elements: E[], pins: (element: E) => Point[], faces: Face[]): LoopCircuit<E> {
  return { elements, pins, faces, lines: linesOf(elements, pins) };
}

/**
 * A loop of the circuit by its parts, drawn along its outline: round one mesh `LOOP_INSET` in,
 * round several further in by `OUTER_STEP` per mesh more, so the lines keep apart. `null` if its
 * parts make no single ring.
 */
export function shapeOfLoop<E extends Placeable>(circuit: LoopCircuit<E>, members: string[], clockwise: boolean): LoopShape | null {
  const polygon = loopPolygon(circuit.elements, circuit.pins, members);
  if (!polygon) return null;
  const meshes = circuit.faces.filter((face) => inPolygon(polygon, centreOf(face.polygon))).length;
  return loopShape(polygon, clockwise, LOOP_INSET + OUTER_STEP * Math.max(0, meshes - 1), circuit.lines, meshes > 1);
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
