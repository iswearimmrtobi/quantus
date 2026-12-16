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
 * underscore or straight after the name. What the parts of the drawing take (`LabelContext`, F3)
 * decides the rest: a value's unit must fit its name at some part, a letter no part takes is dear,
 * and a reading that goes to no part dearer still.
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
  /** The part of `cost` that is not the ink: what makes sense (F3, F4). */
  prior: number;
  /** The glyphs read: each character with the indices of its strokes. */
  glyphs: { char: string; strokes: number[]; sub: boolean }[];
}

/**
 * What the drawing takes (plans/hand-drawn-circuits.md F3; built by `labelContextOf`). Without it,
 * any part of any kind may be meant.
 */
export interface LabelContext {
  /**
   * Per name, the dimensions its value may have at a part it may mean: `R` and `U` as written
   * beside a part, `R_i` for the index `i`, `U#` for any other index (`U_1`, `U_R2`, `V_1`), `''`
   * for a value without a name. A name not listed is no part's. `impedance` admits a complex value.
   * A part's id written as a name (`V_1` for V1) adds every dimension the part takes (`V_1 = 2A`).
   */
  dimensions?: Readonly<Record<string, readonly string[]>>;
  /** Whether a label goes to a part: applied, it sets, targets, asks or names something there. */
  fits?: (label: ParsedLabel) => boolean;
  /** The ids of the drawing's parts, which an index names (F5). */
  ids?: readonly string[];
}

type Zone = 'main' | 'sub';

/**
 * The dimensions a name's value may have at a part of any kind: what stands in for a context. With
 * an index the same: `V_1 = 12V`, `P_1 = 5W`. (`appliedLabel` takes more by a part's id, `V_1 = 2A`
 * as a current target, but no one writes that for `I_V1 = 2A`.)
 */
const NAME_DIMENSIONS: Record<string, readonly string[]> = {
  U: ['voltage'],
  V: ['voltage'],
  E: ['voltage'],
  I: ['current'],
  P: ['power'],
  R: ['resistance'],
  C: ['capacitance'],
  L: ['inductance'],
  Z: ['impedance', 'resistance'],
  f: ['frequency'],
  φ: ['angle'],
  R_i: ['resistance'],
};

/** The letters a name may start with: quantities and the parts' id letters. */
export const NAMES = ['U', 'V', 'E', 'I', 'P', 'R', 'C', 'L', 'Z', 'f', 'φ'];
const INDEX_LETTERS = 'RCLVIPZ';
const DIGITS = '0123456789';

interface UnitInfo {
  latex: string;
  dimension: string;
  prefixed: boolean;
  /** What is written, in SI: from, to (F4). */
  range: readonly number[];
}
const PREFIXES: Record<string, string> = UNITS.prefixes;
const UNIT_TABLE: Record<string, UnitInfo> = UNITS.units;
const FACTOR: Record<string, number> = { p: 1e-12, n: 1e-9, µ: 1e-6, u: 1e-6, m: 1e-3, '': 1, k: 1e3, M: 1e6, G: 1e9 };
/** Every unit as it may be written, prefix included, with its prefix and unit. */
const WRITTEN = new Map<string, { prefix: string; unit: string }>();
for (const [unit, info] of Object.entries(UNIT_TABLE)) {
  WRITTEN.set(unit, { prefix: '', unit });
  if (info.prefixed) for (const prefix of Object.keys(PREFIXES)) WRITTEN.set(prefix + unit, { prefix, unit });
}
const WRITTEN_STARTS = new Set([...WRITTEN.keys()].flatMap((w) => [...w].map((_, i) => w.slice(0, i + 1))));
const startsOf = (written: string[]) => new Set(written.flatMap((w) => [...w].map((_, i) => w.slice(0, i + 1))));
/** Per dimension, how a unit of it may begin, prefix included: `resistance` → `k`, `kΩ`, `Ω`, … */
const STARTS_OF_DIMENSION = new Map(
  [...new Set(Object.values(UNIT_TABLE).map((u) => u.dimension))].map((d) => [d, startsOf([...WRITTEN.keys()].filter((w) => UNIT_TABLE[WRITTEN.get(w)!.unit].dimension === d))]),
);
const ALL = [...STARTS_OF_DIMENSION.keys(), 'impedance'];

/** The key of a name and its index in `LabelContext.dimensions`. */
export const nameKey = (name: string, index: string) => (!index ? name : index === 'i' ? `${name}_i` : `${name}#`);

