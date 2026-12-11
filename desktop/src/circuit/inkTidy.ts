import { corner, onPath, pointKey, simplify, snap, wirePoints, withPath, type Path, type Point, type Rect } from '../schematic/geometry';
import type { PartKit } from '../schematic/kit';
import { insertedIntoWire, mergedWires } from '../schematic/wiring';
import { INK_PARAMS, type InkParams } from '../ink/params';
import { body, freshId, type EditorElement, type EditorKind } from './model';

/**
 * Tidying the wires a drawn cluster made (plans/hand-drawn-circuits.md, C4b). Parts are placed at
 * their own size on the grid and wires on the grid lines they were drawn along, so a wire may run
 * past a pin into a part's body, step over to a pin one line off, or stop short of what it was drawn
 * to. Only the wires the cluster made are changed, those not in the drawing before; the parts
 * they meet may be older.
 */

type Kit = PartKit<EditorElement, EditorKind>;

// How far a wire's end is taken to a pin (`tidyReach`) and the longest step taken out of a wire
// (`tidyStep`) are in `InkParams`.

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
 * `tidyReach`) taken to the pin of that part its wire passes nearest (within `tidyReach`), the
 * wire cut there: a lead drawn on into a body ends at its pin. A pin something else holds is taken
 * only where the wire passes it. A wire both of whose ends then meet at one point is dropped: a
 * lead drawn into the body from a pin already wired.
 */
export function endsToPins(before: ReadonlySet<string>, elements: EditorElement[], kit: Kit, params: InkParams = INK_PARAMS): EditorElement[] {
  const reach = params.tidyReach;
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
        if (!within(grown(body(part), reach), point)) continue;
        for (const pin of kit.pins(part)) {
          const near = nearestOnPath(path, pin);
          // A pin something else holds only where the wire passes it: it ends there.
          if (near.d > 0 && next.some((e) => e !== part && e !== wire && e.kind !== 'ink' && (kit.pins(e).some((q) => pointKey(q) === pointKey(pin)) || (e.kind === 'wire' && onPath(wirePoints(e), pin))))) continue;
          if (near.d <= reach && (!best || near.d < best.d)) best = { pin, ...near };
        }
      }
      if (!best) continue;
      const way = cutTo(path, end, best.k, best.at, best.pin);
      next = pointKey(way[0]) === pointKey(way[way.length - 1]) ? next.filter((e) => e !== wire) : next.map((e) => (e === wire ? withPath(wire, way) : e));
    }
  }
  return next;
}

/**
 * The open pin (one nothing else holds: no pin, wire end or wire on it) of `elements` nearest to
 * `p` within `reach`, or null.
 */
export function openPinNear(p: Point, elements: readonly EditorElement[], kit: Kit, reach = INK_PARAMS.tidyReach, of: (part: EditorElement) => boolean = () => true): Point | null {
  let best: { pin: Point; d: number } | null = null;
  for (const part of elements) {
    if (!isPart(part) || !of(part)) continue;
    for (const pin of kit.pins(part)) {
      const d = distance(pin, p);
      if (d <= reach && (!best || d < best.d) && !isMet(pin, elements, kit, part)) best = { pin, d };
    }
  }
  return best?.pin ?? null;
}

/**
 * `elements` with each open end of a new wire within `tidyReach` of an open pin (`openPinNear`)
 * taken on to it, square: a wire drawn to a part whose pin lies short of where its lead was drawn.
 * An older wire's open end only to a new part's pin: the wire was read before the part drawn at
 * its end. Only open pins: a pin or wire something holds is not joined, as that may be a wrong
 * contact.
 */
export function openEndsToOpenPins(before: ReadonlySet<string>, elements: EditorElement[], kit: Kit, params: InkParams = INK_PARAMS): EditorElement[] {
  let next = elements;
  for (const id of elements.filter((e) => e.kind === 'wire').map((e) => e.id)) {
    const of = before.has(id) ? (part: EditorElement) => !before.has(part.id) : undefined;
    for (const end of ['a', 'b'] as const) {
      const wire = next.find((e) => e.id === id);
      if (!wire) break;
      const path = wirePoints(wire);
      const point = end === 'a' ? path[0] : path[path.length - 1];
      if (isMet(point, next, kit, wire)) continue;
      const pin = openPinNear(point, next, kit, params.tidyReach, of);
      if (!pin) continue;
      const way = end === 'a' ? cutTo(path, 'a', 1, point, pin) : cutTo(path, 'b', path.length - 1, point, pin);
      if (pointKey(way[0]) !== pointKey(way[way.length - 1])) next = next.map((e) => (e === wire ? withPath(wire, way) : e));
    }
  }
  return next;
}

const length = (a: Point, b: Point) => Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
const isAcross = (a: Point, b: Point) => a.y === b.y;

