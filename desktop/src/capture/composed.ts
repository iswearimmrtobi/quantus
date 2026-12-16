/**
 * Composed circuits (plans/hand-drawn-circuits.md C4c): the circuits of `test/circuits/` drawn from a
 * writer's recorded symbols, with hand-drawn wires between them, so the recogniser can be scored on
 * many circuits whose nets are known, not only on the few drawn whole.
 *
 * The circuit is scaled up to the writer's own size (their symbols, leads and all, span the pins
 * of a part), each part drawn by one of their samples of its kind, laid onto the part's axis, and
 * each wire drawn from where the sample's lead ends, its ends wandering, short or run on, as hands
 * draw them.
 */

import { fromFile, isIdealWire, terminals, type EditorElement } from '../circuit/model';
import type { InkParams } from '../ink/params';
import { onPath, pointKey, wirePoints, type Point } from '../schematic/geometry';
import { piecesOf, pointsOf, readSymbols } from '../ink/symbols';
import type { Stroke, XY } from '../ink/strokes';
import { polyline, random } from '../ink/synthetic';
import { strokesOf, type CorpusFile } from './corpus';
import type { InkAdapter } from '../schematic/kit';
import { LIVE_START, liveInk, liveRead, modeOf, netDiff, scored, type LiveState, type Score } from './live';

/** A recorded symbol: its kind, drawn along x (0) or y (90), and its strokes. */
export interface SymbolSample {
  kind: string;
  rotation: 0 | 90;
  strokes: Stroke[];
}

/** The symbols of a writer's `symbols` session, straight ones only (45° parts are drawn by no circuit). */
export function symbolSamples(file: CorpusFile): SymbolSample[] {
  return file.samples
    .filter((s) => !s.skipped && s.prompt.kind && (s.prompt.rotation === 0 || s.prompt.rotation === 90))
    .map((s) => ({ kind: s.prompt.kind!, rotation: s.prompt.rotation as 0 | 90, strokes: strokesOf(s) }));
}

const add = (a: XY, b: XY): XY => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: XY, b: XY): XY => ({ x: a.x - b.x, y: a.y - b.y });
const times = (a: XY, k: number): XY => ({ x: a.x * k, y: a.y * k });
const dot = (a: XY, b: XY) => a.x * b.x + a.y * b.y;
const perp = (u: XY): XY => ({ x: -u.y, y: u.x });
const unit = (v: XY): XY => times(v, 1 / (Math.hypot(v.x, v.y) || 1));

/** A sample's frame: the middle between its lead ends, its axis, its length lead end to lead end. */
interface Frame {
  mid: XY;
  axis: XY;
  length: number;
  /** The lead ends, on pin a's side and on pin b's. */
  ends: [XY, XY];
}

/** Where a two-pin sample's leads end: the points at either end along its axis, across at their mean. */
function frameOf(sample: SymbolSample): Frame {
  const axis = sample.rotation === 0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
  const points = sample.strokes.flat();
  const along = points.map((p) => dot(p, axis));
  const [lo, hi] = [Math.min(...along), Math.max(...along)];
  const tip = 0.05 * (hi - lo);
  const across = perp(axis);
  const sideAt = (near: (a: number) => boolean) => {
    const at = points.filter((_, i) => near(along[i]));
    return at.reduce((sum, p) => sum + dot(p, across), 0) / at.length;
  };
  const end = (a: number, side: number) => add(times(axis, a), times(across, side));
  const ends: [XY, XY] = [end(lo, sideAt((a) => a <= lo + tip)), end(hi, sideAt((a) => a >= hi - tip))];
  return { mid: times(add(ends[0], ends[1]), 0.5), axis, length: hi - lo, ends };
}

/** The pick of `list` a seeded draw makes. */
const pick = <T>(list: readonly T[], rnd: () => number): T => list[Math.floor(rnd() * list.length)];

