import { inside, onPath, pinAcrossAt, pointKey, route, simplify, wireEnds, wirePoints, withPath, type Path, type Placeable, type Point } from './geometry';
import { clearRoute, keeps, legalEnds, overlaps, pinOutwardsAt, wirePaths, type RouteRules } from './routing';

/**
 * Wires that keep up with the parts: an end on a pin goes where the pin goes, the wire laid anew
 * across and down; and two wires that meet end to end with nothing else there become one.
 */

/** A wire end that sits on a pin of a part that moves, and the wire as it was before. */
export interface Attachment<E> {
  wire: E;
  end: 'a' | 'b';
  part: string;
  /** Which of the part's pins, by its place in `pins(part)`. */
  pin: number;
}

/**
 * The ends of the wires not in `moving` that sit on a pin of a part in `moving`, a moving wire's
 * end included: those follow when the parts move or turn.
 */
export function attachments<E extends Placeable>(elements: E[], moving: Set<string>, pins: (e: E) => Point[]): Attachment<E>[] {
  const pinAt = new Map<string, { part: string; pin: number }>();
  for (const element of elements) {
    if (!moving.has(element.id)) continue;
    pins(element).forEach((point, pin) => {
      if (!pinAt.has(pointKey(point))) pinAt.set(pointKey(point), { part: element.id, pin });
    });
  }
  const found: Attachment<E>[] = [];
  for (const wire of elements) {
    if (wire.kind !== 'wire' || moving.has(wire.id)) continue;
    const [a, b] = wireEnds(wire);
    for (const [end, point] of [['a', a], ['b', b]] as const) {
      const at = pinAt.get(pointKey(point));
      if (at) found.push({ wire, end, ...at });
    }
  }
  return found;
}

/**
 * Which pins of the parts in `moving` touch which wires not in `moving` in a way that joins them
 * by moving, as `part:pin|wire`: on a corner or in the middle of a wire, or with two pins of one
 * part on the same wire (which would short it). A pin set on a wire's end is placed there on
 * purpose and counts as drawn; one dragged across a wire's middle is not. With `all`, every pin
 * on a wire counts, at its ends too: what the parts touched before a move. See `touchesNewWire`.
 */
export function wireContacts<E extends Placeable>(elements: E[], moving: Set<string>, pins: (e: E) => Point[], all = false): Set<string> {
  const wires = elements.filter((e) => e.kind === 'wire' && !moving.has(e.id)).map((wire) => ({ id: wire.id, path: wirePoints(wire) }));
  const contacts = new Set<string>();
  for (const part of elements) {
    if (part.kind === 'wire' || !moving.has(part.id)) continue;
    const onEnds = new Map<string, number[]>();
    pins(part).forEach((point, pin) => {
      const key = pointKey(point);
      for (const { id, path } of wires) {
        if (onPath(path, point)) contacts.add(`${part.id}:${pin}|${id}`);
        else if (key === pointKey(path[0]) || key === pointKey(path[path.length - 1])) onEnds.set(id, [...(onEnds.get(id) ?? []), pin]);
      }
    });
    for (const [id, on] of onEnds) {
      const inMiddle = [...contacts].some((c) => c.startsWith(`${part.id}:`) && c.endsWith(`|${id}`));
      if (all || on.length > 1 || inMiddle) for (const pin of on) contacts.add(`${part.id}:${pin}|${id}`);
    }
  }
  return contacts;
}

/** Whether moving or turning the parts of `moving` from `before` to `after` puts a pin on a wire it did not touch. */
export function touchesNewWire<E extends Placeable>(before: E[], after: E[], moving: Set<string>, pins: (e: E) => Point[]): boolean {
  const had = wireContacts(before, moving, pins, true);
  return [...wireContacts(after, moving, pins)].some((contact) => !had.has(contact));
}

/** Whether a path leaves its start sideways: a straight path that goes nowhere counts as sideways. */
const leavesAcross = (path: Path) => path[0].y === path[1].y;

/** Which way a wire leaves its ends `a` and `b`, by the pins there: sideways (true), upright, or unknown (null). */
export interface EndsAcross {
  a?: boolean | null;
  b?: boolean | null;
}

/**
 * `wire` with its ends moved to `a` and `b`. Moved alike, it moves as a whole. A wire of up to two
 * corners is laid anew with `route`, leaving each end the way its pin points (`across`), or else
 * the way it left it before; a longer one keeps its corners and only its last leg at each moved end
 * slides along.
 */
