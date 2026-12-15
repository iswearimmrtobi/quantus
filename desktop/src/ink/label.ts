/**
 * Labels (plans/hand-drawn-circuits.md, recogniser layer 5, D3; `design/ink.md` §6.2): a written
 * label read as a whole. The strokes are put in x order and cut into glyphs of one to four strokes
 * each; every cut is read by the glyph classifier (`glyphs.ts`), and a beam search keeps the
 * readings the label grammar allows, cheapest first:
 *
 * ```
 * [name[_index]] = value
 * name[_index] = ?
 * value
 * name_index
 * ```
 *
 * A value is a number with a metric prefix and a unit, a complex number (`3+4j`, `5∠30°`), or a
 * percentage. An index is written smaller and lower (a subscript), or on the line after an
 * underscore or straight after the name. The caller's context (the letters and units the parts
 * nearby take) makes what it expects cheaper.
 */

import { featuresOf, readFeatures, type GlyphSet, type Line } from './glyphs';
import { INK_PARAMS, type InkParams } from './params';
import { boxOf, type Box, type XY } from './strokes';
import UNITS from './units.json';

/** What the label means. */
export interface ParsedLabel {
  /** The letter of a quantity or a part: `U`, `R`, `φ`, … */
  name?: string;
  /** Its index: `3`, `R2`, `i`. */
  index?: string;
  value?: LabelValue;
  /** `= ?`: the value is asked for. */
  unknown?: true;
}

export interface LabelValue {
  /** As the inspector takes it: `4{,}7k\Omega`. */
  latex: string;
  /** The unit as written, without its prefix: `Ω`, `Hz`, `°`; none for a plain or complex number. */
  unit?: string;
  /** The unit's dimension (`units.json`): `resistance`, `voltage`, …; `impedance` for a complex number. */
  dimension?: string;
}

/** One reading of a label. */
export interface LabelReading {
  /** As written, with `_` before the index and spaces around `=`: `R_3 = 4,7kΩ`. */
  text: string;
  /** The whole label in LaTeX: `R_{3}=4{,}7k\Omega`. */
  latex: string;
  parsed: ParsedLabel;
  /** Lower is likelier. */
  cost: number;
  /** The glyphs read: each character with the indices of its strokes. */
  glyphs: { char: string; strokes: number[]; sub: boolean }[];
}

/** What the caller expects: the letters and units of the parts the label may be meant for. */
export interface LabelContext {
  letters?: readonly string[];
  units?: readonly string[];
}

type Zone = 'main' | 'sub';

/** The unit each name's value takes; a reading whose unit disagrees costs `labelAgreement`. */
const NAME_UNITS: Record<string, string[]> = {
  U: ['V'],
  V: ['V'],
  E: ['V'],
  I: ['A'],
  P: ['W', 'Ω'],
  R: ['Ω'],
  C: ['F'],
  L: ['H'],
  Z: ['Ω'],
  f: ['Hz'],
  φ: ['°'],
};

/** The letters a name may start with: quantities and the parts' id letters. */
export const NAMES = ['U', 'V', 'E', 'I', 'P', 'R', 'C', 'L', 'Z', 'f', 'φ'];
const INDEX_LETTERS = 'RCLVIPZ';
const DIGITS = '0123456789';

interface UnitInfo {
  latex: string;
  dimension: string;
  prefixed: boolean;
}
const PREFIXES: Record<string, string> = UNITS.prefixes;
const UNIT_TABLE: Record<string, UnitInfo> = UNITS.units;
/** Every unit as it may be written, prefix included, with its prefix and unit. */
const WRITTEN = new Map<string, { prefix: string; unit: string }>();
for (const [unit, info] of Object.entries(UNIT_TABLE)) {
  WRITTEN.set(unit, { prefix: '', unit });
  if (info.prefixed) for (const prefix of Object.keys(PREFIXES)) WRITTEN.set(prefix + unit, { prefix, unit });
}
const WRITTEN_STARTS = new Set([...WRITTEN.keys()].flatMap((w) => [...w].map((_, i) => w.slice(0, i + 1))));