/** The writer's scale: the median length of their two-pin symbols over a part's pin span (80 px). */
export function writerScale(samples: readonly SymbolSample[]): number {
  const lengths = samples
    .filter((s) => s.kind !== 'ground' && s.kind !== 'terminal')
    .map((s) => frameOf(s).length)
    .sort((a, b) => a - b);
  return lengths.length ? lengths[Math.floor(lengths.length / 2)] / 80 : 1;
}

/** A part of a composed circuit: its strokes (indices), the marks among them, and its pins (keys in the file). */
interface DrawnPart {
  strokes: number[];
  /** The strokes drawn into the body after it (a fill, a letter, a wiper, +/−, ~): none where they are not apart. */
  marks: number[];
  pins: string[];
  /** Its marks as drawn into the part the editor shows (80 px pin to pin): along its axis `u` and across, from its middle. */
  local?: Stroke[];
  u?: XY;
  /** Where its middle was drawn. */
  centre?: XY;
}

/** A wire of a composed circuit: its stroke (index) and its path in the file. */
interface DrawnWire {
  stroke: number;
  path: Point[];
}

/** A composed circuit: the strokes as drawn in one go, and what each part and wire drew. */
interface Drawing {
  strokes: Stroke[];
  parts: DrawnPart[];
  wires: DrawnWire[];
}

/** The kinds whose marks may be drawn into the body afterwards. */
const MARKED_BOX = new Set(['inductor', 'potentiometer', 'impedance', 'powerLoad']);
const MARKED_CIRCLE = new Set(['voltageSource', 'currentSource', 'acVoltageSource', 'acCurrentSource']);

/**
 * The marks of `sample`: the strokes off its lead ends (within 0.4 of its length from the middle,
 * along its axis) drawn after its body, as many as leave the body (a box read as a resistor, or a
 * circle); none where that leaves no body or no mark. A lead drawn after the marks stays the body's.
 */
export function marksOf(sample: SymbolSample): number[] {
  const box = MARKED_BOX.has(sample.kind);
  if (!box && !MARKED_CIRCLE.has(sample.kind)) return [];
  const frame = frameOf(sample);
  const inner = (stroke: Stroke) => stroke.every((p) => Math.abs(dot(sub(p, frame.mid), frame.axis)) < 0.4 * frame.length);
  const n = sample.strokes.length;
  for (let from = 1; from < n; from++) {
    const marks = sample.strokes.map((_, i) => i).filter((i) => i >= from && inner(sample.strokes[i]));
    if (!marks.length) continue;
    const body = sample.strokes.filter((_, i) => !marks.includes(i));
    const ok = box ? readSymbols(body).chosen.some((r) => r.kind === 'resistor') : piecesOf(body).some((p) => p.type === 'ellipse');
    if (ok) return marks;
  }
  return [];
}

/** The editor's body of a box (half its length, half its width) and a circle's radius. */
const EDITOR_BOX = { half: 20, across: 7 };
const EDITOR_RADIUS = 14;

/**
 * The marks of `sample` (`marksOf`) as drawn into the part the editor shows: in the frame of its
 * body (x along its axis, y across, from the body's middle), the writer's box stretched onto the
 * editor's, a circle scaled to its; null where its marks are not apart or its body is not found.
 */
export function marksInto(sample: SymbolSample): Stroke[] | null {
  const marks = marksOf(sample);
  if (!marks.length) return null;
  const frame = frameOf(sample);
  const body = sample.strokes.filter((_, i) => !marks.includes(i));
  const across = perp(frame.axis);
  let centre: XY;
  let scale: XY;
  if (MARKED_BOX.has(sample.kind)) {
    const box = readSymbols(body).chosen.find((r) => r.kind === 'resistor');
    if (!box) return null;
    const pieces = piecesOf(body);
    const points = box.pieces.flatMap((k) => pointsOf(pieces[k]));
    centre = box.centre;
    const half = Math.max(...points.map((p) => Math.abs(dot(sub(p, centre), frame.axis))));
    // Across from the strokes themselves: a zigzag's piece is its two ends.
    const own = [...new Set(box.pieces.flatMap((k) => pieces[k].strokes))].flatMap((i) => body[i]).filter((p) => Math.abs(dot(sub(p, centre), frame.axis)) <= half);
    const side = Math.max(...own.map((p) => Math.abs(dot(sub(p, centre), across))));
    scale = { x: EDITOR_BOX.half / half, y: EDITOR_BOX.across / side };
  } else {
    const ring = piecesOf(body).find((p) => p.type === 'ellipse');
    if (!ring || ring.type !== 'ellipse') return null;
    centre = ring.ellipse.center;
    const r = EDITOR_RADIUS / ((ring.ellipse.rx + ring.ellipse.ry) / 2);
    scale = { x: r, y: r };
  }
  const first = sample.strokes[marks[0]][0].t;
  return marks.map((i) =>
    sample.strokes[i].map((p) => {
      const d = sub(p, centre);
      return { ...p, x: dot(d, frame.axis) * scale.x, y: dot(d, across) * scale.y, t: p.t - first };
    }),
  );
}

