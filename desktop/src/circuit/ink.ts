import type { TextKey } from '../i18n';
import { clusters } from '../ink/batch';
import { INK_PARAMS, type InkParams } from '../ink/params';
import { primitives } from '../ink/primitives';
import { readLabel, type LabelReading } from '../ink/label';
import { arbitrate, isLabel } from '../ink/recognize';
import { boxOf, distance, pathLength, type Stroke, type XY } from '../ink/strokes';
import { marked, readSymbols, type Piece, type SymbolReading } from '../ink/symbols';
import { GRID, pointKey, snap, type Point, type Rect } from '../schematic/geometry';
import { drawnWire, endOn, joinedAtCrossing, wireEnd, wireVertices } from '../schematic/inkWires';
import type { InkAdapter, InkGhost, PartKit } from '../schematic/kit';
import { insertedIntoWire, mergedWires } from '../schematic/wiring';
import { appliedLabel, labelContextOf, type LabelOptions } from './inkLabel';
import { builtInGlyphs } from '../ink/glyphs';
import { openPinNear, tidied } from './inkTidy';
import { body, freshId, HALF, type EditorElement, type EditorKind } from './model';

/**
 * The electronics and Kirchhoff editors' ink (`circuitKit`'s `ink`). Each cluster of a batch is read
 * as parts with their leads and the wires drawn on from them (C3, C4), else as wires alone (C2),
 * else as a label written at a part (D5); which of them, or a part and then its label, the arbiter
 * decides (D6). What none reads is kept as an ink note.
 */

type Kit = PartKit<EditorElement, EditorKind>;

const tenth = (value: number) => Math.round(value * 10) / 10;
const snapped = (p: XY): Point => ({ x: snap(p.x), y: snap(p.y) });
/** How far `p` lies from the line through `a` and `b`. */
const segmentDistanceToLine = (a: XY, b: XY, p: XY) => {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  return Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / (Math.hypot(dx, dy) || 1);
};

/**
 * `batch` as a new ink note among `elements`: placed at the middle of the strokes' box, with each
 * stroke's points relative to it as x, y pairs to 0.1 px.
 */
export function noteOf(batch: Stroke[], elements: EditorElement[]): EditorElement {
  const points = batch.flat();
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = tenth((Math.min(...xs) + Math.max(...xs)) / 2);
  const y = tenth((Math.min(...ys) + Math.max(...ys)) / 2);
  return {
    id: freshId(elements, 'ink'),
    kind: 'ink',
    x,
    y,
    rotation: 0,
    strokes: batch.filter((stroke) => stroke.length).map((stroke) => stroke.flatMap((p) => [tenth(p.x - x), tenth(p.y - y)])),
  };
}

/** Whether two boxes overlap by more than a sliver. */
const overlap = (a: Rect, b: Rect) => a.x + 1 < b.x + b.w && b.x + 1 < a.x + a.w && a.y + 1 < b.y + b.h && b.y + 1 < a.y + a.h;

/** A part placed into the drawing: the drawing afterwards and its pins; or the message why not, and the kind it names. */
type Placed = { elements: EditorElement[]; part: EditorElement; pins: Point[] } | { flash: TextKey; kind?: EditorKind };

/**
 * Where the part `reading` reads goes, turned as drawn: of the grid points within `placeReach` of
 * its snapped middle, the one whose pins land on the most pins and wires of `elements`, then the
 * nearest to where it was drawn, across its axis halfway between the body and its drawn leads (what
 * the wires run on from), along it at the body; never where its body would overlap another part's.
 * Null where it would at its snapped middle: it was drawn onto that part.
 */
