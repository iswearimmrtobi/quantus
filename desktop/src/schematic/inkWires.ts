import { INK_PARAMS, type InkParams } from '../ink/params';
import { primitives } from '../ink/primitives';
import type { Stroke, XY } from '../ink/strokes';
import { corner, GRID, inside, pointKey, route, simplify, snap, wirePoints, withPath, type Path, type Placeable, type Point } from './geometry';
import { mergedWires, splitWireAt } from './wiring';

/**
 * Drawn wires (plans/hand-drawn-circuits.md, C2): a stroke that reads as a line or a polyline
 * becomes a wire on the grid, its ends snapped onto the pins and wires near them; a dot drawn on a
 * crossing joins the two wires there. Shared by every mode with ink; what a mode's wires are comes
 * from `WireKit`, a part of its `PartKit`.
 */

/** What drawing wires needs of a mode's kit. */
export interface WireKit<E extends Placeable> {
  pins(element: E): Point[];
  joining(elements: E[]): Path[];
  newWire(elements: E[], from: Point, to: Point): E;
  wireJoins(wire: E): boolean;
  mergeable?(wire: E): boolean;
}

const near = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);

/** The grid point on the segment `a`–`b` (along the grid) nearest to `p`. */
function nearestOn(a: Point, b: Point, p: XY): Point {
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, Math.min(lo, hi)), Math.max(lo, hi));
  return a.y === b.y ? { x: clamp(snap(p.x), a.x, b.x), y: a.y } : { x: a.x, y: clamp(snap(p.y), a.y, b.y) };
}

/**
 * Where a drawn wire's end at `p` goes: onto the nearest pin or wire end within one grid step; else
 * onto the nearest grid point in the middle of a wire that joins (a T); else onto the grid.
 */
export function wireEnd<E extends Placeable>(p: XY, elements: readonly E[], kit: WireKit<E>): Point {
  return endOn(p, elements, kit) ?? { x: snap(p.x), y: snap(p.y) };
}

/** Where `wireEnd` snaps `p` onto a pin, a wire end or a wire's middle; null where onto none. */
export function endOn<E extends Placeable>(p: XY, elements: readonly E[], kit: WireKit<E>): Point | null {
  let best: { at: Point; d: number } | null = null;
  for (const element of elements) {
    for (const pin of kit.pins(element)) {
      const d = near(pin, p);
      if (d <= GRID && (!best || d < best.d)) best = { at: pin, d };
    }
  }
  if (best) return best.at;
  for (const wire of elements) {
    if (wire.kind !== 'wire' || !kit.wireJoins(wire)) continue;
    const path = wirePoints(wire);
    for (let k = 1; k < path.length; k++) {
      const at = nearestOn(path[k - 1], path[k], p);
      const d = near(at, p);
      if (d <= GRID && (!best || d < best.d)) best = { at, d };
    }
  }
  return best?.at ?? null;
}

/** Whether the piece from `a` to `b` runs more across than down. */
const sideways = (a: XY, b: XY) => Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);

/** Whether the piece from `a` to `b` is more than `wireAxis` off both axes. */
function slanted(a: XY, b: XY, params: InkParams): boolean {
  const angle = Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x));
  return angle > params.wireAxis && angle < Math.PI / 2 - params.wireAxis;
}

/**
 * The grid path of a wire drawn through `vertices` (drawing coordinates), from `from` to `to` (its
 * ends, already snapped). Pieces within `wireAxis` of an axis run along it, at the grid line nearest
 * to where they were drawn; one slanted piece alone becomes an L with its corner at the far end, as
 * a wire dragged into the open does.
 */
export function gridPath(vertices: readonly XY[], from: Point, to: Point, params: InkParams = INK_PARAMS): Path {
  if (vertices.length < 3) {
    const [a, b] = [vertices[0] ?? from, vertices[vertices.length - 1] ?? to];
    if (slanted(a, b, params)) return simplify([from, corner(from, to, sideways(a, b)), to]);
    return route(from, to, sideways(a, b));
  }
  // Runs of pieces the same way, across or down, each at the mean of its points.
  const runs: { across: boolean; points: XY[] }[] = [];
  for (let k = 1; k < vertices.length; k++) {
    const across = sideways(vertices[k - 1], vertices[k]);
    const last = runs[runs.length - 1];
    if (last?.across === across) last.points.push(vertices[k]);
    else runs.push({ across, points: [vertices[k - 1], vertices[k]] });
  }
  if (runs.length === 1) return route(from, to, runs[0].across);
  const at = runs.map(({ across, points }) => snap(points.reduce((s, p) => s + (across ? p.y : p.x), 0) / points.length));
  // The first and last run go through the wire's ends.
  at[0] = runs[0].across ? from.y : from.x;
  at[runs.length - 1] = runs[runs.length - 1].across ? to.y : to.x;
  const path: Path = [from];
  for (let k = 0; k < runs.length - 1; k++) path.push(runs[k].across ? { x: at[k + 1], y: at[k] } : { x: at[k], y: at[k + 1] });
  path.push(to);
  return simplify(path);
}