/** `sample`'s body at the editor's size (80 px from lead end to lead end), along x, its middle at `centre`; null where its marks are not apart. */
export function bodyAlone(sample: SymbolSample, centre: XY): Stroke[] | null {
  const marks = marksOf(sample);
  if (!marks.length) return null;
  const frame = frameOf(sample);
  const k = 80 / frame.length;
  return sample.strokes
    .filter((_, i) => !marks.includes(i))
    .map((s) => s.map((p) => {
      const d = sub(p, frame.mid);
      return { ...p, x: centre.x + dot(d, frame.axis) * k, y: centre.y + dot(d, perp(frame.axis)) * k };
    }));
}

/**
 * The strokes of circuit `target` drawn from `samples` (one writer's), seeded by `seed`: parts first,
 * in the file's order, then the wires; each stroke a moment after the last. Null where a kind of the
 * circuit has no sample.
 */
export function composed(target: readonly EditorElement[], samples: readonly SymbolSample[], seed: number): Stroke[] | null {
  return drawing(target, samples, seed)?.strokes ?? null;
}

/** `composed`, with what each part and wire drew. */
function drawing(target: readonly EditorElement[], samples: readonly SymbolSample[], seed: number): Drawing | null {
  const rnd = random(seed);
  const parts: DrawnPart[] = [];
  const wires: DrawnWire[] = [];
  /** The part each pin (by its key) was drawn by. */
  const owner = new Map<string, DrawnPart>();
  const k = writerScale(samples);
  const scaled = (p: XY): XY => times(p, k);
  /** Where each pin of the file (by its key) was drawn: the sample's lead end. */
  const drawnPin = new Map<string, XY>();
  const strokes: Stroke[] = [];
  let t0 = 0;
  const draw = (stroke: Stroke) => {
    strokes.push(stroke.map((p) => ({ ...p, t: p.t - stroke[0].t + t0 })));
    t0 += stroke[stroke.length - 1].t - stroke[0].t + 200 + 300 * rnd();
  };
  const placedSample = (sample: SymbolSample, map: (p: XY) => XY, pins: Partial<Record<string, Point>>) => {
    const first = sample.strokes[0]?.[0]?.t ?? 0;
    const start = t0;
    const part: DrawnPart = { strokes: sample.strokes.map((_, i) => strokes.length + i), marks: marksOf(sample).map((i) => strokes.length + i), pins: Object.values(pins).map((p) => pointKey(p!)) };
    parts.push(part);
    for (const key of part.pins) owner.set(key, part);
    for (const stroke of sample.strokes) {
      strokes.push(stroke.map((p) => ({ ...map(p), t: p.t - first + start, p: p.p })));
      t0 = Math.max(t0, start + (stroke[stroke.length - 1].t - first));
    }
    t0 += 300 + 300 * rnd();
  };

  for (const part of target) {
    if (part.kind === 'wire' || part.kind === 'ink') continue;
    const pins = terminals(part);
    if (part.kind === 'ground' || part.kind === 'terminal') {
      const options = samples.filter((s) => s.kind === part.kind && s.rotation === 0);
      if (!options.length) return null;
      const sample = pick(options, rnd);
      const points = sample.strokes.flat();
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      // A ground's pin is the top of its lead; a terminal's its ring's middle.
      const top = Math.min(...ys);
      const anchor =
        part.kind === 'ground'
          ? { x: points.filter((p) => p.y <= top + 0.1 * (Math.max(...ys) - top)).reduce((s, p) => s + p.x, 0) / points.filter((p) => p.y <= top + 0.1 * (Math.max(...ys) - top)).length, y: top }
          : { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (top + Math.max(...ys)) / 2 };
      const pin = scaled(Object.values(pins)[0]!);
      const angle = (part.rotation * Math.PI) / 2;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      placedSample(sample, (p) => {
        const d = sub(p, anchor);
        return add(pin, { x: d.x * cos - d.y * sin, y: d.x * sin + d.y * cos });
      }, pins);
      drawnPin.set(pointKey(Object.values(pins)[0]!), pin);
      continue;
    }
    const options = samples.filter((s) => s.kind === part.kind);
    if (!options.length || !pins.a || !pins.b) return null;
    const [a, b] = [scaled(pins.a), scaled(pins.b)];
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    // A sample drawn along the part's axis, whichever way it was recorded.
    const straight = options.filter((s) => (s.rotation === 0) === (Math.abs(b.y - a.y) < Math.abs(b.x - a.x)));
    const sample = pick(straight.length ? straight : options, rnd);
    const frame = frameOf(sample);
    const u = unit(sub(b, a));
    const centre = times(add(a, b), 0.5);
    const f = (span / frame.length) * (0.9 + 0.2 * rnd());
    const across0 = perp(frame.axis);
    // A wiper on the side the file has it: the sample mirrored across its axis where it is drawn on the other.
    let flip = 1;
    if (pins.wiper) {
      const far = sample.strokes.flat().reduce((best, p) => (Math.abs(dot(sub(p, frame.mid), across0)) > Math.abs(best) ? dot(sub(p, frame.mid), across0) : best), 0);
      const want = dot(sub(scaled(pins.wiper), centre), perp(u));
      if (Math.sign(far) !== Math.sign(want)) flip = -1;
    }
    const map = (p: XY) => {
      const d = sub(p, frame.mid);
      return add(centre, times(add(times(u, dot(d, frame.axis)), times(perp(u), flip * dot(d, across0))), f));
    };
    placedSample(sample, map, pins);
    const drawnPart = parts[parts.length - 1];
    const local = drawnPart.marks.length ? marksInto(sample) : null;
    if (local) {
      // Mirrored where the sample is (a wiper on the file's side).
      drawnPart.local = local.map((stroke) => stroke.map((p) => ({ ...p, y: flip * p.y })));
      drawnPart.u = u;
      drawnPart.centre = centre;
    }
    drawnPin.set(pointKey(pins.a), map(frame.ends[0]));
    drawnPin.set(pointKey(pins.b), map(frame.ends[1]));
    if (pins.wiper) {
      // The wiper's far end: the sample's point farthest across its axis.
      const tail = sample.strokes.flat().reduce((best, p) => (Math.abs(dot(sub(p, frame.mid), across0)) > Math.abs(dot(sub(best, frame.mid), across0)) ? p : best));
      drawnPin.set(pointKey(pins.wiper), map(tail));
    }
  }

  // A pin no wire ends at (it sits on a wire's middle, or on another part's pin): its lead drawn on
  // to it, as a hand would.
  const wireEnds = new Set(target.filter((e) => e.kind === 'wire').flatMap((e) => {
    const path = wirePoints(e);
    return [pointKey(path[0]), pointKey(path[path.length - 1])];
  }));
  for (const [key, drawn] of drawnPin) {
    if (wireEnds.has(key)) continue;
    const [x, y] = key.split(',').map(Number);
    const to = scaled({ x, y });
    if (Math.hypot(to.x - drawn.x, to.y - drawn.y) <= 4) continue;
    owner.get(key)?.strokes.push(strokes.length);
    draw(polyline([drawn, to], { seed: Math.floor(rnd() * 1e6) }));
  }

  for (const wire of target) {
    if (wire.kind !== 'wire') continue;
    const path = wirePoints(wire);
    const points: XY[] = path.map((p) => add(scaled(p), { x: (rnd() - 0.5) * 6, y: (rnd() - 0.5) * 6 }));
    for (const [end, next] of [
      [0, 1],
      [path.length - 1, path.length - 2],
    ] as const) {
      const at = drawnPin.get(pointKey(path[end] as Point));
      const from = at ?? points[end];
      // Short of it or run on past it, now and then, along the last piece.
      const way = unit(sub(from, points[next]));
      const off = rnd() < 0.3 ? (rnd() - 0.5) * 24 : (rnd() - 0.5) * 6;
      const moved = add(from, times(way, off));
      // The run beside the end follows it across, so the wire stays square.
      if (path.length > 2) {
        const runAcross = Math.abs(path[end].y - path[next].y) < Math.abs(path[end].x - path[next].x);
        points[next] = runAcross ? { x: points[next].x, y: moved.y } : { x: moved.x, y: points[next].y };
      }
      points[end] = moved;
    }
    wires.push({ stroke: strokes.length, path });
    draw(polyline(points, { seed: Math.floor(rnd() * 1e6) }));
  }
  return { strokes, parts, wires };
}

