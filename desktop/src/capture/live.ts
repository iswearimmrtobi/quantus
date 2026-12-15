/**
 * Live recording (plans/hand-drawn-circuits.md B8, `design/ink.md` §5.3): a circuit drawn into the
 * recorder is read batch by batch as the editor reads it, and the writer judges what came out. Pure,
 * so that a recorded session can be replayed and scored in the tests with today's recogniser.
 */

import { circuitInk } from '../circuit/ink';
import { circuitKit } from '../circuit/kit';
import { idealPaths, terminals, type EditorElement, type EditorKind } from '../circuit/model';
import { continues } from '../ink/batch';
import type { InkParams } from '../ink/params';
import type { Stroke } from '../ink/strokes';
import { pointKey, type Point } from '../schematic/geometry';
import type { InkAdapter } from '../schematic/kit';
import { joinPoints } from '../schematic/nets';

/** The editors a circuit is drawn in: their palettes, as `CircuitEditor` and `KirchhoffView` offer them. */
export const LIVE_MODES = {
  electronics: ['voltageSource', 'currentSource', 'acVoltageSource', 'acCurrentSource', 'resistor', 'capacitor', 'inductor', 'impedance', 'potentiometer', 'powerLoad', 'wire', 'ground'],
  kirchhoff: ['voltageSource', 'currentSource', 'resistor', 'wire', 'terminal'],
} satisfies Record<string, EditorKind[]>;
export type LiveMode = keyof typeof LIVE_MODES;

/** The mode a circuit is drawn in: Kirchhoff's when it has terminals. */
export const modeOf = (target: readonly EditorElement[]): LiveMode => (target.some((e) => e.kind === 'terminal') ? 'kirchhoff' : 'electronics');

/** The ink of a mode, read with `params` (the defaults where none). */
export const liveInk = (mode: LiveMode, params?: InkParams): InkAdapter<EditorElement> => circuitInk(circuitKit(LIVE_MODES[mode]), params);

/** What the writer says of the circuit read. */
export type Verdict = 'right' | 'wrong' | 'drawn-badly';

/** One batch read: the strokes drawn for it (indices into the sample's strokes), and whether it was read again with the one before. */
export interface LiveRead {
  strokes: number[];
  again: boolean;
}

/** What a live sample keeps besides its strokes. */
export interface LiveSample {
  mode: LiveMode;
  reads: LiveRead[];
  verdict: Verdict;
  /** The circuit read, as the writer saw it. */
  elements: EditorElement[];
  /** Its score then. */
  score: Score;
}

/** The drawing so far: the circuit read, the last batch read (to read again), and every read. */
export interface LiveState {
  elements: EditorElement[];
  last: { strokes: number[]; before: EditorElement[]; after: EditorElement[]; settled?: boolean } | null;
  reads: LiveRead[];
}

export const LIVE_START: LiveState = { elements: [], last: null, reads: [] };

/**
 * `state` with the strokes `fresh` (indices into `strokes`) read as one batch, as `SchematicEditor`
 * reads a batch: together with the last batch, into the drawing before it, where they go on drawing
 * it, the drawing is still what it made and it made no part.
 */
export function liveRead(state: LiveState, fresh: number[], strokes: readonly Stroke[], ink: InkAdapter<EditorElement>, zoom = 1): { state: LiveState; flash?: string } {
  const last = state.last;
  const of = (indices: number[]) => indices.map((i) => strokes[i]);
  const again = !!last && !last.settled && last.after === state.elements && continues(of(last.strokes), of(fresh), zoom);
  const all = again ? [...last.strokes, ...fresh] : fresh;
  const before = again ? last.before : state.elements;
  const reading = ink.read(of(all), before, { zoom });
  return {
    state: { elements: reading.elements, last: { strokes: all, before, after: reading.elements, ...(reading.settled && { settled: true }) }, reads: [...state.reads, { strokes: fresh, again }] },
    ...(reading.flash && { flash: reading.flashKind ? `${reading.flash} (${reading.flashKind})` : reading.flash }),
  };
}

/** The circuit `reads` make of `strokes`, read batch by batch with `ink`. */
export function replayed(strokes: readonly Stroke[], reads: readonly LiveRead[], ink: InkAdapter<EditorElement>, zoom = 1): LiveState {
  return reads.reduce((state, read) => liveRead(state, read.strokes, strokes, ink, zoom).state, LIVE_START);
}