/** Where the grammar is, and what it has read so far. */
interface State {
  phase: 'start' | 'name' | 'under' | 'index' | 'eq' | 'unknown' | 'value';
  name: string;
  index: string;
  indexZone?: Zone;
  /** The value's characters. */
  value: string;
  /** Within the value: the number being read (main, imaginary, angle) and where in it. */
  part: 'main' | 'imag' | 'angle' | 'unit' | 'j' | 'jUnit' | 'degree';
  /** `zero`: a lone leading 0, which a separator must follow before any digit. */
  number: 'start' | 'sign' | 'zero' | 'int' | 'sep' | 'frac';
  unit: string;
}

const START: State = { phase: 'start', name: '', index: '', value: '', part: 'main', number: 'start', unit: '' };

const isIndexChar = (c: string) => DIGITS.includes(c) || INDEX_LETTERS.includes(c) || c === 'i';
const indexViable = (index: string) => /^(\d*|[RCLVIPZ]\d*|i)$/.test(index);
const indexDone = (index: string) => /^(\d+|[RCLVIPZ]\d+|i)$/.test(index);
/** Whether an index after `name` may start with `c`: `i` only for a source's internal resistance, `R_i`. */
const indexStarts = (name: string, c: string) => isIndexChar(c) && indexViable(c) && (c !== 'i' || name === 'R');

/** The number reader: the next state of a number on `c`, or null. */
function numberStep(number: State['number'], c: string, signed: boolean): State['number'] | null {
  if (DIGITS.includes(c)) {
    if (number === 'sep' || number === 'frac') return 'frac';
    // No one writes `070`: a leading 0 is `0` or `0,5`.
    if (number === 'zero') return null;
    return c === '0' && number !== 'int' ? 'zero' : 'int';
  }
  if (c === '−' && signed && number === 'start') return 'sign';
  if ((c === ',' || c === '.') && (number === 'int' || number === 'zero')) return 'sep';
  return null;
}
const numberDone = (number: State['number']) => number === 'int' || number === 'zero' || number === 'frac';

/** The state after the value reads `c`, or null. */
function valueStep(s: State, c: string): State | null {
  const value = s.value + c;
  switch (s.part) {
    case 'main':
    case 'imag':
    case 'angle': {
      const number = numberStep(s.number, c, s.part !== 'imag');
      if (number) return { ...s, value, number };
      if (!numberDone(s.number)) return null;
      if (s.part === 'main') {
        if (c === '+' || c === '−') return { ...s, value, part: 'imag', number: 'start' };
        if (c === '∠') return { ...s, value, part: 'angle', number: 'start' };
        if (c === 'j') return { ...s, value, part: 'j' };
        if (WRITTEN_STARTS.has(c)) return { ...s, value, part: 'unit', unit: c };
        return null;
      }
      if (s.part === 'imag') return c === 'j' ? { ...s, value, part: 'j' } : null;
      return c === '°' ? { ...s, value, part: 'degree' } : null;
    }
    case 'unit':
      return WRITTEN_STARTS.has(s.unit + c) ? { ...s, value, unit: s.unit + c } : null;
    case 'j':
      return c === 'Ω' ? { ...s, value, part: 'jUnit' } : null;
    default:
      return null;
  }
}

function valueDone(s: State): boolean {
  switch (s.part) {
    case 'main':
    case 'angle':
      return numberDone(s.number);
    case 'unit':
      return WRITTEN.has(s.unit);
    case 'j':
    case 'jUnit':
    case 'degree':
      return true;
    default:
      return false;
  }
}