export function rerouted<E extends Placeable>(wire: E, a: Point, b: Point, across: EndsAcross = {}): E {
  const path = wirePoints(wire);
  const [oldA, oldB] = [path[0], path[path.length - 1]];
  const [da, db] = [{ x: a.x - oldA.x, y: a.y - oldA.y }, { x: b.x - oldB.x, y: b.y - oldB.y }];
  if (da.x === db.x && da.y === db.y) return withPath(wire, path.map((p) => ({ x: p.x + da.x, y: p.y + da.y })));
  if (path.length <= 4) {
    // Led from the end that stays, so that it keeps its way out of its pin.
    const aStays = da.x === 0 && da.y === 0;
    const bStays = db.x === 0 && db.y === 0;
    const atA = across.a ?? null;
    const atB = across.b ?? null;
    if (bStays && !aStays) {
      const leaves = atB ?? leavesAcross([...path].reverse());
      return withPath(wire, route(b, a, leaves, atA ?? leaves).reverse());
    }
    const leaves = atA ?? leavesAcross(path);
    return withPath(wire, route(a, b, leaves, atB ?? leaves));
  }
  return withPath(wire, slid(slid(path, b).reverse(), a).reverse());
}

/**
 * The way of `wire` with its `end` pulled to `at`. A straight wire stays straight: the end moves
 * along the axis it is pulled most. One with corners is laid anew from its other end, by `rules`
 * where it can be.
 */
export function pulledEnd<E extends Placeable>(wire: E, end: 'a' | 'b', at: Point, rules?: RouteRules): Path {
  const path = wirePoints(wire);
  const [a, b] = [path[0], path[path.length - 1]];
  if (path.length === 2) {
    const other = end === 'a' ? b : a;
    const pulled = Math.abs(at.x - other.x) >= Math.abs(at.y - other.y) ? { x: at.x, y: other.y } : { x: other.x, y: at.y };
    return end === 'a' ? [pulled, other] : [other, pulled];
  }
  const laid = wirePoints(end === 'a' ? rerouted(wire, at, b) : rerouted(wire, a, at));
  if (!rules || keeps(laid, rules)) return laid;
  const leaves = laid[0].y === laid[1].y;
  const arrives = laid[laid.length - 1].y === laid[laid.length - 2].y;
  return clearRoute(laid[0], laid[laid.length - 1], leaves, arrives, rules) ?? laid;
}

/**
 * `path` with its last point moved to `to`: the corner before the last leg slides with it, so the
 * last leg keeps its direction and the one before it stretches.
 */
function slid(path: Path, to: Point): Path {
  const n = path.length;
  const [before, corner] = [path[n - 3], path[n - 2]];
  const along = before.y === corner.y;
  const moved = along ? { x: to.x, y: before.y } : { x: before.x, y: to.y };
  return [...path.slice(0, n - 2), moved, to];
}

/**
 * `elements` with each attached wire end where its pin is now, the wire laid anew: leaving each pin
 * outward or sideways and along no other wire, where there is such a way (`clearRoute`); else as
 * `rerouted` lays it, which `faultsAdded` then finds.
 */
export function followed<E extends Placeable>(elements: E[], attached: Attachment<E>[], pins: (e: E) => Point[]): E[] {
  if (!attached.length) return elements;
  const byId = new Map(elements.map((e) => [e.id, e]));
  const ends = new Map<string, { wire: E; a?: Point; b?: Point }>();
  for (const { wire, end, part, pin } of attached) {
    const moved = byId.get(part);
    const point = moved && pins(moved)[pin];
    if (!point) continue;
    const entry = ends.get(wire.id) ?? { wire };
    entry[end] = point;
    ends.set(wire.id, entry);
  }
  let current = elements;
  for (const [id, entry] of ends) {
    const [oldA, oldB] = wireEnds(entry.wire);
    const [a, b] = [entry.a ?? oldA, entry.b ?? oldB];
    // Each end leaves the way the pin it sits on points: an upright pin and a sideways one make an L.
    const across = { a: pinAcrossAt(current, a, pins), b: pinAcrossAt(current, b, pins) };
    // Its whole way anew: a wire laid straight again must not keep the corners it had a step before.
    const laid = wirePoints(rerouted(entry.wire, a, b, across));
    const rules = { outFrom: pinOutwardsAt(current, a, pins), outTo: pinOutwardsAt(current, b, pins), avoid: wirePaths(current, id) };
    const leaves = across.a ?? laid[0].y === laid[1].y;
    const path = keeps(laid, rules) ? laid : (clearRoute(a, b, leaves, across.b ?? leaves, rules) ?? laid);
    current = current.map((e) => (e.id === id ? withPath(e, path) : e));
  }
  return current;
}