/** `stroke` drawn the other way, in the same time. */
const reversed = (stroke: Stroke): Stroke => {
  const [from, to] = [stroke[0].t, stroke[stroke.length - 1].t];
  return [...stroke].reverse().map((p) => ({ ...p, t: from + to - p.t }));
};

/**
 * Marks drawn into a part already read: in the part's own frame (`DrawnPart.local`), placed into
 * the part read nearest to `near` when the batch is read, as a hand draws into what it sees.
 */
export interface MarksBatch {
  local: Stroke[];
  u: XY;
  near: XY;
}

/** A composed circuit drawn as a hand draws one, and the batches it is read in (indices into the strokes, or marks). */
export interface InOrder {
  strokes: Stroke[];
  batches: (number[] | MarksBatch)[];
  /** The strokes that drew wires (indices); the rest drew parts and their marks. */
  wires: number[];
}

/**
 * Circuit `target` composed from `samples` (as `composed`), drawn in the order hands draw: part by
 * part in the file's order, each a batch; after each part the wires that can be drawn from what is
 * there, each a batch of its own, from its end on a pin or a wire. With half the seeds a wire is
 * drawn once one end is there (part, wire, part), else once both are. With half the seeds a body's
 * marks are drawn after its wires, as a batch of their own, into the part read (`MarksBatch`).
 */
