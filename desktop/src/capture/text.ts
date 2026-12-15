/**
 * Text in the corpus (plans/hand-drawn-circuits.md D2, D7; `design/ink.md` §6): the glyph templates
 * of the template sessions, and how well glyphs are read. Pure, so the tests can print and guard it.
 */

import { readGlyph, templateOf, type GlyphSet, type GlyphTemplate, type Line } from '../ink/glyphs';
import { latexOfText, readLabel } from '../ink/label';
import { boxOf, type Stroke } from '../ink/strokes';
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

/** Each label sample of `files` read against `set`, without context. */
export function labelReport(files: readonly CorpusFile[], set: GlyphSet): LabelReport {
  const report: LabelReport = { of: 0, exact: 0, top5: 0, misses: [], ms: 0 };
  const start = performance.now();
  for (const file of files)
    for (const sample of file.samples) {
      if (sample.skipped || !sample.strokes.length || sample.prompt.type !== 'label') continue;
      const read = readLabel(strokesOf(sample), set);
      const want = latexOfText(sample.prompt.text ?? '');
      report.of++;
      if (read[0]?.latex === want) report.exact++;
      else report.misses.push(`${sample.prompt.text} → ${read[0]?.text ?? '(none)'}`);
      if (read.slice(0, 5).some((r) => r.latex === want)) report.top5++;
    }
  report.ms = report.of ? (performance.now() - start) / report.of : 0;
  return report;
}