/**
 * What is wrong with the wires of `elements`: two that run along each other (`overlap:W1|W2`), one
 * that runs along itself (`overlap:W1|W1`), and an end that runs back into the part whose pin it
 * sits on (`end:W1`).
 */
export function wiringFaults<E extends Placeable>(elements: E[], pins: (e: E) => Point[]): Set<string> {
  const wires = elements.filter((e) => e.kind === 'wire').map((e) => ({ id: e.id, path: wirePoints(e) }));
  const box = (path: Path) => {
    const xs = path.map((p) => p.x);
    const ys = path.map((p) => p.y);
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  };
  const boxes = wires.map((w) => box(w.path));
  const faults = new Set<string>();
  wires.forEach((wire, i) => {
    if (overlaps(wire.path, [])) faults.add(`overlap:${wire.id}|${wire.id}`);
    const [ax0, ax1, ay0, ay1] = boxes[i];
    for (let j = i + 1; j < wires.length; j++) {
      const [bx0, bx1, by0, by1] = boxes[j];
      if (ax1 < bx0 || bx1 < ax0 || ay1 < by0 || by1 < ay0) continue;
      if (overlaps(wire.path, [wires[j].path])) faults.add(`overlap:${wire.id}|${wires[j].id}`);
    }
    const [a, b] = [wire.path[0], wire.path[wire.path.length - 1]];
    if (!legalEnds(wire.path, pinOutwardsAt(elements, a, pins), pinOutwardsAt(elements, b, pins))) faults.add(`end:${wire.id}`);
  });
  return faults;
}

/** Whether `after` has a fault of its wires (`wiringFaults`) that `before` did not have. */
export function faultsAdded<E extends Placeable>(before: E[], after: E[], pins: (e: E) => Point[]): boolean {
  const had = wiringFaults(before, pins);
  return [...wiringFaults(after, pins)].some((fault) => !had.has(fault));
}

/** The fields that make a wire what it is, besides where it runs. */
const PLACE = new Set(['id', 'kind', 'x', 'y', 'x2', 'y2', 'bends', 'rotation']);

/** Whether two wires are alike but for where they run: the same material, the same resistance. */
function alike(p: Placeable, q: Placeable): boolean {
  const fields = (e: Placeable) =>
    Object.entries(e)
      .filter(([key, value]) => !PLACE.has(key) && value !== undefined && value !== '')
      .sort(([k], [l]) => k.localeCompare(l));
  return JSON.stringify(fields(p)) === JSON.stringify(fields(q));
}

/** A drawing after `mergedWires`, and the id of the wire each merged one went into. */
export interface Merged<E> {
  elements: E[];
  into: Map<string, string>;
}

/**
 * `elements` with every two wires that meet end to end merged into one: where exactly two pins or
 * wire ends sit, both of them ends of `mergeable` wires alike, and no wire of `joining` passes
 * through. The wire drawn first takes the other in and keeps its id. `elements` itself comes back
 * when nothing was merged.
 */
export function mergedWires<E extends Placeable>(
  elements: E[],
  pins: (e: E) => Point[],
  joining: (elements: E[]) => Path[],
  mergeable: (wire: E) => boolean,
): Merged<E> {
  let current = elements;
  const into = new Map<string, string>();
  for (;;) {
    const merge = nextMerge(current, pins, joining(current), mergeable);
    if (!merge) return { elements: current, into };
    const [first, second] = merge;
    const lead = wirePoints(first.wire);
    const tail = wirePoints(second.wire);
    // From the first wire's other end to where they meet, on to the second wire's other end.
    const toMeeting = first.end === 'b' ? lead : [...lead].reverse();
    const fromMeeting = second.end === 'a' ? tail : [...tail].reverse();
    const joined = withPath(first.wire, simplify([...toMeeting, ...fromMeeting.slice(1)]));
    current = current.filter((e) => e.id !== second.wire.id).map((e) => (e.id === first.wire.id ? joined : e));
    into.set(second.wire.id, first.wire.id);
    for (const [gone, kept] of into) if (kept === second.wire.id) into.set(gone, first.wire.id);
  }
}

