import { corner, GRID, onPath, pointKey, simplify, snap, wirePoints, withPath, type Path, type Point, type Rect } from '../schematic/geometry';
import type { PartKit } from '../schematic/kit';
import { insertedIntoWire } from '../schematic/wiring';
import { body, freshId, type EditorElement, type EditorKind } from './model';

/**
 * Tidying the wires a drawn cluster made (plans/hand-drawn-circuits.md, C4b). Parts are placed at
 * their own size on the grid and wires on the grid lines they were drawn along, so a wire may run
 * past a pin into a part's body, step over to a pin one line off, or stop short of what it was drawn
 * to. Only the wires the cluster made are changed, those not in the drawing before; the parts
 * they meet may be older.
 */

type Kit = PartKit<EditorElement, EditorKind>;

/** How far, drawing px, a wire's end is taken to a pin or wire: two grid steps. */
export const TIDY_REACH = 2 * GRID;

const isPart = (e: EditorElement) => e.kind !== 'wire' && e.kind !== 'ink';
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
const within = (r: Rect, p: Point) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/** The grid point of `path` nearest to `p`: on which piece (from `path[k - 1]` to `path[k]`), and where. */
export function nearestOnPath(path: Path, p: Point): { k: number; at: Point; d: number } {
  let best = { k: 1, at: path[0], d: Infinity };
  for (let k = 1; k < path.length; k++) {
    const [a, b] = [path[k - 1], path[k]];
    const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, Math.min(lo, hi)), Math.max(lo, hi));
    // Pieces run across or down, their points on the grid.
    const at = a.y === b.y ? { x: clamp(snap(p.x), a.x, b.x), y: a.y } : { x: a.x, y: clamp(snap(p.y), a.y, b.y) };
    const d = distance(at, p);
    if (d < best.d) best = { k, at, d };
  }
  return best;
}

/** Whether `point` is a pin of an element other than `self`, or lies on another wire. */
export function isMet(point: Point, elements: readonly EditorElement[], kit: Kit, self: EditorElement): boolean {
  const key = pointKey(point);
  return elements.some((e) => {
    if (e === self || e.kind === 'ink') return false;
    if (kit.pins(e).some((pin) => pointKey(pin) === key)) return true;
    return e.kind === 'wire' && kit.wireJoins(e) && onPath(wirePoints(e), point);
  });
}

/**
 * `path` from its start (`end` 'b') or its end (`end` 'a') kept up to the point `at` on piece `k`,
 * then on to `to`: across or down first as the piece it leaves does not run, so it turns off it.
 */
export function cutTo(path: Path, end: 'a' | 'b', k: number, at: Point, to: Point): Path {
  const [a, b] = [path[k - 1], path[k]];
  const across = a.y === b.y;
  const tail = simplify([at, corner(at, to, !across), to]);
  if (end === 'b') return simplify([...path.slice(0, k), ...tail]);
  return simplify([...[...tail].reverse(), ...path.slice(k)]);
}

/**
 * `elements` with each new wire that runs straight over both pins of a part cut there, the piece
 * between the pins dropped, as a part drawn across a wire is (`insertedIntoWire`): a wire drawn on
 * through a part.
 */
export function partsTakenIn(before: ReadonlySet<string>, elements: EditorElement[], kit: Kit): EditorElement[] {
  let next = elements;
  for (const part of elements) {
    const pins = isPart(part) ? kit.pins(part) : [];
    if (pins.length < 2) continue;
    for (const wire of next) {
      if (wire.kind !== 'wire' || before.has(wire.id)) continue;
      const pieces = insertedIntoWire([wire], [pins[0], pins[1]], freshId(next, 'wire'));
      if (!pieces) continue;
      const at = next.indexOf(wire);
      next = [...next.slice(0, at), ...pieces, ...next.slice(at + 1)];
      break;
    }
  }
  return next;
}

/**
 * `elements` with each open end of a new wire that lies in or near a part's body (within
 * `TIDY_REACH`) taken to the pin of that part its wire passes nearest (within `TIDY_REACH`), the
 * wire cut there: a lead drawn on into a body ends at its pin. A pin something else holds is taken
 * only where the wire passes it. A wire both of whose ends then meet at one point is dropped: a
 * lead drawn into the body from a pin already wired.
 */
export function endsToPins(before: ReadonlySet<string>, elements: EditorElement[], kit: Kit): EditorElement[] {
  let next = elements;
  const parts = elements.filter(isPart);
  for (const id of elements.filter((e) => e.kind === 'wire' && !before.has(e.id)).map((e) => e.id)) {
    for (const end of ['a', 'b'] as const) {
      const wire = next.find((e) => e.id === id);
      if (!wire) break;
      const path = wirePoints(wire);
      const point = end === 'a' ? path[0] : path[path.length - 1];
      if (isMet(point, next, kit, wire)) continue;
      let best: { pin: Point; k: number; at: Point; d: number } | null = null;
      for (const part of parts) {
        if (!within(grown(body(part), TIDY_REACH), point)) continue;
        for (const pin of kit.pins(part)) {
          const near = nearestOnPath(path, pin);
          // A pin something else holds only where the wire passes it: it ends there.
          if (near.d > 0 && next.some((e) => e !== part && e !== wire && e.kind !== 'ink' && (kit.pins(e).some((q) => pointKey(q) === pointKey(pin)) || (e.kind === 'wire' && onPath(wirePoints(e), pin))))) continue;
          if (near.d <= TIDY_REACH && (!best || near.d < best.d)) best = { pin, ...near };
        }
      }
      if (!best) continue;
      const way = cutTo(path, end, best.k, best.at, best.pin);
      next = pointKey(way[0]) === pointKey(way[way.length - 1]) ? next.filter((e) => e !== wire) : next.map((e) => (e === wire ? withPath(wire, way) : e));
    }
  }
  return next;
}

/** The wires and parts of `elements` not in `before` tidied (see the file's head). */
export function tidied(before: readonly EditorElement[], elements: EditorElement[], kit: Kit): EditorElement[] {
  const old = new Set(before.map((e) => e.id));
  return endsToPins(old, partsTakenIn(old, elements, kit), kit);
}
