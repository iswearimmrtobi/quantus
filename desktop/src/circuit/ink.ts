import type { TextKey } from '../i18n';
import { clusters } from '../ink/batch';
import { primitives } from '../ink/primitives';
import type { Stroke, XY } from '../ink/strokes';
import { readSymbols, type Piece, type SymbolReading } from '../ink/symbols';
import { GRID, pointKey, snap, type Point, type Rect } from '../schematic/geometry';
import { drawnWire, endOn, inkWires, joinedAtCrossing, wireEnd, wireVertices } from '../schematic/inkWires';
import type { InkAdapter, PartKit } from '../schematic/kit';
import { insertedIntoWire, mergedWires } from '../schematic/wiring';
import { tidied } from './inkTidy';
import { body, freshId, type EditorElement, type EditorKind } from './model';

/**
 * The electronics and Kirchhoff editors' ink (`circuitKit`'s `ink`). Each cluster of a batch is read
 * as parts with their leads and the wires drawn on from them (C3, C4), else as wires alone (C2),
 * else kept as an ink note. Values come in stage D.
 */

type Kit = PartKit<EditorElement, EditorKind>;

const tenth = (value: number) => Math.round(value * 10) / 10;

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

/** A part placed into the drawing: the drawing afterwards and its pins; or the message why not. */
type Placed = { elements: EditorElement[]; part: EditorElement; pins: Point[] } | { flash: TextKey | null };

/**
 * The part `reading` reads, placed into `elements`: turned as drawn, its middle on the grid (a
 * ground's or a terminal's point onto a pin or wire near it), then moved by up to a grid step so a
 * pin lands on a pin or wire near it; set into a straight wire under both its pins. Not placed where
 * the mode has no such part, where its body would overlap another part's, or past two terminals.
 */
export function placed(reading: SymbolReading, elements: EditorElement[], kit: Kit): Placed {
  const kind = reading.kind as EditorKind;
  // C6 names the kind the mode lacks.
  if (!kit.palette.includes(kind)) return { flash: null };
  if (kit.canAdd && !kit.canAdd(elements, kind)) return { flash: 'ink.twoTerminals' };
  const point = kind === 'ground' || kind === 'terminal';
  const at = point ? wireEnd(reading.centre, elements, kit) : { x: snap(reading.centre.x), y: snap(reading.centre.y) };
  let part: EditorElement = { ...kit.newPart(elements, kind, at), rotation: reading.rotation };
  if (!point) {
    // The nearest pin or wire within a grid step that a pin of the part can land on.
    let best: Point | null = null;
    for (const pin of kit.pins(part)) {
      const onto = endOn(pin, elements, kit);
      if (!onto || pointKey(onto) === pointKey(pin)) continue;
      const d = { x: onto.x - pin.x, y: onto.y - pin.y };
      if (Math.abs(d.x) <= GRID && Math.abs(d.y) <= GRID && (!best || Math.hypot(d.x, d.y) < Math.hypot(best.x, best.y))) best = d;
    }
    if (best) part = { ...part, x: part.x + best.x, y: part.y + best.y };
  }
  const room = body(part);
  if (elements.some((e) => e.kind !== 'wire' && e.kind !== 'ink' && overlap(room, body(e)))) return { flash: 'ink.noRoom' };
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

/** What one cluster became: the drawing afterwards, the strokes read (the ghosts), a message. */
interface ClusterReading {
  elements: EditorElement[];
  read: Stroke[];
  flash?: TextKey;
}

/**
 * One cluster read into `elements`. Parts first: each placed with its leads beyond its pins drawn
 * as wires; then the rest of their strokes and the other strokes that read as wires, each only
 * where it meets a pin or a wire (a letter does not); dots on crossings join; what is left is a
 * note. A cluster with no part is wires alone or a note, as before. A part that cannot be placed
 * keeps the whole cluster as a note.
 */
export function readCluster(cluster: Stroke[], elements: EditorElement[], kit: Kit, zoom = 1): ClusterReading {
  const note = (flash?: TextKey | null): ClusterReading => ({ elements: [...elements, noteOf(cluster, elements)], read: [], ...(flash && { flash }) });
  const { pieces, chosen } = readSymbols(cluster, zoom);
  // Wires alone may touch nothing, as the mouse draws them; wires with a letter beside them (a
  // label drawn on before the pause) are read below, each only where it meets a pin or a wire.
  if (!chosen.length) {
    const wired = inkWires(cluster, elements, kit, zoom);
    if (wired) return { elements: wired, read: cluster };
  }
  let next = elements;
  const used = new Set<number>();
  /** Wires to draw: their vertices, and whether they must meet something to be drawn. */
  const wires: { vertices: XY[]; stroke: number | null; done?: boolean }[] = [];
  for (const reading of chosen) {
    const part = placed(reading, next, kit);
    if ('flash' in part) return note(part.flash);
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
    const drawn = drawnWire(wire.vertices, next, kit);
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
    const top = primitives(stroke, zoom)[0];
    if (top?.kind === 'dot') return dots.push({ at: top.at, stroke: i });
    const vertices = wireVertices(stroke, zoom);
    if (vertices) wires.push({ vertices, stroke: i });
    else rest.push(i);
  });
  // A wire is drawn once it meets a pin or a wire; one may meet another drawn before it.
  for (let progress = true; progress; ) {
    progress = false;
    for (const wire of wires) {
      if (wire.done) continue;
      const [a, b] = [wire.vertices[0], wire.vertices[wire.vertices.length - 1]];
      if (!endOn(a, next, kit) && !endOn(b, next, kit)) continue;
      const drawn = drawnWire(wire.vertices, next, kit);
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
  next = tidied(elements, next, kit);
  const tidy = kit.mergeable ? mergedWires(next, kit.pins, kit.joining, kit.mergeable).elements : next;
  return { elements: tidy, read: cluster.filter((_, i) => !rest.includes(i)) };
}

/** The ink of a circuit mode, whose parts and wires `kit` knows. */
export function circuitInk(kit: Kit): InkAdapter<EditorElement> {
  return {
    read(batch, elements, { zoom }) {
      let next = elements;
      const ghosts: Stroke[] = [];
      let flash: TextKey | undefined;
      for (const cluster of clusters(batch.filter((stroke) => stroke.length), zoom)) {
        const reading = readCluster(cluster, next, kit, zoom);
        next = reading.elements;
        ghosts.push(...reading.read);
        flash = reading.flash ?? flash;
      }
      return { elements: next, ghosts, ...(flash && { flash }) };
    },
    // The eraser end goes through the editor's `tapTarget` (E3).
    erase: () => [],
  };
}
