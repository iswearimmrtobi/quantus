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
import { pointKey, wirePoints, type Point } from '../schematic/geometry';
import type { Stroke, XY } from '../ink/strokes';
import { polyline, random } from '../ink/synthetic';
import { strokesOf, type CorpusFile } from './corpus';
import { liveInk, modeOf, netDiff, scored, type Score } from './live';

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

/**
 * The strokes of circuit `target` drawn from `samples` (one writer's), seeded by `seed`: parts first,
 * in the file's order, then the wires; each stroke a moment after the last. Null where a kind of the
 * circuit has no sample.
 */
export function composed(target: readonly EditorElement[], samples: readonly SymbolSample[], seed: number): Stroke[] | null {
  const rnd = random(seed);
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
  const placedSample = (sample: SymbolSample, map: (p: XY) => XY) => {
    const first = sample.strokes[0]?.[0]?.t ?? 0;
    const start = t0;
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
      });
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
    placedSample(sample, map);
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
    if (Math.hypot(to.x - drawn.x, to.y - drawn.y) > 4) draw(polyline([drawn, to], { seed: Math.floor(rnd() * 1e6) }));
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
    draw(polyline(points, { seed: Math.floor(rnd() * 1e6) }));
  }
  return strokes;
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

/** Every circuit of `files` composed from `samples` with every seed, read as one batch with `params` and scored. */
export function composedScores(files: readonly NamedCircuit[], samples: readonly SymbolSample[], params?: InkParams): ComposedScore[] {
  const scores: ComposedScore[] = [];
  for (const { name, elements } of files) {
    for (const seed of SEEDS) {
      const strokes = composed(elements, samples, seed);
      if (!strokes) continue;
      const got = liveInk(modeOf(elements), params).read(strokes, [], { zoom: 1 }).elements;
      const diff = netDiff(got, elements);
      scores.push({ name, seed, score: scored(got, elements), open: diff.open.length, misses: diff.misses.map((m) => m.how) });
    }
  }
  return scores;
}