/** How a circuit read compares with the one drawn from. */
export interface Score {
  /** The target's parts, those read among them, and those read that are not there. */
  parts: number;
  found: number;
  extra: number;
  /** The target's nets with a part on them, and those read alike. */
  nets: number;
  matched: number;
}

const isPart = (e: EditorElement) => e.kind !== 'wire' && e.kind !== 'ink';

/** The pins on one net: the part's id and kind, and which of its terminals. */
interface OnNet {
  id: string;
  kind: string;
  terminal: string;
}

/** The nets of a circuit with a part on them, each as the pins on it. */
function netGroups(elements: readonly EditorElement[]): OnNet[][] {
  // Ideal wires join their ends and what sits on them (the solver keeps them as parts).
  const paths = idealPaths([...elements]);
  const points = elements.filter((e) => e.kind !== 'ink').flatMap((e) => Object.values(terminals(e)).filter((p): p is Point => !!p));
  const root = joinPoints(points, paths, paths);
  const on = new Map<string, OnNet[]>();
  for (const element of elements.filter(isPart)) {
    for (const [terminal, point] of Object.entries(terminals(element))) {
      if (!point) continue;
      const key = root(pointKey(point));
      on.set(key, [...(on.get(key) ?? []), { id: element.id, kind: element.kind, terminal }]);
    }
  }
  return [...on.values()];
}

const named = (net: readonly OnNet[]) => net.map((p) => p.kind).sort().join(' ');

/**
 * The nets of a circuit, each as the kinds of the parts on it, sorted: a net is the same in two
 * drawings when the same kinds meet on it, whatever their places and names. Nets with no part on
 * them (a wire alone) are left out.
 */
export function netsOf(elements: readonly EditorElement[]): string[] {
  return netGroups(elements).map(named).sort();
}

/**
 * The pins of a circuit that meet no other pin: `R1.a`. A ground or a terminal alone on its net
 * counts too.
 */
export function openPins(elements: readonly EditorElement[]): string[] {
  return netGroups(elements)
    .filter((net) => net.length === 1)
    .map(([pin]) => `${pin.id}.${pin.terminal}`)
    .sort();
}

/** How a target net was read: as it is, cut into several nets, run into another, or with a part missing. */
export interface NetMiss {
  /** The target net, as `netsOf` names it. */
  net: string;
  how: 'split' | 'merged' | 'missing';
  /** The nets read that hold its kinds. */
  read: string[];
}

/**
 * Where the nets of `read` differ from `target`'s: each target net not read alike (`scored`'s
 * matching), with the read nets that hold its parts' kinds, and the open pins of `read`. A net is
 * `missing` where fewer parts of a kind on it were read than it has, `split` where its kinds lie on several read
 * nets, else `merged` (one read net holds them with more).
 */
export function netDiff(read: readonly EditorElement[], target: readonly EditorElement[]): { misses: NetMiss[]; open: string[] } {
  const got = netsOf(read);
  const unmatched = [...got];
  const count = (kinds: readonly string[], kind: string) => kinds.filter((k) => k === kind).length;
  const readKinds = read.filter(isPart).map((e) => e.kind as string);
  const misses: NetMiss[] = [];
  for (const net of netsOf(target)) {
    const at = unmatched.indexOf(net);
    if (at >= 0) {
      unmatched.splice(at, 1);
      continue;
    }
    const kinds = net.split(' ');
    const holding = got.filter((g) => g.split(' ').some((k) => kinds.includes(k)));
    const how = kinds.some((k) => count(readKinds, k) < count(kinds, k)) ? 'missing' : holding.some((g) => kinds.every((k) => g.split(' ').includes(k))) ? 'merged' : 'split';
    misses.push({ net, how, read: holding });
  }
  return { misses, open: openPins(read) };
}

/** `read` scored against `target`. */
export function scored(read: readonly EditorElement[], target: readonly EditorElement[]): Score {
  const left = target.filter(isPart).map((e) => e.kind as string);
  let extra = 0;
  for (const part of read.filter(isPart)) {
    const at = left.indexOf(part.kind);
    if (at >= 0) left.splice(at, 1);
    else extra++;
  }
  const want = netsOf(target);
  const got = netsOf(read);
  let matched = 0;
  for (const net of want) {
    const at = got.indexOf(net);
    if (at < 0) continue;
    got.splice(at, 1);
    matched++;
  }
  const parts = target.filter(isPart).length;
  return { parts, found: parts - left.length, extra, nets: want.length, matched };
}

/** Whether a score is a circuit read right: every part, none extra, every net. */
export const isRight = (score: Score) => score.found === score.parts && score.extra === 0 && score.matched === score.nets;