export function placeOf(reading: SymbolReading, elements: readonly EditorElement[], kit: Kit, params: InkParams = INK_PARAMS): EditorElement | null {
  const kind = reading.kind as EditorKind;
  const angle = (reading.rotation * Math.PI) / 2;
  const axis = { x: Math.cos(angle), y: Math.sin(angle) };
  const across = { x: -axis.y, y: axis.x };
  const leads = reading.leads.filter((l): l is XY => !!l);
  const along = (p: XY) => p.x * axis.x + p.y * axis.y;
  const side = (p: XY) => p.x * across.x + p.y * across.y;
  const drawnAlong = along(reading.centre);
  // A lead's end may lie at the corner where the wire it runs into turns, so the body counts too.
  const drawnSide = leads.length ? (side(reading.centre) + leads.reduce((sum, l) => sum + side(l), 0) / leads.length) / 2 : side(reading.centre);
  const parts = elements.filter((e) => e.kind !== 'wire' && e.kind !== 'ink');
  const base = { x: snap(reading.centre.x), y: snap(reading.centre.y) };
  const steps = Math.floor(params.placeReach / GRID);
  const fits = (part: EditorElement) => !parts.some((e) => overlap(body(part), body(e)));
  // Drawn onto another part, it has no room, wherever it might fit.
  if (!fits({ ...kit.newPart([...elements], kind, base), rotation: reading.rotation })) return null;
  let best: { part: EditorElement; cost: number } | null = null;
  for (let i = -steps; i <= steps; i++) {
    for (let j = -steps; j <= steps; j++) {
      const at = { x: base.x + i * GRID, y: base.y + j * GRID };
      const part: EditorElement = { ...kit.newPart([...elements], kind, at), rotation: reading.rotation };
      if (!fits(part)) continue;
      const landed = kit.pins(part).filter((pin) => {
        const onto = endOn(pin, elements, kit);
        return onto && pointKey(onto) === pointKey(pin);
      }).length;
      const cost = Math.abs(side(at) - drawnSide) + Math.abs(along(at) - drawnAlong) / 2 - landed * params.placeLanding;
      if (!best || cost < best.cost - 1e-9) best = { part, cost };
    }
  }
  return best?.part ?? null;
}

/**
 * The part `reading` reads, placed into `elements` (`placeOf`; a ground's or a terminal's point
 * onto a pin or wire near it) and set into a straight wire under both its pins. Not placed where
 * the mode has no such part, where its body would overlap another part's, or past two terminals.
 */
export function placed(reading: SymbolReading, elements: EditorElement[], kit: Kit, params: InkParams = INK_PARAMS): Placed {
  const kind = reading.kind as EditorKind;
  // A source whose kind is not drawn yet goes where sources do.
  if (kind === 'source' ? !kit.palette.some((k) => k === 'voltageSource' || k === 'currentSource') : !kit.palette.includes(kind)) return { flash: 'ink.notInMode', kind };
  if (kit.canAdd && !kit.canAdd(elements, kind)) return { flash: 'ink.twoTerminals' };
  let part: EditorElement | null;
  if (kind === 'ground' || kind === 'terminal') {
    part = { ...kit.newPart(elements, kind, wireEnd(reading.centre, elements, kit)), rotation: reading.rotation };
    const room = body(part);
    if (elements.some((e) => e.kind !== 'wire' && e.kind !== 'ink' && overlap(room, body(e)))) part = null;
  } else part = placeOf(reading, elements, kit, params);
  if (!part) return { flash: 'ink.noRoom' };
  const pins = kit.pins(part);
  const inserted = pins.length >= 2 ? insertedIntoWire(elements, [pins[0], pins[1]], freshId(elements, 'wire')) : null;
  return { elements: [...(inserted ?? elements), part], part, pins };
}

/** The straight pieces of stroke `stroke` not in `used`, as runs of pieces that meet end to end. */
function leftOver(pieces: readonly Piece[], stroke: number, used: ReadonlySet<number>): XY[][] {
  const runs: XY[][] = [];
  let run: XY[] | null = null;
  pieces.forEach((p, k) => {
    if (p.strokes.length !== 1 || p.strokes[0] !== stroke) return;
    if (used.has(k) || p.type !== 'segment') {
      run = null;
      return;
    }
    const last: XY | undefined = run?.[run.length - 1];
    if (run && last && Math.hypot(last.x - p.a.x, last.y - p.a.y) < 1e-6) run.push(p.b);
    else runs.push((run = [p.a, p.b]));
  });
  return runs;
}

/** What one cluster became: the drawing afterwards, the strokes read (the ghosts), a message and the kind it names, whether it placed a part, a part it named. */
interface ClusterReading {
  elements: EditorElement[];
  read: Stroke[];
  flash?: TextKey;
  flashKind?: EditorKind;
  parts?: boolean;
  renamed?: { from: string; to: string };
}

/**
 * One cluster read into `elements`. Parts first: each placed with its leads beyond its pins drawn
 * as wires; then the rest of their strokes and the other strokes that read as wires, each only
 * where it meets a pin or a wire (a wire starts at a part or a wire, a letter meets nothing); dots
 * on crossings join; what is left is a note. A part that cannot be placed keeps the whole cluster
 * as a note.
 */