/** What a name's value may be, where no context says. */
function defaultDimensions(key: string): readonly string[] {
  return key ? (NAME_DIMENSIONS[key.replace(/#$/, '')] ?? []) : ALL;
}

/** Whether a value read so far in `s` may still be one of `dimensions`: its unit, or a complex value for `impedance`. */
function valueFits(s: State, dimensions: readonly string[]): boolean {
  if (s.part === 'main') return true;
  if (s.part === 'unit') return dimensions.some((d) => STARTS_OF_DIMENSION.get(d)?.has(s.unit));
  return dimensions.includes('impedance');
}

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
/**
 * Whether an index after `name` may start with `c`: `i` only for a source's internal resistance,
 * `R_i`; a part's id only after a quantity, `U_R2`.
 */
const indexStarts = (name: string, c: string) => isIndexChar(c) && indexViable(c) && (c === 'i' ? name === 'R' : DIGITS.includes(c) || QUANTITY_NAMES.includes(name));
const QUANTITY_NAMES = 'UVEIP';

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

/**
 * What a value's size costs (F4): per decade outside its unit's range (`units.json`), at most
 * three, as much for a zero with a prefix (`0MH`); per significant digit past two (`606W` against
 * `60kW`; `4,7k`, `230`, `0,25` are free). A complex value is weighed only by its angle, at most 360°.
 */
function sizeCost(s: State, params: InkParams): number {
  if (s.phase !== 'value') return 0;
  if (s.part === 'angle' || s.part === 'degree') {
    const angle = Math.abs(Number(s.value.slice(s.value.indexOf('∠') + 1).replace(/[°]/g, '').replace(',', '.').replace('−', '-')));
    return angle > 360 ? 3 * params.labelDecade : 0;
  }
  if (s.part !== 'main' && s.part !== 'unit') return 0;
  const digits = s.part === 'unit' ? s.value.slice(0, s.value.length - s.unit.length) : s.value;
  const significant = digits.replace(/[^0-9]/g, '').replace(/^0+/, '').replace(/0+$/, '').length;
  let cost = params.labelMantissa * Math.max(0, significant - 2);
  if (s.part === 'unit') {
    const { prefix, unit } = WRITTEN.get(s.unit)!;
    const [from, to] = UNIT_TABLE[unit].range;
    const size = Math.abs(Number(digits.replace(',', '.').replace('−', '-'))) * FACTOR[prefix];
    const decades = size === 0 ? (prefix ? 3 : 0) : Math.max(0, from > 0 ? Math.log10(from / size) : 0, Math.log10(size / to));
    cost += params.labelDecade * Math.min(3, decades);
  }
  return cost;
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

/** What a value written as `text` (`4,7kΩ`, `36∠30°`) costs by its size (F4); null where it is no value. */
export function sizeCostOf(text: string, params: InkParams = INK_PARAMS): number | null {
  let s: State | null = { ...START, phase: 'value' };
  for (const c of text) s = s && valueStep(s, c);
  return s && valueDone(s) ? sizeCost(s, params) : null;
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
  /** The part of `cost` for what makes sense, not for the ink. */
  prior: number;
  glyphs: LabelReading['glyphs'];
}

/**
 * The n-best readings of a label written as `strokes`, cheapest first; none when the grammar allows
 * no reading. `context` says what the drawing takes; without it, any part may be meant.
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
  const dimensions = context.dimensions;
  const allowed = (s: State) => {
    const key = nameKey(s.name, s.index);
    const known = [...(dimensions?.[key] ?? []), ...(key.endsWith('#') ? (dimensions?.[`${s.name}_${s.index}`] ?? []) : [])];
    return known.length ? known : defaultDimensions(key);
  };
  // The letters some part takes, as a name or as its id letter.
  const letters = dimensions && new Set(Object.keys(dimensions).map((k) => k.replace(/(#|_\w+)$/, '')));
  const beams: Hypothesis[][] = Array.from({ length: n + 1 }, () => []);
  beams[0] = [{ state: START, cost: 0, prior: 0, glyphs: [] }];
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
            // A value's unit fits its name: no one writes `U = 10A`.
            if (next.phase === 'value' && !valueFits(next, allowed(next))) continue;
            const foreign = next.phase === 'name' && letters && !letters.has(char) ? params.labelForeign : 0;
            beams[at + group.count].push({ state: next, cost: cost + foreign, prior: h.prior + foreign, glyphs: [...h.glyphs, { char, strokes: group.strokes, sub: zone === 'sub' }] });
          }
        }
      }
    }
  }
  // An index names a part of the drawing: as its id (`R_1`, `I_R2`) for nothing, by its number
  // (`P_1` at R1) for half, not at all (`V_5` where V4 is) for all of `labelIndex`.
  const ids = context.ids && new Set(context.ids);
  const indexCost = ({ name, index }: State) => {
    if (!ids || !index || index === 'i') return 0;
    if (ids.has(name + index) || ids.has(index)) return 0;
    return [...ids].some((id) => new RegExp(`^[A-Za-z]+${index}$`).test(id)) ? params.labelIndex / 2 : params.labelIndex;
  };
  // A value named but written without its unit (`f = 1066`) is rarer than one with it.
  const unitless = (h: Hypothesis) => (h.state.name && h.state.phase === 'value' && h.state.part === 'main' ? params.labelNoUnit : 0);
  // A unit read to its end fits the name too, not only its start (`uH` begins `uHz`).
  const unitFits = ({ state }: Hypothesis) => state.part !== 'unit' || allowed(state).includes(UNIT_TABLE[WRITTEN.get(state.unit)!.unit].dimension);
  const done = beams[n]
    .filter((h) => isDone(h.state) && unitFits(h))
    .map((h) => {
      const reading = finished(h.state);
      // A reading that goes to no part is kept, dearer: it becomes a note that says so.
      const nowhere = context.fits && !context.fits(reading.parsed) ? params.labelNowhere : 0;
      const prior = h.prior + unitless(h) + sizeCost(h.state, params) + nowhere + indexCost(h.state);
      return { ...reading, cost: h.cost - h.prior + prior, prior, glyphs: h.glyphs };
    });
  const seen = new Set<string>();
  const readings: LabelReading[] = [];
  for (const reading of done.sort((a, b) => a.cost - b.cost)) {
    if (seen.has(reading.latex)) continue;
    seen.add(reading.latex);
    readings.push(reading);
  }
  return readings;
}

/** The mean distance of a reading's glyphs to their templates, without what makes sense: how sure the ink is (`labelMaxDistance`). */
export const meanDistance = (reading: LabelReading, params: InkParams = INK_PARAMS) => (reading.cost - reading.prior) / Math.max(reading.glyphs.length, 1) - params.labelGlyph;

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