/** The grammar: the state after reading `c` in `zone`, or null where the label cannot go on so. */
function step(s: State, c: string, zone: Zone): State | null {
  if (zone === 'sub' && !((s.phase === 'name' || s.phase === 'under' || s.phase === 'index') && isIndexChar(c))) return null;
  switch (s.phase) {
    case 'start':
      if (NAMES.includes(c)) return { ...s, phase: 'name', name: c };
      return valueStep({ ...s, phase: 'value' }, c);
    case 'name':
      if (c === '_') return { ...s, phase: 'under' };
      if (c === '=') return { ...s, phase: 'eq' };
      if (indexStarts(s.name, c)) return { ...s, phase: 'index', index: c, indexZone: zone };
      return null;
    case 'under':
      return indexStarts(s.name, c) ? { ...s, phase: 'index', index: c, indexZone: zone } : null;
    case 'index':
      if (c === '=' && indexDone(s.index)) return { ...s, phase: 'eq' };
      if (zone === s.indexZone && indexViable(s.index + c)) return { ...s, index: s.index + c };
      return null;
    case 'eq':
      if (c === '?') return { ...s, phase: 'unknown' };
      return valueStep({ ...s, phase: 'value' }, c);
    case 'value':
      return valueStep(s, c);
    default:
      return null;
  }
}

/** The names and units whose values are never negative: no one writes `R = −1Ω`. */
const UNSIGNED_NAMES = new Set(['R', 'C', 'L', 'f']);
const UNSIGNED_UNITS = new Set(['Ω', 'F', 'H', 'Hz']);

/**
 * Whether a label may end in `s`. A value without a name has a unit or is complex: a bare number
 * means nothing. A resistance, capacitance, inductance or frequency is not negative.
 */
function isDone(s: State): boolean {
  if (s.phase === 'index') return indexDone(s.index);
  if (s.phase === 'unknown') return true;
  if (s.phase !== 'value' || !valueDone(s)) return false;
  if (!s.name && s.part === 'main') return false;
  const unit = s.part === 'unit' ? WRITTEN.get(s.unit)!.unit : '';
  return !(s.value.startsWith('−') && (UNSIGNED_UNITS.has(unit) || (s.part === 'main' && UNSIGNED_NAMES.has(s.name))));
}

const NAME_LATEX: Record<string, string> = { φ: '\\varphi' };
const CHAR_LATEX: Record<string, string> = { ',': '{,}', '−': '-', '∠': '\\angle ', Ω: '\\Omega ', '%': '\\%' };

/** A value's LaTeX, unit and dimension. */
function valueOf(s: State): LabelValue {
  let digits = s.value;
  let unitLatex = '';
  let unit: string | undefined;
  let dimension: string | undefined;
  if (s.part === 'unit') {
    const written = WRITTEN.get(s.unit)!;
    digits = s.value.slice(0, s.value.length - s.unit.length);
    unit = written.unit;
    dimension = UNIT_TABLE[unit].dimension;
    unitLatex = (written.prefix ? PREFIXES[written.prefix] : '') + UNIT_TABLE[unit].latex;
  } else if (s.part === 'j' || s.part === 'jUnit' || s.part === 'degree' || s.part === 'imag') {
    dimension = 'impedance';
    if (s.part === 'jUnit') {
      digits = s.value.slice(0, -1);
      unitLatex = '\\,\\Omega';
    }
  }
  const latex = [...digits].map((c) => CHAR_LATEX[c] ?? c).join('') + unitLatex;
  return { latex: latex.trim(), ...(unit && { unit }), ...(dimension && { dimension }) };
}

/** The reading of a finished state. */
function finished(s: State): Pick<LabelReading, 'text' | 'latex' | 'parsed'> {
  const parsed: ParsedLabel = {};
  let text = '';
  let latex = '';
  if (s.name) {
    parsed.name = s.name;
    text = s.name;
    latex = NAME_LATEX[s.name] ?? s.name;
    if (s.index) {
      parsed.index = s.index;
      text += `_${s.index}`;
      latex += `_{${s.index}}`;
    }
  }
  if (s.phase === 'unknown') {
    parsed.unknown = true;
    text += ' = ?';
    latex += '=?';
  } else if (s.phase === 'value') {
    parsed.value = valueOf(s);
    text += s.name ? ` = ${s.value}` : s.value;
    latex += (s.name ? '=' : '') + parsed.value.latex;
  }
  return { text, latex, parsed };
}