export function composedInOrder(target: readonly EditorElement[], samples: readonly SymbolSample[], seed: number): InOrder | null {
  const drawn = drawing(target, samples, seed);
  if (!drawn) return null;
  const rnd = random(seed * 7919 + 13);
  const eager = rnd() < 0.5;
  const strokes: Stroke[] = [];
  const batches: (number[] | MarksBatch)[] = [];
  const wires: number[] = [];
  let t0 = 0;
  const emit = (batch: Stroke[], wire = false) => {
    if (!batch.length) return;
    if (wire) wires.push(...batch.map((_, k) => strokes.length + k));
    const first = batch[0][0].t;
    batches.push(batch.map((stroke) => {
      strokes.push(stroke.map((p) => ({ ...p, t: p.t - first + t0 })));
      return strokes.length - 1;
    }));
    t0 += batch[batch.length - 1][batch[batch.length - 1].length - 1].t - first + 1000 + 1000 * rnd();
  };
  const pins = new Set<string>();
  const paths: Point[][] = [];
  const there = (p: Point) => pins.has(pointKey(p)) || paths.some((path) => pointKey(path[0]) === pointKey(p) || pointKey(path[path.length - 1]) === pointKey(p) || onPath(path, p));
  const left = [...drawn.wires];
  const wiresNow = () => {
    for (let progress = true; progress; ) {
      progress = false;
      for (const wire of [...left]) {
        const [a, b] = [there(wire.path[0]), there(wire.path[wire.path.length - 1])];
        if (eager ? !a && !b : !a || !b) continue;
        left.splice(left.indexOf(wire), 1);
        const stroke = drawn.strokes[wire.stroke];
        emit([a ? stroke : reversed(stroke)], true);
        paths.push(wire.path);
        progress = true;
      }
    }
  };
  for (const part of drawn.parts) {
    const apart = !!part.local && rnd() < 0.5;
    emit(part.strokes.filter((i) => !apart || !part.marks.includes(i)).map((i) => drawn.strokes[i]));
    for (const key of part.pins) pins.add(key);
    wiresNow();
    if (apart) batches.push({ local: part.local!, u: part.u!, near: part.centre! });
  }
  for (const wire of left) emit([drawn.strokes[wire.stroke]], true);
  return { strokes, batches, wires };
}