export function readCluster(cluster: Stroke[], elements: EditorElement[], kit: Kit, zoom = 1, params: InkParams = INK_PARAMS): ClusterReading {
  const note = (flash?: TextKey, flashKind?: EditorKind): ClusterReading => ({ elements: [...elements, noteOf(cluster, elements)], read: [], ...(flash && { flash }), ...(flashKind && { flashKind }) });
  const { pieces, chosen } = readSymbols(cluster, zoom, params);
  let next = elements;
  const used = new Set<number>();
  /** Wires to draw: their vertices, and whether they must meet something to be drawn. */
  const wires: { vertices: XY[]; stroke: number | null; done?: boolean }[] = [];
  for (const reading of chosen) {
    const part = placed(reading, next, kit, params);
    if ('flash' in part) return note(part.flash, part.kind);
    next = part.elements;
    for (const k of [...reading.pieces, ...reading.leadPieces]) if (k !== null) used.add(k);
    // Leads drawn out beyond the pins, and a wiper drawn on, are wires from the pins.
    const centre = { x: part.part.x, y: part.part.y };
    const ends: [XY | null | undefined, Point | undefined][] = [
      [reading.leads[0], part.pins[0]],
      [reading.leads[1], part.pins[1]],
      [reading.wiperEnd, part.pins[2]],
    ];
    for (const [far, pin] of ends) {
      if (far && pin && Math.hypot(far.x - centre.x, far.y - centre.y) > Math.hypot(pin.x - centre.x, pin.y - centre.y) + GRID / 2) wires.push({ vertices: [pin, far], stroke: null });
    }
  }
  for (const wire of wires) {
    const drawn = drawnWire(wire.vertices, next, kit, params);
    if (drawn) next = [...next, drawn];
    wire.done = true;
  }
  // The rest: what the parts' strokes leave, and the strokes no part took.
  const taken = cluster.map((_, i) => pieces.some((p, k) => used.has(k) && p.strokes.includes(i)));
  const rest: number[] = [];
  const dots: { at: XY; stroke: number }[] = [];
  cluster.forEach((stroke, i) => {
    if (taken[i]) {
      for (const run of leftOver(pieces, i, used)) wires.push({ vertices: run, stroke: null });
      return;
    }
    const top = primitives(stroke, zoom, params)[0];
    if (top?.kind === 'dot') return dots.push({ at: top.at, stroke: i });
    const vertices = wireVertices(stroke, zoom, params);
    if (vertices) wires.push({ vertices, stroke: i });
    else rest.push(i);
  });
  // A wire is drawn once it meets a pin or a wire; one may meet another drawn before it.
  for (let progress = true; progress; ) {
    progress = false;
    for (const wire of wires) {
      if (wire.done) continue;
      const [a, b] = [wire.vertices[0], wire.vertices[wire.vertices.length - 1]];
      // An open pin a little farther off counts where the stroke runs at it: a lead drawn on to
      // it, short of where the part was placed (a letter's stroke beside a pin does not).
      const v = wire.vertices;
      const meets = (end: XY, inner: XY) => {
        if (endOn(end, next, kit)) return true;
        const pin = wire.stroke !== null && pathLength(v) >= GRID ? openPinNear(snapped(end), next, kit, params.tidyReach) : null;
        if (!pin || segmentDistanceToLine(inner, end, pin) > GRID / 2 || distance(inner, pin) <= distance(end, pin)) return false;
        // From outside the part: a piece of its own body drawn on is no lead.
        const owner = next.find((e) => e.kind !== 'wire' && e.kind !== 'ink' && kit.pins(e).some((q) => pointKey(q) === pointKey(pin)));
        const r = owner && body(owner);
        return !r || !(inner.x > r.x && inner.x < r.x + r.w && inner.y > r.y && inner.y < r.y + r.h);
      };
      if (!meets(a, v[1]) && !meets(b, v[v.length - 2])) continue;
      const drawn = drawnWire(wire.vertices, next, kit, params);
      if (drawn) next = [...next, drawn];
      wire.done = progress = true;
    }
  }
  for (const wire of wires) if (!wire.done && wire.stroke !== null) rest.push(wire.stroke);
  for (const dot of dots) {
    const joined = joinedAtCrossing(dot.at, next, kit);
    if (joined) next = joined;
    else rest.push(dot.stroke);
  }
  rest.sort((x, y) => x - y);
  if (rest.length) next = [...next, noteOf(rest.map((i) => cluster[i]), next)];
  return { elements: tidiedMerged(elements, next, kit, params), read: cluster.filter((_, i) => !rest.includes(i)), parts: chosen.length > 0 };
}