/** The label's text as a prompt writes it, in LaTeX: for comparing a reading with what was meant. */
export function latexOfText(text: string): string {
  let latex = '';
  const [left, right] = text.includes('=') ? text.split('=').map((t) => t.trim()) : [null, text.trim()];
  if (left !== null) {
    const [name, index] = left.split('_');
    latex = (NAME_LATEX[name] ?? name) + (index ? `_{${index}}` : '') + '=';
  }
  if (right === '?') return latex + '?';
  // A plain value, or a name with its index alone.
  if (left === null && /^[A-Za-zφ]_/.test(right)) {
    const [name, index] = right.split('_');
    return (NAME_LATEX[name] ?? name) + `_{${index}}`;
  }
  let s: State | null = { ...START, phase: 'value' };
  for (const c of right) s = s && valueStep(s, c);
  return s && valueDone(s) ? latex + valueOf(s).latex : latex + right;
}

/** The main line of a label: estimated from its strokes' tall ones (`design/ink.md` §6.2). */
export function lineOfStrokes(boxes: readonly Box[]): Line {
  const tallest = Math.max(...boxes.map((b) => b.h), 1);
  const tall = boxes.filter((b) => b.h >= 0.5 * tallest);
  // The upper median: subscripts and descenders sit lower, so a tie goes to the higher.
  const median = (values: number[]) => values.sort((a, b) => a - b)[(values.length - 1) >> 1];
  const baseline = median(tall.map((b) => b.y + b.h));
  const top = median(tall.map((b) => b.y));
  // At least the strokes' own median height: one glyph written high or low moves the baseline and
  // the top, not the em.
  const heights = tall.map((b) => b.h).sort((a, b) => a - b);
  return { baseline, em: Math.max(baseline - top, heights[heights.length >> 1], 1) };
}

interface Group {
  /** Indices into the sorted strokes: from, count. */
  from: number;
  count: number;
  /** Indices into the caller's strokes. */
  strokes: number[];
  /** Per character, its distance read on the main line and, where it may be one, as a subscript. */
  main: Map<string, number>;
  sub: Map<string, number> | null;
  /** How much it looks like a subscript, 0 to 1. */
  subness: number;
  /** What it costs to end the glyph here: strokes after it that overlap it side to side. */
  split: number;
}

interface Hypothesis {
  state: State;
  cost: number;
  glyphs: LabelReading['glyphs'];
}

/**
 * The n-best readings of a label written as `strokes`, cheapest first; none when the grammar allows
 * no reading. `context` makes the letters and units it names cheaper.
 */