/** A circuit file by name. */
export interface NamedCircuit {
  name: string;
  elements: EditorElement[];
}

/**
 * The circuits of a glob of `test/circuits/` a pen can draw: those whose wires have no resistance
 * (their labels are Later).
 */
export function drawableCircuits(files: Record<string, unknown>): NamedCircuit[] {
  return Object.entries(files)
    .map(([path, file]) => ({ name: path.replace(/^.*\/(.*)\.json$/, '$1'), elements: fromFile(file) }))
    .filter(({ elements }) => elements.every((e) => e.kind !== 'wire' || isIdealWire(e)));
}

/** The seeds each circuit is composed with. */
export const SEEDS = [1, 2, 3];

/** One composed circuit read: its score, its open pins and why its nets were missed. */
export interface ComposedScore {
  name: string;
  seed: number;
  score: Score;
  open: number;
  misses: ('split' | 'merged' | 'missing')[];
}

/** `drawn` read batch by batch with `ink`, as the editor reads it; marks drawn into the part read nearest where its body was drawn. */
export function readInOrder(drawn: InOrder, ink: InkAdapter<EditorElement>): LiveState {
  const strokes = [...drawn.strokes];
  let state = LIVE_START;
  for (const batch of drawn.batches) {
    let fresh: number[];
    if (Array.isArray(batch)) fresh = batch;
    else {
      const parts = state.elements.filter((e) => e.kind !== 'wire' && e.kind !== 'ink');
      if (!parts.length) continue;
      const part = parts.reduce((x, y) => (Math.hypot(y.x - batch.near.x, y.y - batch.near.y) < Math.hypot(x.x - batch.near.x, x.y - batch.near.y) ? y : x));
      const last = strokes[strokes.length - 1];
      const t0 = (last?.[last.length - 1]?.t ?? 0) + 1500;
      const { u } = batch;
      fresh = batch.local.map((s) => strokes.push(s.map((p) => ({ ...p, x: part.x + u.x * p.x - u.y * p.y, y: part.y + u.y * p.x + u.x * p.y, t: p.t + t0 }))) - 1);
    }
    state = liveRead(state, fresh, strokes, ink).state;
  }
  return state;
}

/**
 * Every circuit of `files` composed from `samples` with every seed, read with `params` and scored:
 * as one batch, or `inOrder` batch by batch as the editor reads them (`composedInOrder`).
 */
export function composedScores(files: readonly NamedCircuit[], samples: readonly SymbolSample[], params?: InkParams, inOrder = false): ComposedScore[] {
  const scores: ComposedScore[] = [];
  for (const { name, elements } of files) {
    for (const seed of SEEDS) {
      const ink = liveInk(modeOf(elements), params);
      let got: EditorElement[];
      if (inOrder) {
        const drawn = composedInOrder(elements, samples, seed);
        if (!drawn) continue;
        got = readInOrder(drawn, ink).elements;
      } else {
        const strokes = composed(elements, samples, seed);
        if (!strokes) continue;
        got = ink.read(strokes, [], { zoom: 1 }).elements;
      }
      const diff = netDiff(got, elements);
      scores.push({ name, seed, score: scored(got, elements), open: diff.open.length, misses: diff.misses.map((m) => m.how) });
    }
  }
  return scores;
}
