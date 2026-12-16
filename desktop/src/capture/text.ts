/**
 * Text in the corpus (plans/hand-drawn-circuits.md D2, D7; `design/ink.md` §6): the glyph templates
 * of the template sessions, and how well glyphs are read. Pure, so the tests can print and guard it.
 */

import { labelContextOf } from '../circuit/inkLabel';
import type { EditorElement, EditorKind } from '../circuit/model';
import { readGlyph, templateOf, type GlyphSet, type GlyphTemplate, type Line } from '../ink/glyphs';
import { latexOfText, readLabel } from '../ink/label';
import { boxOf, type Box, type Stroke } from '../ink/strokes';
import { snap } from '../schematic/geometry';
import { strokesOf, type CorpusFile, type Sample } from './corpus';

const isGlyph = (sample: Sample) => !sample.skipped && sample.strokes.length > 0 && sample.prompt.type === 'glyph';

/** A session's em: the median height of its digits, as the writer writes them. */
export function emOf(file: CorpusFile): number {
  const digits = file.samples
    .filter((s) => isGlyph(s) && /^[0-9]$/.test(s.prompt.text ?? ''))
    .map((s) => boxOf(strokesOf(s).flat()).h)
    .sort((a, b) => a - b);
  return digits[digits.length >> 1] ?? 0;
}

/** The line a glyph sample was written on: its box's baseline, the session's em. */
export const lineOf = (sample: Sample, em: number): Line => ({ baseline: sample.box.baseline ?? sample.box.height * 0.7, em });

/** The templates of a `glyphs` session, as `npm run ink:templates` writes them. */
export function glyphTemplatesOf(files: readonly CorpusFile[]): GlyphTemplate[] {
  return files
    .filter((file) => file.script === 'glyphs')
    .flatMap((file) => {
      const em = emOf(file);
      return file.samples.filter(isGlyph).map((s) => templateOf(s.prompt.text ?? '', strokesOf(s), lineOf(s, em)));
    });
}

/** How the glyphs of some sessions read: top-1, top-3, and the confusions of the first reading. */
export interface GlyphReport {
  of: number;
  top1: number;
  top3: number;
  /** `wanted→read`, with how often, most often first. */
  confusions: [string, number][];
  /** ms a glyph. */
  ms: number;
}

/** Each glyph sample of `files` read against `set`. */
export function glyphReport(files: readonly CorpusFile[], set: GlyphSet): GlyphReport {
  let of = 0;
  let top1 = 0;
  let top3 = 0;
  const confusions = new Map<string, number>();
  const samples: [Stroke[], Line, string][] = files.flatMap((file) => {
    const em = emOf(file);
    return file.samples.filter(isGlyph).map((s) => [strokesOf(s), lineOf(s, em), s.prompt.text ?? ''] as [Stroke[], Line, string]);
  });
  const start = performance.now();
  for (const [strokes, line, want] of samples) {
    const read = readGlyph(strokes, line, set, 3);
    of++;
    if (read[0]?.char === want) top1++;
    else {
      const key = `${want}→${read[0]?.char ?? ''}`;
      confusions.set(key, (confusions.get(key) ?? 0) + 1);
    }
    if (read.some((r) => r.char === want)) top3++;
  }
  const ms = samples.length ? (performance.now() - start) / samples.length : 0;
  return { of, top1, top3, confusions: [...confusions].sort((a, b) => b[1] - a[1]), ms };
}

/** How the labels of some sessions read: exactly (the first reading's LaTeX is the prompt's), and among the first five. */
export interface LabelReport {
  of: number;
  exact: number;
  top5: number;
  /** `wanted → read`, for the ones not read exactly. */
  misses: string[];
  /** ms a label. */
  ms: number;
}

