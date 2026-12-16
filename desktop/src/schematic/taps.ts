import type { Frame } from './frames';
import { connectedPointsOf, inArea, junctionDotsOf, pointKey, wirePoints, type Path, type Placeable, type Point, type Rect } from './geometry';

/**
 * What a tap on a read-only drawing lands on (a figure the learner answers on): a node, a part, a
 * wire or a face, the area a mesh of the drawing encloses. Found by distance in drawing units, so
 * that the caller can make the hit areas as large on the screen as a finger needs.
 */

/** A face of the drawing: the area enclosed by parts and wires, with nothing drawn across it. */
export interface Face {
  /** Its outline, the corners in order. */
  polygon: Point[];
  /** The parts and wires around it, each once, in the order of the outline. */
  members: string[];
  /** The part or wire of each side, the one from `polygon[k]` to the next corner. */
  sides: string[];
  /** Its area, in square drawing units. */
  area: number;
}

export type TapTarget<E> =
  | { kind: 'node'; point: Point }
  | { kind: 'part'; element: E }
  /** `point`: the point of the wire nearest the tap. */
  | { kind: 'wire'; element: E; point: Point }
  | { kind: 'face'; face: Face }
  /** A component frame, by its label. */
  | { kind: 'frame'; frame: Frame };

export type TapKind = TapTarget<unknown>['kind'];

/** What the hit test needs of a mode's parts (`PartKit`). */
export interface TapKit<E> {
  pins(element: E): Point[];
  joining(elements: E[]): Path[];
  dotEnds?(elements: E[]): Point[];
  body(element: E): Rect;
}

/** The same target, as two taps (press and release) must hit for a tap to count. */
export function sameTarget<E extends Placeable>(a: TapTarget<E> | null, b: TapTarget<E> | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'node':
      return pointKey(a.point) === pointKey((b as typeof a).point);
    case 'part':
    case 'wire':
      return a.element.id === (b as typeof a).element.id;
    case 'face':
      return a.face.members.join() === (b as typeof a).face.members.join() && a.face.area === (b as typeof a).face.area;
    case 'frame':
      return a.frame.id === (b as typeof a).frame.id;
  }
}

/** A key that tells targets apart, for React. */
export function targetKey(target: TapTarget<Placeable>): string {
  switch (target.kind) {
    case 'node':
      return `node:${pointKey(target.point)}`;
    case 'part':
    case 'wire':
      return `${target.kind}:${target.element.id}`;
    case 'face':
      return `face:${target.face.members.join()}`;
    case 'frame':
      return `frame:${target.frame.id}`;
  }
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The point of segment a–b nearest `p`. */
function nearestOnSegment(a: Point, b: Point, p: Point): Point {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/** How far `p` lies outside `rect`; 0 inside. */
function outside(rect: Rect, p: Point): number {
  const dx = Math.max(rect.x - p.x, 0, p.x - (rect.x + rect.w));
  const dy = Math.max(rect.y - p.y, 0, p.y - (rect.y + rect.h));
  return Math.hypot(dx, dy);
}

/** Whether `p` lies inside the polygon (even–odd rule). */
export function inPolygon(polygon: Point[], p: Point): boolean {
  let within = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [a, b] = [polygon[i], polygon[j]];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) within = !within;
  }
  return within;
}

/**
 * The ids of the parts with their place or a pin inside the pen's loop `loop` (a lasso). None unless
 * one of them lies wholly inside: a small loop round a wire's end or across a wire is ink (a
 * terminal, a part drawn into the wire), not a lasso.
 */
export function inLasso<E extends Placeable>(elements: E[], loop: Point[], pins: (e: E) => Point[]): string[] {
  const within = (p: Point) => inPolygon(loop, p);
  const whole = elements.some((e) => [{ x: e.x, y: e.y }, ...pins(e)].every(within));
  return whole ? inArea(elements, within, pins) : [];
}

const signedArea = (polygon: Point[]) => polygon.reduce((sum, p, k) => {
  const q = polygon[(k + 1) % polygon.length];
  return sum + p.x * q.y - q.x * p.y;
}, 0) / 2;

/** Whether `p` lies on segment a–b, strictly between its ends. */
function between(a: Point, b: Point, p: Point): boolean {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > 1e-6) return false;
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
  return dot > 1e-6 && dot < (b.x - a.x) ** 2 + (b.y - a.y) ** 2 - 1e-6;
}

/**
 * The faces of a drawing: the areas its lines enclose, as a planar graph's inner faces. A wire is
 * its line; a part with two pins the line between them, one with more a line from its middle to
 * each; a part with one pin (a ground) encloses nothing. Lines that cross without meeting at a
 * point are not split, so a drawing should not have such crossings.
 */