export function readLabel(strokes: readonly (readonly XY[])[], set: GlyphSet, context: LabelContext = {}, params: InkParams = INK_PARAMS): LabelReading[] {
  const live = strokes.map((s, i) => ({ s, i, box: boxOf(s) })).filter((e) => e.s.length > 0);
  if (!live.length) return [];
  const line = lineOfStrokes(live.map((e) => e.box));
  const { em, baseline } = line;
  // In x order, by the middle of each stroke's box.
  const sorted = [...live].sort((a, b) => a.box.x + a.box.w / 2 - (b.box.x + b.box.w / 2));
  const n = sorted.length;
  const groups: Group[][] = Array.from({ length: n }, () => []);
  for (let from = 0; from < n; from++) {
    for (let count = 1; count <= params.labelMaxStrokes && from + count <= n; count++) {
      const members = sorted.slice(from, from + count);
      // The strokes of one glyph overlap, or nearly, side to side.
      const byLeft = [...members].sort((a, b) => a.box.x - b.box.x);
      let right = byLeft[0].box.x + byLeft[0].box.w;
      let joined = true;
      for (const m of byLeft.slice(1)) {
        if (m.box.x > right + params.labelJoin * em) joined = false;
        right = Math.max(right, m.box.x + m.box.w);
      }
      if (!joined) break;
      const box = boxOf(members.flatMap((m) => m.s));
      if (count > 1 && box.w > params.labelMaxWidth * em) break;
      const points = members.map((m) => m.s);
      const reading = (on: Line) => new Map(readFeatures(featuresOf(points, on, params), set, Infinity, params).map((r) => [r.char, r.distance]));
      // A subscript's middle sits about on the baseline, a glyph's on the line at half an em.
      const above = (baseline - (box.y + box.h / 2)) / em;
      const subness = Math.min(1, Math.max(0, (0.45 - above) / 0.35)) * (box.h < 0.9 * em ? 1 : 0);
      const sub = subness > 0 ? reading({ baseline: box.y + box.h, em: Math.max(box.h, 0.3 * em) }) : null;
      // A stroke after the glyph that lies over it side to side most likely belongs to it.
      let split = 0;
      for (const after of sorted.slice(from + count, from + count + 2)) {
        const overlap = Math.min(box.x + box.w, after.box.x + after.box.w) - Math.max(box.x, after.box.x);
        const narrower = Math.max(Math.min(box.w, after.box.w), 0.05 * em);
        split = Math.max(split, params.labelSplit * Math.min(1, Math.max(0, overlap / narrower)));
      }
      groups[from].push({ from, count, strokes: members.map((m) => m.i), main: reading(line), sub, subness, split });
    }
  }
  const letters = new Set(context.letters ?? []);
  const units = new Set(context.units ?? []);
  const beams: Hypothesis[][] = Array.from({ length: n + 1 }, () => []);
  beams[0] = [{ state: START, cost: 0, glyphs: [] }];
  for (let at = 0; at < n; at++) {
    const beam = pruned(beams[at], params.labelBeam);
    for (const h of beam) {
      for (const group of groups[at]) {
        for (const zone of ['main', 'sub'] as const) {
          const reading = zone === 'main' ? group.main : group.sub;
          if (!reading) continue;
          for (const [char, distance] of reading) {
            const next = step(h.state, char, zone);
            if (!next) continue;
            let cost = h.cost + distance + params.labelGlyph + group.split;
            if (next.phase === 'index' && next.index.length === h.state.index.length + 1) cost += params.labelZone * (zone === 'main' ? group.subness : 1 - group.subness);
            if (next.phase === 'name' && h.state.phase === 'start' && letters.has(char)) cost -= params.labelContext;
            if (next.part === 'unit' && WRITTEN.has(next.unit) && units.has(WRITTEN.get(next.unit)!.unit)) cost -= params.labelContext;
            beams[at + group.count].push({ state: next, cost, glyphs: [...h.glyphs, { char, strokes: group.strokes, sub: zone === 'sub' }] });
          }
        }
      }
    }
  }
  const seen = new Set<string>();
  const readings: LabelReading[] = [];
  const agreeing = (h: Hypothesis) => {
    const { name, phase, part, unit } = h.state;
    if (!name || phase !== 'value' || part !== 'unit') return 0;
    return NAME_UNITS[name]?.includes(WRITTEN.get(unit)?.unit ?? '') ? 0 : params.labelAgreement;
  };
  // A value named but written without its unit (`f = 1066`) is rarer than one with it.
  const unitless = (h: Hypothesis) => (h.state.name && h.state.phase === 'value' && h.state.part === 'main' ? params.labelNoUnit : 0);
  const done = beams[n].filter((h) => isDone(h.state)).map((h) => ({ ...h, cost: h.cost + agreeing(h) + unitless(h) }));
  for (const h of done.sort((a, b) => a.cost - b.cost)) {
    const done = finished(h.state);
    if (seen.has(done.latex)) continue;
    seen.add(done.latex);
    readings.push({ ...done, cost: h.cost, glyphs: h.glyphs });
  }
  return readings;
}

/** The mean distance of a reading's glyphs to their templates: how sure the reading is (`labelMaxDistance`). */
export const meanDistance = (reading: LabelReading, params: InkParams = INK_PARAMS) => reading.cost / Math.max(reading.glyphs.length, 1) - params.labelGlyph;

/** The `width` cheapest hypotheses, one per grammar state and text read. */
function pruned(beam: Hypothesis[], width: number): Hypothesis[] {
  const best = new Map<string, Hypothesis>();
  for (const h of beam) {
    const key = JSON.stringify(h.state);
    const had = best.get(key);
    if (!had || h.cost < had.cost) best.set(key, h);
  }
  return [...best.values()].sort((a, b) => a.cost - b.cost).slice(0, width);
}