/** Strokes read as the label `reading`, applied to the part it means; a note, with the message why, where it goes nowhere. */
function writtenCluster(strokes: Stroke[], reading: LabelReading, elements: EditorElement[], options: LabelOptions): ClusterReading {
  const applied = appliedLabel(reading.parsed, boxOf(strokes.flat()), elements, options);
  if ('flash' in applied) return { elements: [...elements, noteOf(strokes, elements)], read: [], flash: applied.flash };
  return { elements: applied.elements, read: strokes, ...(applied.renamed && { renamed: applied.renamed }) };
}

/**
 * A cluster read as a label (`readLabel`, with what the parts near it take as context) and applied
 * to the part it means (`appliedLabel`). Null where it reads as no label (`isLabel`); a note, with
 * the message why, where it reads as one but goes nowhere.
 */
export function labelCluster(cluster: Stroke[], elements: EditorElement[], options: LabelOptions, zoom = 1, params: InkParams = INK_PARAMS): ClusterReading | null {
  const context = labelContextOf(boxOf(cluster.flat()), elements, options);
  const reading = readLabel(cluster, builtInGlyphs(), context, params)[0];
  return isLabel(reading, cluster, { context, zoom }, params) ? writtenCluster(cluster, reading, elements, options) : null;
}

/**
 * A cluster as the arbiter (`arbitrate`) reads it: drawn (`readCluster`), written (a label at the
 * part it means), or a part drawn and its label written after it, the label then going to that part
 * where it means it.
 */
export function arbitratedCluster(cluster: Stroke[], elements: EditorElement[], kit: Kit, options: LabelOptions, zoom = 1, params: InkParams = INK_PARAMS): ClusterReading {
  const context = labelContextOf(boxOf(cluster.flat()), elements, options);
  const { label, split } = arbitrate(cluster, builtInGlyphs(), { context, zoom }, params);
  if (!label) return readCluster(cluster, elements, kit, zoom, params);
  if (!split) return writtenCluster(cluster, label, elements, options);
  const drawn = readCluster(cluster.slice(0, split), elements, kit, zoom, params);
  // The part did not go in: the label has nothing of its own to go to, and the cluster is read as drawn.
  if (!drawn.parts) return readCluster(cluster, elements, kit, zoom, params);
  const strokes = cluster.slice(split);
  const written = writtenCluster(strokes, readLabel(strokes, builtInGlyphs(), labelContextOf(boxOf(strokes.flat()), drawn.elements, options), params)[0] ?? label, drawn.elements, options);
  return { ...written, read: [...drawn.read, ...written.read], parts: true, ...(!written.flash && drawn.flash && { flash: drawn.flash, flashKind: drawn.flashKind }) };
}

/** The parts marks drawn into them change (C4d): their shape, and what they may become. */
const MARKED: Partial<Record<EditorKind, { shape: 'box' | 'circle'; into: EditorKind[] }>> = {
  resistor: { shape: 'box', into: ['inductor', 'potentiometer', 'impedance', 'powerLoad'] },
  // An AC source is read with its ~, so an arrow beside it reads as an AC current source.
  acVoltageSource: { shape: 'circle', into: ['acCurrentSource'] },
  currentSource: { shape: 'circle', into: ['acCurrentSource'] },
  source: { shape: 'circle', into: ['voltageSource', 'acVoltageSource', 'currentSource', 'acCurrentSource'] },
};
/** A source that has a mark already, and the kind a second mark reads as alone: what the two make. */
const SECOND_MARK: Partial<Record<EditorKind, Partial<Record<EditorKind, EditorKind>>>> = {
  currentSource: { acVoltageSource: 'acCurrentSource' },
};
/** Where the marks of a part may be drawn: a box's out across to a wiper drawn on beyond its pin, a circle's out to an arrow beside it (radii). */
const MARK_REACH = { box: 2 * HALF, circle: 2.8 };

/**
 * A cluster drawn into a part already placed, read as its marks (`marked`): the drawing with the
 * part changed into what they make of it, at the same place, so its wires stay joined; a wiper
 * drawn out beyond its pin a wire from it. Null where the cluster lies in no part a mark changes, or
 * makes nothing of it.
 */
