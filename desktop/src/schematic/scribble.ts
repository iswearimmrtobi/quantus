/**
 * What a scribble deletes (plans/hand-drawn-circuits.md, "Scribble to delete"): a part or a note
 * when the scribble's area (its convex hull) covers at least half of its body, a wire when the
 * scribble crosses one of its segments at least twice, and a pending stroke when more than half of
 * its points lie in the area. Whether a stroke is a scribble at all is `isScratch`
 * (`ink/scratch.ts`).
 */

import { convexHull, type XY } from '../ink/strokes';
import { wirePoints, type Placeable, type Rect } from './geometry';

/** How far a body is grown on every side, so that a thin one (a note that is a line) has an area. */
const GROW = 2;

const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** The area of a polygon (shoelace), unsigned. */
function area(polygon: readonly XY[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [a, b] = [polygon[i], polygon[(i + 1) % polygon.length]];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** `subject` clipped to the convex polygon `hull` (counter-clockwise by `cross`), Sutherland–Hodgman. */
function clipped(subject: readonly XY[], hull: readonly XY[]): XY[] {
  let out = subject.slice();
  for (let i = 0; i < hull.length && out.length; i++) {
    const [a, b] = [hull[i], hull[(i + 1) % hull.length]];
    const input = out;
    out = [];
    for (let k = 0; k < input.length; k++) {
      const [p, q] = [input[k], input[(k + 1) % input.length]];
      const [dp, dq] = [cross(a, b, p), cross(a, b, q)];
      if (dp >= 0) out.push(p);
      if (dp >= 0 !== dq >= 0) {
        const t = dp / (dp - dq);
        out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
  }
  return out;
}

/** Whether `p` lies in the convex polygon `hull`. */
const insideHull = (hull: readonly XY[], p: XY) => hull.length >= 3 && hull.every((a, i) => cross(a, hull[(i + 1) % hull.length], p) >= 0);

/** Whether the segments a–b and c–d cross. */
function crosses(a: XY, b: XY, c: XY, d: XY): boolean {
  const [d1, d2, d3, d4] = [cross(c, d, a), cross(c, d, b), cross(a, b, c), cross(a, b, d)];
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** How often the path through `stroke` crosses the segment a–b. */
function crossings(stroke: readonly XY[], a: XY, b: XY): number {
  let n = 0;
  for (let i = 1; i < stroke.length; i++) if (crosses(stroke[i - 1], stroke[i], a, b)) n++;
  return n;
}

/** The ids of the parts, wires and notes of `elements` that the scribble through `stroke` deletes. */
export function scribbled<E extends Placeable>(body: (element: E) => Rect, elements: readonly E[], stroke: readonly XY[]): string[] {
  const hull = convexHull(stroke);
  if (hull.length < 3) return [];
  return elements
    .filter((element) => {
      if (element.kind === 'wire') {
        const path = wirePoints(element);
        return path.some((p, k) => k > 0 && crossings(stroke, path[k - 1], p) >= 2);
      }
      const r = body(element);
      const [x0, y0, x1, y1] = [r.x - GROW, r.y - GROW, r.x + r.w + GROW, r.y + r.h + GROW];
      const box = [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ];
      return area(clipped(box, hull)) >= area(box) / 2;
    })
    .map((element) => element.id);
}

/** The strokes of `pending` that the scribble through `stroke` cancels: more than half of their points in its area. */
export function scribbledStrokes<S extends readonly XY[]>(pending: readonly S[], stroke: readonly XY[]): S[] {
  const hull = convexHull(stroke);
  return pending.filter((other) => other !== stroke && other.filter((p) => insideHull(hull, p)).length * 2 > other.length);
}