export function facesOf<E extends Placeable>(elements: E[], pins: (element: E) => Point[]): Face[] {
  const segments: { a: Point; b: Point; id: string }[] = [];
  for (const element of elements) {
    if (element.kind === 'wire') {
      const path = wirePoints(element);
      for (let k = 1; k < path.length; k++) segments.push({ a: path[k - 1], b: path[k], id: element.id });
      continue;
    }
    const points = pins(element);
    if (points.length === 2) segments.push({ a: points[0], b: points[1], id: element.id });
    else if (points.length > 2) for (const point of points) segments.push({ a: { x: element.x, y: element.y }, b: point, id: element.id });
  }

  // Every end is a vertex, and a segment is split where a vertex lies on it.
  const vertices = new Map<string, Point>();
  for (const { a, b } of segments) for (const p of [a, b]) vertices.set(pointKey(p), p);
  const edges = new Map<string, { a: Point; b: Point; id: string }>();
  for (const segment of segments) {
    const inner = [...vertices.values()].filter((p) => between(segment.a, segment.b, p));
    inner.sort((p, q) => distance(segment.a, p) - distance(segment.a, q));
    const chain = [segment.a, ...inner, segment.b];
    for (let k = 1; k < chain.length; k++) {
      const [a, b] = [chain[k - 1], chain[k]];
      if (pointKey(a) === pointKey(b)) continue;
      const key = [pointKey(a), pointKey(b)].sort().join('|');
      if (!edges.has(key)) edges.set(key, { a, b, id: segment.id });
    }
  }

  // The half-edges leaving each vertex, by angle.
  type Half = { from: Point; to: Point; id: string; used: boolean };
  const leaving = new Map<string, Half[]>();
  for (const { a, b, id } of edges.values()) {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      const list = leaving.get(pointKey(from)) ?? [];
      list.push({ from, to, id, used: false });
      leaving.set(pointKey(from), list);
    }
  }
  const angle = (h: Half) => Math.atan2(h.to.y - h.from.y, h.to.x - h.from.x);
  for (const list of leaving.values()) list.sort((p, q) => angle(p) - angle(q));

  // Walking each half-edge, then always the next one round at its end, traces one face.
  const faces: Face[] = [];
  for (const list of leaving.values()) {
    for (const start of list) {
      if (start.used) continue;
      const polygon: Point[] = [];
      const members: string[] = [];
      const sides: string[] = [];
      let half = start;
      while (!half.used) {
        half.used = true;
        polygon.push(half.from);
        sides.push(half.id);
        if (!members.includes(half.id)) members.push(half.id);
        const around = leaving.get(pointKey(half.to))!;
        const back = around.findIndex((h) => pointKey(h.to) === pointKey(half.from));
        half = around[(back - 1 + around.length) % around.length];
      }
      const area = signedArea(polygon);
      // Inner faces go round one way, the outside of each drawing the other.
      if (area > 1e-6) faces.push({ polygon, members, sides, area });
    }
  }
  return faces;
}

/** The smallest face around `p`, if any. */
export function faceAt(faces: Face[], p: Point): Face | null {
  let best: Face | null = null;
  for (const face of faces) if (inPolygon(face.polygon, p) && (!best || face.area < best.area)) best = face;
  return best;
}

/**
 * What a tap at `p` hits, of the `kinds` asked for: a node within `radius` of it first (a point
 * where pins or wires meet), then the nearest part or wire within `radius`, then the face around it.
 */
export function tapTarget<E extends Placeable>(
  kit: TapKit<E>,
  elements: E[],
  faces: Face[],
  p: Point,
  radius: number,
  kinds: ReadonlySet<TapKind>,
): TapTarget<E> | null {
  if (kinds.has('node')) {
    const ends = elements.flatMap(kit.pins);
    const joining = kit.joining(elements);
    const keys = connectedPointsOf(ends, joining);
    const candidates = new Map<string, Point>();
    for (const point of [...ends, ...junctionDotsOf(kit.dotEnds?.(elements) ?? ends, joining)]) {
      if (keys.has(pointKey(point)) || !candidates.has(pointKey(point))) candidates.set(pointKey(point), point);
    }
    let best: Point | null = null;
    for (const point of candidates.values()) {
      if (!keys.has(pointKey(point))) continue;
      if (distance(point, p) <= radius && (!best || distance(point, p) < distance(best, p))) best = point;
    }
    if (best) return { kind: 'node', point: best };
  }

  let nearest: TapTarget<E> | null = null;
  let nearestDistance = Infinity;
  for (const element of elements) {
    if (element.kind === 'wire') {
      if (!kinds.has('wire')) continue;
      const path = wirePoints(element);
      for (let k = 1; k < path.length; k++) {
        const point = nearestOnSegment(path[k - 1], path[k], p);
        const d = distance(point, p);
        if (d <= radius && d < nearestDistance) [nearest, nearestDistance] = [{ kind: 'wire', element, point }, d];
      }
    } else if (kinds.has('part')) {
      const d = outside(kit.body(element), p);
      if (d <= radius && d < nearestDistance) [nearest, nearestDistance] = [{ kind: 'part', element }, d];
    }
  }
  if (nearest) return nearest;

  if (kinds.has('face')) {
    const face = faceAt(faces, p);
    if (face) return { kind: 'face', face };
  }
  return null;
}