/** Whether the piece from `a` to `b` runs through a part's body or along a piece of another wire. */
function blocked(a: Point, b: Point, elements: readonly EditorElement[], self: EditorElement): boolean {
  const [x0, x1, y0, y1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
  for (const e of elements) {
    if (e === self || e.kind === 'ink') continue;
    if (e.kind !== 'wire') {
      const r = body(e);
      if (x0 < r.x + r.w - 1 && x1 > r.x + 1 && y0 < r.y + r.h - 1 && y1 > r.y + 1) return true;
      continue;
    }
    const way = wirePoints(e);
    for (let k = 1; k < way.length; k++) {
      const [c, d] = [way[k - 1], way[k]];
      if (isAcross(a, b) !== isAcross(c, d)) continue;
      if (isAcross(a, b) ? c.y === a.y && Math.min(c.x, d.x) < x1 && Math.max(c.x, d.x) > x0 : c.x === a.x && Math.min(c.y, d.y) < y1 && Math.max(c.y, d.y) > y0) return true;
    }
  }
  return false;
}

/** Whether something other than `self` holds the piece from `a` to `b`: a pin, a wire's end or a wire through it. */
function held(a: Point, b: Point, elements: readonly EditorElement[], kit: Kit, self: EditorElement): boolean {
  const on = (p: Point) => pointKey(p) === pointKey(a) || pointKey(p) === pointKey(b) || onPath([a, b], p);
  return elements.some((e) => {
    if (e === self || e.kind === 'ink') return false;
    if (kit.pins(e).some(on)) return true;
    return e.kind === 'wire' && (onPath(wirePoints(e), a) || onPath(wirePoints(e), b));
  });
}

/**
 * `path` with the run from `path[from]` to `path[to]` (neighbours) moved across onto the line
 * through `onto`; null where it may not move: an end of the wire on it, something holding it, or
 * the moved run, or the pieces stretched to it, blocked; where the wire then keeps as many bends,
 * or comes onto a pin or wire end it did not touch.
 */
function moved(path: Path, from: number, to: number, onto: Point, elements: readonly EditorElement[], kit: Kit, wire: EditorElement): Path | null {
  if (Math.min(from, to) < 1 || Math.max(from, to) > path.length - 2) return null;
  const [a, b] = [path[from], path[to]];
  if (held(a, b, elements, kit, wire)) return null;
  const shift = (p: Point) => (isAcross(a, b) ? { x: p.x, y: onto.y } : { x: onto.x, y: p.y });
  const raw = path.map((p, k) => (k === from || k === to ? shift(p) : p));
  // A folded U leaves a point on the straight line, so until nothing goes.
  let way = simplify(raw);
  for (let fewer = simplify(way); fewer.length < way.length; fewer = simplify(way)) way = fewer;
  // A U one grid line wide, a wobble, comes out straight.
  if (way.length >= path.length) return null;
  // The moved run and the pieces leading to it, as they are now.
  const outer = from < to ? [from - 1, to + 1] : [to - 1, from + 1];
  const changed: [Point, Point][] = [
    [raw[from], raw[to]],
    [raw[outer[0]], raw[Math.min(from, to)]],
    [raw[Math.max(from, to)], raw[outer[1]]],
  ];
  if (changed.some(([p, q]) => pointKey(p) !== pointKey(q) && blocked(p, q, elements, wire))) return null;
  // Nor may it come onto a pin or a wire's end it did not touch: that would join them.
  const touches = (p: Path, q: Point) => onPath(p, q) || pointKey(p[0]) === pointKey(q) || pointKey(p[p.length - 1]) === pointKey(q);
  const others = elements.filter((e) => e !== wire && e.kind !== 'ink').flatMap((e) => kit.pins(e));
  if (others.some((q) => touches(way, q) && !touches(path, q))) return null;
  return way;
}

/**
 * `elements` with the steps of each new wire taken out: a piece of at most `tidyStep` (a Z's step
 * between two runs, a hook at an end, a U's bottom) goes when the run on one side of it can move across onto
 * the line of the other side; the shorter such run moves. A run moves only where `moved` lets it.
 */
export function straightened(before: ReadonlySet<string>, elements: EditorElement[], kit: Kit, params: InkParams = INK_PARAMS): EditorElement[] {
  let next = elements;
  for (const id of elements.filter((e) => e.kind === 'wire' && !before.has(e.id)).map((e) => e.id)) {
    for (let changed = true; changed; ) {
      changed = false;
      const wire = next.find((e) => e.id === id)!;
      const path = wirePoints(wire);
      for (let k = 1; k < path.length && !changed; k++) {
        if (length(path[k - 1], path[k]) > params.tidyStep) continue;
        // The run before the step onto the line of its far end, or the run after onto its near end.
        const options = [
          { run: length(path[k - 2] ?? path[0], path[k - 1]), way: k >= 2 ? moved(path, k - 2, k - 1, path[k], next, kit, wire) : null },
          { run: length(path[k], path[k + 1] ?? path[k]), way: k + 1 < path.length ? moved(path, k, k + 1, path[k - 1], next, kit, wire) : null },
        ].filter((o): o is { run: number; way: Path } => !!o.way);
        if (!options.length) continue;
        const best = options.reduce((x, y) => (y.run < x.run ? y : x));
        next = next.map((e) => (e === wire ? withPath(wire, best.way) : e));
        changed = true;
      }
    }
  }
  return next;
}

/** The wires and parts of `elements` not in `before` tidied (see the file's head). */
export function tidied(before: readonly EditorElement[], elements: EditorElement[], kit: Kit, params: InkParams = INK_PARAMS): EditorElement[] {
  const old = new Set(before.map((e) => e.id));
  let next = openEndsToOpenPins(old, endsToPins(old, partsTakenIn(old, elements, kit), kit, params), kit, params);
  if (!kit.mergeable) return straightened(old, next, kit, params);
  // Merged first, so a step where two wires meet end to end is in one wire; a wire that took a new
  // one in is new.
  const merged = mergedWires(next, kit.pins, kit.joining, kit.mergeable);
  next = merged.elements;
  const changed = new Set([...merged.into].filter(([gone]) => !old.has(gone)).map(([, kept]) => kept));
  return straightened(new Set([...old].filter((id) => !changed.has(id))), next, kit, params);
}