export function markedPart(cluster: Stroke[], elements: EditorElement[], kit: Kit, zoom = 1, params: InkParams = INK_PARAMS): ClusterReading | null {
  const points = cluster.flat();
  const candidates = elements.flatMap((part) => {
    const shape = MARKED[part.kind]?.shape;
    if (!shape || !Number.isInteger(part.rotation)) return [];
    const angle = (part.rotation * Math.PI) / 2;
    const u = { x: Math.round(Math.cos(angle)), y: Math.round(Math.sin(angle)) };
    const { w, h } = body(part);
    const [half, width] = part.rotation % 2 ? [h / 2, w] : [w / 2, h];
    const at = (p: XY) => ({ x: (p.x - part.x) * u.x + (p.y - part.y) * u.y, y: -(p.x - part.x) * u.y + (p.y - part.y) * u.x });
    const inZone = (p: XY) => {
      const q = at(p);
      return shape === 'box' ? Math.abs(q.x) <= half + GRID / 2 && Math.abs(q.y) <= MARK_REACH.box : Math.hypot(q.x, q.y) <= MARK_REACH.circle * half;
    };
    if (!points.every(inZone)) return [];
    return [{ part, shape, u, half, width }];
  });
  if (!candidates.length) return null;
  const { part, shape, u, half, width } = candidates.reduce((x, y) => (Math.hypot(y.part.x - points[0].x, y.part.y - points[0].y) < Math.hypot(x.part.x - points[0].x, x.part.y - points[0].y) ? y : x));
  const reading = marked({ shape, centre: { x: part.x, y: part.y }, u, half, width, reach: HALF, sine: part.kind === 'acVoltageSource' }, cluster, zoom * params.markZoom, params);
  if (!reading || reading.score < params.symbolMinScore) return null;
  const read = reading.kind as EditorKind;
  const kind = SECOND_MARK[part.kind]?.[read] ?? read;
  if (!MARKED[part.kind]?.into.includes(kind)) return null;
  // Marks that make a part the mode does not have (a fill in Kirchhoff) are kept as a note, saying so.
  if (!kit.palette.includes(kind)) return { elements: [...elements, noteOf(cluster, elements)], read: [], flash: 'ink.notInMode', flashKind: kind };
  // The pins stay where they are: a source's arrow or signs along its axis, either way.
  const rotation = kind === 'potentiometer' || read === kind ? reading.rotation : part.rotation;
  if (rotation % 2 !== part.rotation % 2) return null;
  const rest = elements.filter((e) => e !== part);
  const changed: EditorElement = { id: freshId(rest, kind), kind, x: part.x, y: part.y, rotation };
  let next = [...rest, changed];
  const wiper = kit.pins(changed)[2];
  if (wiper && reading.wiperEnd && Math.hypot(reading.wiperEnd.x - part.x, reading.wiperEnd.y - part.y) > HALF + GRID / 2) {
    const drawn = drawnWire([wiper, reading.wiperEnd], next, kit, params);
    if (drawn) next = [...next, drawn];
  }
  return { elements: tidiedMerged(elements, next, kit, params), read: cluster, parts: true };
}

/** `next`, read from `elements`, with its new wires tidied (`tidied`) and merged as on pointer-up. */
function tidiedMerged(elements: EditorElement[], next: EditorElement[], kit: Kit, params: InkParams): EditorElement[] {
  const tidy = tidied(elements, next, kit, params);
  return kit.mergeable ? mergedWires(tidy, kit.pins, kit.joining, kit.mergeable).elements : tidy;
}

/**
 * The ink of a circuit mode, whose parts and wires `kit` knows, read with `params`; labels set
 * targets and the unknown where `options.targets` (Electronics).
 */
export function circuitInk(kit: Kit, params: InkParams = INK_PARAMS, options: LabelOptions = { targets: true }): InkAdapter<EditorElement, EditorKind> {
  return {
    read(batch, elements, { zoom }) {
      let next = elements;
      const ghosts: InkGhost[] = [];
      let flash: TextKey | undefined;
      let flashKind: EditorKind | undefined;
      let settled = false;
      const renamed: { from: string; to: string }[] = [];
      for (const cluster of clusters(batch.filter((stroke) => stroke.length), zoom, params)) {
        const reading = markedPart(cluster, next, kit, zoom, params) ?? arbitratedCluster(cluster, next, kit, options, zoom, params);
        if (reading.renamed) renamed.push(reading.renamed);
        // What the cluster made or changed: the elements that were not there as they are now.
        const was = new Set(next);
        const ids = reading.elements.filter((e) => !was.has(e)).map((e) => e.id);
        if (reading.read.length) ghosts.push({ strokes: reading.read, ids });
        next = reading.elements;
        if (reading.flash) [flash, flashKind] = [reading.flash, reading.flashKind];
        settled ||= !!reading.parts;
      }
      return { elements: next, ghosts, ...(flash && { flash }), ...(flashKind && { flashKind }), ...(settled && { settled }), ...(renamed.length && { renamed }) };
    },
    // The eraser end goes through the editor's `tapTarget` (E3).
    erase: () => [],
  };
}