/** The vertices of `stroke` when it reads as a wire (a line or a polyline), else null. */
export function wireVertices(stroke: Stroke, zoom = 1, params: InkParams = INK_PARAMS): XY[] | null {
  const read = primitives(stroke, zoom, params)[0];
  if (!read || read.score < params.wireMinScore) return null;
  if (read.kind === 'line') return [read.a, read.b];
  if (read.kind === 'polyline') return read.points;
  return null;
}

/** A wire drawn through `vertices` into `elements`, or null when its ends snap to the same point. */
export function drawnWire<E extends Placeable>(vertices: readonly XY[], elements: E[], kit: WireKit<E>, params: InkParams = INK_PARAMS): E | null {
  const from = wireEnd(vertices[0], elements, kit);
  const to = wireEnd(vertices[vertices.length - 1], elements, kit);
  if (pointKey(from) === pointKey(to)) return null;
  return withPath(kit.newWire(elements, from, to), gridPath(vertices, from, to, params));
}

/**
 * `elements` with two wires that cross within one grid step of `p` joined there: the first is cut
 * at the crossing, so its new ends lie in the middle of the other. Null where no two wires cross.
 */
export function joinedAtCrossing<E extends Placeable>(p: XY, elements: E[], kit: WireKit<E>): E[] | null {
  const wires = elements.filter((e) => e.kind === 'wire' && kit.wireJoins(e));
  let best: { wire: E; at: Point; d: number } | null = null;
  for (let i = 0; i < wires.length; i++) {
    const path = wirePoints(wires[i]);
    for (let j = 0; j < wires.length; j++) {
      if (i === j) continue;
      const other = wirePoints(wires[j]);
      for (let k = 1; k < path.length; k++) {
        for (let l = 1; l < other.length; l++) {
          const [a, b, c, d] = [path[k - 1], path[k], other[l - 1], other[l]];
          // Only an across piece and a down piece cross.
          if ((a.y === b.y) === (c.y === d.y)) continue;
          const at = a.y === b.y ? { x: c.x, y: a.y } : { x: a.x, y: c.y };
          if (!inside(a, b, at) || !inside(c, d, at)) continue;
          const dist = near(at, p);
          if (dist <= GRID && (!best || dist < best.d)) best = { wire: wires[i], at, d: dist };
        }
      }
    }
  }
  if (!best) return null;
  const id = kit.newWire(elements, best.at, best.at).id;
  const split = splitWireAt(best.wire, best.at, id);
  if (!split) return null;
  const at = elements.indexOf(best.wire);
  return [...elements.slice(0, at), split[0], ...elements.slice(at + 1), split[1]];
}

/**
 * The strokes of one cluster read as wires into `elements`: each line or polyline a wire, each dot
 * on a crossing a junction, and wires that now meet end to end merged. Null when a stroke is
 * neither: then the cluster is something else.
 */
export function inkWires<E extends Placeable>(strokes: readonly Stroke[], elements: E[], kit: WireKit<E>, zoom = 1, params: InkParams = INK_PARAMS): E[] | null {
  let next = elements;
  const dots: XY[] = [];
  for (const stroke of strokes) {
    const read = primitives(stroke, zoom, params)[0];
    if (read?.kind === 'dot') {
      dots.push(read.at);
      continue;
    }
    const vertices = wireVertices(stroke, zoom, params);
    const wire = vertices && drawnWire(vertices, next, kit, params);
    if (!wire) return null;
    next = [...next, wire];
  }
  // The dots after the wires, so a dot drawn before the second wire of a crossing joins it too.
  for (const dot of dots) {
    const joined = joinedAtCrossing(dot, next, kit);
    if (!joined) return null;
    next = joined;
  }
  return kit.mergeable ? mergedWires(next, kit.pins, kit.joining, kit.mergeable).elements : next;
}
