import { GRID, pointKey, route, simplify, snap, wirePoints, type Path, type Placeable, type Point } from './geometry';

/**
 * The rules a wire is laid by: it leaves a pin outward or sideways, never back into its own part,
 * and comes into a pin the same way; and it never runs along another wire, though it may cross one
 * or meet it at a point. `clearRoute` finds a way that keeps them.
 */

/** Which way a wire may leave or reach the ends of a path, and the wires it must not run along. */
export interface RouteRules {
  /** The ways the pins at the start point out of their parts (`pinOutward`); none for open ends. */
  outFrom?: Point[];
  /** The same at the end. */
  outTo?: Point[];
  /** The other wires' paths. */
  avoid?: Path[];
}

/**
 * Which way the pin at `point` points out of `part`: from the part's middle to the pin, along the
 * axis it lies on, or along both at 45°. Null for a pin on the middle (a ground), which may be left
 * any way.
 */
export function pinOutward(part: Placeable, point: Point): Point | null {
  const [dx, dy] = [point.x - part.x, point.y - part.y];
  if (dx === 0 && dy === 0) return null;
  if (Math.abs(dx) === Math.abs(dy)) return { x: Math.sign(dx), y: Math.sign(dy) };
  return Math.abs(dx) > Math.abs(dy) ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
}

/** The ways out of every part (not wire) with a pin at `point`. */
export function pinOutwardsAt<E extends Placeable>(elements: E[], point: Point, pins: (e: E) => Point[]): Point[] {
  const key = pointKey(point);
  const ways: Point[] = [];
  for (const part of elements) {
    if (part.kind === 'wire' || !pins(part).some((pin) => pointKey(pin) === key)) continue;
    const out = pinOutward(part, point);
    if (out) ways.push(out);
  }
  return ways;
}

/** The paths of the wires of `elements`, but `except`. */
export const wirePaths = <E extends Placeable>(elements: E[], except?: string): Path[] =>
  elements.filter((e) => e.kind === 'wire' && e.id !== except).map(wirePoints);

/** The way from `a` to `b`, one step on each axis at most. */
const way = (a: Point, b: Point): Point => ({ x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) });
const dot = (p: Point, q: Point) => p.x * q.x + p.y * q.y;

/** Whether `path` leaves its start and reaches its end the ways the pins there allow. */
export function legalEnds(path: Path, outFrom: Point[] = [], outTo: Point[] = []): boolean {
  if (path.length < 2 || pointKey(path[0]) === pointKey(path[path.length - 1])) return true;
  const first = way(path[0], path[1]);
  const last = way(path[path.length - 1], path[path.length - 2]);
  return outFrom.every((o) => dot(first, o) >= 0) && outTo.every((o) => dot(last, o) >= 0);
}

/** Whether two straight pieces run along each other for some length. */
function along([a, b]: [Point, Point], [c, d]: [Point, Point]): boolean {
  if (a.y === b.y && c.y === d.y && a.y === c.y && a.x !== b.x && c.x !== d.x) {
    return Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) > Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
  }
  if (a.x === b.x && c.x === d.x && a.x === c.x && a.y !== b.y && c.y !== d.y) {
    return Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) > Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
  }
  return false;
}

const pieces = (path: Path): [Point, Point][] => path.slice(1).map((p, k) => [path[k], p]);

/** Whether `path` runs along one of `others` (or along itself) for some length; crossing is no overlap. */
export function overlaps(path: Path, others: Path[]): boolean {
  const own = pieces(path);
  for (let i = 0; i < own.length; i++) for (let j = i + 1; j < own.length; j++) if (along(own[i], own[j])) return true;
  return others.some((other) => {
    const theirs = pieces(other);
    return own.some((piece) => theirs.some((their) => along(piece, their)));
  });
}

/** Whether `path` keeps `rules`. */
export const keeps = (path: Path, rules: RouteRules) => legalEnds(path, rules.outFrom, rules.outTo) && !overlaps(path, rules.avoid ?? []);

/** How far the shapes `clearRoute` tries reach out, in grid steps. */
const REACH = 6;

/** The shapes to try from `from` to `to`, the one `route` lays first. */
function candidates(from: Point, to: Point, across: boolean, acrossTo: boolean): Path[] {
  const shapes: Path[] = [route(from, to, across, acrossTo), route(from, to, !across, !acrossTo), route(from, to, across, !acrossTo), route(from, to, !across, acrossTo)];
  const [midX, midY] = [snap((from.x + to.x) / 2), snap((from.y + to.y) / 2)];
  for (let k = 1; k <= REACH; k++) {
    for (const sign of [1, -1]) {
      const d = sign * k * GRID;
      for (const x of [midX + d, from.x + d, to.x + d]) shapes.push(simplify([from, { x, y: from.y }, { x, y: to.y }, to]));
      for (const y of [midY + d, from.y + d, to.y + d]) shapes.push(simplify([from, { x: from.x, y }, { x: to.x, y }, to]));
    }
  }
  return shapes;
}