/** The first point where two wires meet end to end and may be merged, with the two in drawing order. */
function nextMerge<E extends Placeable>(elements: E[], pins: (e: E) => Point[], paths: Path[], mergeable: (wire: E) => boolean) {
  const at = new Map<string, { element: E; end: 'a' | 'b' | null }[]>();
  for (const element of elements) {
    const points = pins(element);
    const [a, b] = element.kind === 'wire' ? wireEnds(element) : [null, null];
    points.forEach((point) => {
      const key = pointKey(point);
      const end = a && pointKey(a) === key ? 'a' : b && pointKey(b) === key ? 'b' : null;
      at.set(key, [...(at.get(key) ?? []), { element, end }]);
    });
  }
  for (const [key, meeting] of at) {
    if (meeting.length !== 2) continue;
    const [p, q] = meeting;
    if (p.element === q.element || !p.end || !q.end || p.element.kind !== 'wire' || q.element.kind !== 'wire') continue;
    if (!mergeable(p.element) || !mergeable(q.element) || !alike(p.element, q.element)) continue;
    const point = key.split(',').map(Number);
    const here = { x: point[0], y: point[1] };
    if (paths.some((path) => onPath(path, here))) continue;
    // Two wires that close a ring stay two: one wire cannot start and end at the same point.
    const [pOther, qOther] = [p.end === 'a' ? wireEnds(p.element)[1] : wireEnds(p.element)[0], q.end === 'a' ? wireEnds(q.element)[1] : wireEnds(q.element)[0]];
    if (pointKey(pOther) === pointKey(qOther)) continue;
    const order = elements.indexOf(p.element) < elements.indexOf(q.element);
    const [first, second] = order ? [p, q] : [q, p];
    return [
      { wire: first.element, end: first.end },
      { wire: second.element, end: second.end },
    ] as const;
  }
  return null;
}

/**
 * `wire` cut at `at`, a point in the middle of one of its pieces or on a corner: the piece up to
 * `at` keeps the wire's id, the rest becomes a copy with `id`. Null when `at` is not inside the wire.
 */
export function splitWireAt<E extends Placeable>(wire: E, at: Point, id: string): [E, E] | null {
  const path = wirePoints(wire);
  if (!onPath(path, at)) return null;
  const key = pointKey(at);
  for (let k = 1; k < path.length; k++) {
    const corner = k < path.length - 1 && pointKey(path[k]) === key;
    if (!corner && !inside(path[k - 1], path[k], at)) continue;
    const head = simplify([...path.slice(0, k), at]);
    const tail = simplify([at, ...path.slice(corner ? k + 1 : k)]);
    return [withPath(wire, head), withPath({ ...wire, id }, tail)];
  }
  return null;
}

/**
 * `elements` with a part whose pins are `pins` set into the wire under it: where both pins lie on
 * one straight piece of a wire, the wire is cut there and the piece between the pins dropped. The
 * piece before keeps the wire's id, the piece after gets `id`; a piece of no length is left out.
 * Null where no wire runs under both pins.
 */
export function insertedIntoWire<E extends Placeable>(elements: E[], pins: [Point, Point], id: string): E[] | null {
  for (const wire of elements) {
    if (wire.kind !== 'wire') continue;
    const path = wirePoints(wire);
    for (let k = 1; k < path.length; k++) {
      const [a, b] = [path[k - 1], path[k]];
      const on = (p: Point) => inside(a, b, p) || pointKey(p) === pointKey(a) || pointKey(p) === pointKey(b);
      if (!pins.every(on) || pointKey(pins[0]) === pointKey(pins[1])) continue;
      // The pins in the order the wire runs.
      const along = (p: Point) => Math.abs(p.x - a.x) + Math.abs(p.y - a.y);
      const [first, second] = along(pins[0]) <= along(pins[1]) ? pins : [pins[1], pins[0]];
      const head = simplify([...path.slice(0, k), first]);
      const tail = simplify([second, ...path.slice(k)]);
      const long = (piece: Path) => pointKey(piece[0]) !== pointKey(piece[piece.length - 1]);
      const pieces = [long(head) && withPath(wire, head), long(tail) && withPath({ ...wire, id }, tail)].filter((e): e is E => !!e);
      const at = elements.indexOf(wire);
      return [...elements.slice(0, at), ...pieces, ...elements.slice(at + 1)];
    }
  }
  return null;
}