/** The kind a label's letter is written at, and the id letter of that kind. */
const KIND_OF_NAME: Record<string, [EditorKind, string]> = {
  R: ['resistor', 'R'],
  C: ['capacitor', 'C'],
  L: ['inductor', 'L'],
  Z: ['impedance', 'Z'],
  U: ['voltageSource', 'V'],
  V: ['voltageSource', 'V'],
  E: ['voltageSource', 'V'],
  I: ['currentSource', 'I'],
  P: ['powerLoad', 'PL'],
  f: ['acVoltageSource', 'V'],
  φ: ['acVoltageSource', 'V'],
};
/** A plain value's kind, by its unit. */
const KIND_OF_UNIT: [RegExp, string][] = [
  [/Hz$|°$/, 'f'],
  [/V$/, 'U'],
  [/A$/, 'I'],
  [/W$/, 'P'],
  [/Ω$/, 'R'],
  [/F$/, 'C'],
  [/H$/, 'L'],
];

/**
 * The drawing a label of the corpus was meant for, as its prompt `text` says, written in `box`:
 * the part it names (`L_6 = 1mH` an inductor L6, `I_R2 = 2A` a resistor R2, `U_9 = 1,5kV` the part
 * numbered 9, `24V` a voltage source, `4+6j` an impedance) under the label, and a part of another
 * kind above it, nearly as near.
 */
export function drawingFor(text: string, box: Box): EditorElement[] {
  const [left, right] = text.includes('=') ? text.split('=').map((t) => t.trim()) : [text.includes('_') ? text.trim() : '', text.trim()];
  const [name, index = ''] = left.split('_');
  let kind: EditorKind;
  let id: string;
  if (index === 'i') [kind, id] = ['voltageSource', 'V1'];
  else if (/^[A-Z]\d$/.test(index)) [kind, id] = [KIND_OF_NAME[index[0]][0], index];
  // A `P` alone names a potentiometer (`P_9`); with a value, the power at the part numbered so.
  else if (name === 'P' && index && !text.includes('=')) [kind, id] = ['potentiometer', `P${index}`];
  else if (name && index && 'UIP'.includes(name)) [kind, id] = ['resistor', `R${index}`];
  else {
    const letter = name || (/[j∠]/.test(right) ? 'Z' : (KIND_OF_UNIT.find(([unit]) => unit.test(right))?.[1] ?? 'R'));
    const [k, prefix] = KIND_OF_NAME[letter];
    [kind, id] = [k, prefix + (index || '1')];
  }
  const other: EditorKind = kind === 'resistor' ? 'capacitor' : 'resistor';
  const x = snap(box.x + box.w / 2);
  return [
    { id, kind, x, y: snap(box.y + box.h + 30), rotation: 0 },
    // An id no index of the corpus (1 to 9) reaches.
    { id: other === 'resistor' ? 'R10' : 'C10', kind: other, x, y: snap(box.y - 40), rotation: 0 },
  ] as EditorElement[];
}

/**
 * Each label sample of `files` read against `set`: without context, or `withPart`, with the context
 * of the drawing it was meant for (`drawingFor`).
 */
export function labelReport(files: readonly CorpusFile[], set: GlyphSet, { withPart = false } = {}): LabelReport {
  const report: LabelReport = { of: 0, exact: 0, top5: 0, misses: [], ms: 0 };
  const start = performance.now();
  for (const file of files)
    for (const sample of file.samples) {
      if (sample.skipped || !sample.strokes.length || sample.prompt.type !== 'label') continue;
      const strokes = strokesOf(sample);
      const box = boxOf(strokes.flat());
      const read = readLabel(strokes, set, withPart ? labelContextOf(box, drawingFor(sample.prompt.text ?? '', box)) : undefined);
      const want = latexOfText(sample.prompt.text ?? '');
      report.of++;
      if (read[0]?.latex === want) report.exact++;
      else report.misses.push(`${sample.prompt.text} → ${read[0]?.text ?? '(none)'}`);
      if (read.slice(0, 5).some((r) => r.latex === want)) report.top5++;
    }
  report.ms = report.of ? (performance.now() - start) / report.of : 0;
  return report;
}