/**
 * A way from `from` to `to` that keeps `rules`: the one `route` lays (leaving sideways when
 * `across`, coming in sideways when `acrossTo`) if it does, else the first of a few other shapes
 * that does, else the shortest with the fewest corners on the grid around. Null when there is none.
 */
export function clearRoute(from: Point, to: Point, across: boolean, acrossTo: boolean = across, rules: RouteRules = {}): Path | null {
  if (pointKey(from) === pointKey(to)) return [from, to];
  for (const path of candidates(from, to, across, acrossTo)) if (keeps(path, rules)) return path;
  return searched(from, to, rules);
}

/** The ways a step on the grid goes. */
const STEPS: Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];
/** What a corner costs, in grid steps: a longer way with fewer corners is better. */
const CORNER = 3;
/** How far around the ends the search goes, in grid steps. */
const ROOM = 8;

/**
 * The cheapest way on the grid from `from` to `to` that keeps `rules`, within `ROOM` steps of the
 * box around them; null when there is none. Both ends must lie on the grid.
 */
function searched(from: Point, to: Point, rules: RouteRules): Path | null {
  if (from.x % GRID || from.y % GRID || to.x % GRID || to.y % GRID) return null;
  const blocked = new Set<string>();
  const edge = (p: Point, q: Point) => (p.x < q.x || p.y < q.y ? `${pointKey(p)}|${pointKey(q)}` : `${pointKey(q)}|${pointKey(p)}`);
  for (const path of rules.avoid ?? []) {
    for (const [a, b] of pieces(path)) {
      if (a.x % GRID || a.y % GRID || b.x % GRID || b.y % GRID) continue;
      const step = way(a, b);
      if (step.x && step.y) continue;
      for (let p = a; pointKey(p) !== pointKey(b); ) {
        const q = { x: p.x + step.x * GRID, y: p.y + step.y * GRID };
        blocked.add(edge(p, q));
        p = q;
      }
    }
  }
  const [x0, x1] = [Math.min(from.x, to.x) - ROOM * GRID, Math.max(from.x, to.x) + ROOM * GRID];
  const [y0, y1] = [Math.min(from.y, to.y) - ROOM * GRID, Math.max(from.y, to.y) + ROOM * GRID];
  const [outFrom, outTo] = [rules.outFrom ?? [], rules.outTo ?? []];
  // Dijkstra over (point, way it was reached), in a heap by cost.
  type State = { at: Point; dir: number; cost: number; back: State | null };
  const best = new Map<string, number>();
  const heap: State[] = [];
  const push = (s: State) => {
    heap.push(s);
    for (let i = heap.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (heap[parent].cost <= heap[i].cost) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  };
  const pop = (): State => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const [l, r] = [2 * i + 1, 2 * i + 2];
        let m = i;
        if (l < heap.length && heap[l].cost < heap[m].cost) m = l;
        if (r < heap.length && heap[r].cost < heap[m].cost) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const start = { at: from, dir: -1, cost: 0, back: null };
  push(start);
  const toKey = pointKey(to);
  const fromKey = pointKey(from);
  while (heap.length) {
    const state = pop();
    const key = `${pointKey(state.at)}#${state.dir}`;
    if ((best.get(key) ?? Infinity) < state.cost) continue;
    if (pointKey(state.at) === toKey) {
      const path: Point[] = [];
      for (let s: State | null = state; s; s = s.back) path.push(s.at);
      return simplify(path.reverse());
    }
    STEPS.forEach((step, dir) => {
      // No turning back on itself.
      if (state.dir >= 0 && (dir + 2) % 4 === state.dir) return;
      if (state.dir < 0 && !outFrom.every((o) => dot(step, o) >= 0)) return;
      const next = { x: state.at.x + step.x * GRID, y: state.at.y + step.y * GRID };
      if (next.x < x0 || next.x > x1 || next.y < y0 || next.y > y1 || pointKey(next) === fromKey) return;
      if (blocked.has(edge(state.at, next))) return;
      // Into the end only the way its pins allow.
      if (pointKey(next) === toKey && !outTo.every((o) => dot(step, o) <= 0)) return;
      const cost = state.cost + 1 + (state.dir >= 0 && state.dir !== dir ? CORNER : 0);
      const nextKey = `${pointKey(next)}#${dir}`;
      if ((best.get(nextKey) ?? Infinity) <= cost) return;
      best.set(nextKey, cost);
      push({ at: next, dir, cost, back: state });
    });
  }
  return null;
}

/**
 * The wire a drag from `from` to `to` draws, as `drawnPath` lays it (`across`, `betweenPins`,
 * `pinsAcross` as there) where it keeps `rules`, else another way that does; null when none does.
 */
export function clearDrawnPath(
  from: Point,
  to: Point,
  across: boolean | null,
  betweenPins: boolean,
  pinsAcross: { from: boolean | null; to: boolean | null },
  rules: RouteRules,
): Path | null {
  const sideways = across ?? Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
  // Into the open, an L with its corner at the far end: leaving one way and arriving the other.
  if (!betweenPins) return clearRoute(from, to, sideways, !sideways, rules);
  const leaves = pinsAcross.from ?? sideways;
  return clearRoute(from, to, leaves, pinsAcross.to ?? leaves, rules);
}
