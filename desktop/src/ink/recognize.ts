/**
 * The arbiter (plans/hand-drawn-circuits.md, recogniser layer 6, D6; `design/ink.md` §6.4): whether
 * a cluster is drawn (parts, wires; the caller reads those) or written (a label), or a part drawn and
 * then its label written after it, split by stroke order. Scribbles are read before, stroke by
 * stroke (`scratch.ts`); what neither reads is the caller's note.
 */

import type { GlyphSet } from './glyphs';
import { lineOfStrokes, meanDistance, readLabel, type LabelContext, type LabelReading } from './label';
import { INK_PARAMS, type InkParams } from './params';
import { boxOf, pathLength, type Stroke } from './strokes';
import { readSymbols, type SymbolReading } from './symbols';

/** What a cluster is: strokes `[0, split)` drawn, `[split, n)` the label read; no label, all drawn. */
export interface Arbitration {
  label: LabelReading | null;
  split: number;
}

/** What the caller knows of where the cluster lies. */
export interface ArbiterContext {
  /** What the drawing takes (`labelContextOf`); none: any part may be meant, and none is near. */
  context?: LabelContext;
  zoom?: number;
}

/** The share of the ink of `strokes` in the strokes `used`. */
function inkShare(strokes: readonly Stroke[], used: ReadonlySet<number>): number {
  let all = 0;
  let share = 0;
  strokes.forEach((stroke, i) => {
    const length = pathLength(stroke);
    all += length;
    if (used.has(i)) share += length;
  });
  return all > 0 ? share / all : 0;
}

/**
 * Whether `reading` of `strokes` is a label to take: at least two glyphs; something it means (a
 * name, an unknown, a value with a unit); written at the size of handwriting (an em of at most
 * `labelMaxEm` screen px, no glyph longer than `labelMaxWidth` em: wires are longer); its glyphs
 * near their templates (`labelMaxDistance`,
 * more where it starts with a name that goes to a part).
 */
export function isLabel(reading: LabelReading | undefined, strokes: readonly Stroke[], { context, zoom = 1 }: ArbiterContext, params: InkParams = INK_PARAMS): reading is LabelReading {
  if (!reading || reading.glyphs.length < 2) return false;
  const { name, unknown, value } = reading.parsed;
  if (!name && !unknown && !value?.dimension) return false;
  const { em } = lineOfStrokes(strokes.map((s) => boxOf(s)));
  if (em * zoom > params.labelMaxEm) return false;
  // No glyph longer than a glyph is: a wire read as an `_` or a `−`. An `f` and a `φ` reach above
  // and below the line, a quarter more.
  for (const glyph of reading.glyphs) {
    const box = boxOf(glyph.strokes.flatMap((i) => strokes[i]));
    const tall = glyph.char === 'f' || glyph.char === 'φ' ? 1.25 : 1;
    if (Math.max(box.w, box.h) > tall * params.labelMaxWidth * em) return false;
  }
  // A name that goes to a part of the drawing.
  const near = !!name && !!context?.fits?.(reading.parsed);
  return meanDistance(reading, params) <= params.labelMaxDistance + (near ? params.labelNearPart : 0);
}

/**
 * A cluster read as drawn or written. Written where it reads as a label (`isLabel`) and the parts
 * read in it explain less than `labelCover` of its ink (a `=` reads as a capacitor's plates, a `0` as
 * a terminal, but the rest of the label as nothing). Else, where parts are drawn first and the
 * strokes after one of them (in drawing order) read as such a label, split there.
 */
export function arbitrate(strokes: readonly Stroke[], set: GlyphSet, where: ArbiterContext = {}, params: InkParams = INK_PARAMS): Arbitration {
  const n = strokes.length;
  const drawn: Arbitration = { label: null, split: n };
  if (n < 2) return drawn;
  const { pieces, chosen } = readSymbols(strokes, where.zoom ?? 1, params);
  const strokesOf = (r: SymbolReading) => [...r.pieces, ...r.leadPieces].filter((k): k is number => k !== null).flatMap((k) => pieces[k].strokes);
  /**
   * Whether `part` reads as a label that no part read in it explains: the label, or null. The cheap
   * tests first: the size of handwriting, then the parts, then the label itself.
   */
  const written = (part: readonly Stroke[]): LabelReading | null => {
    if (part.length < 2 || lineOfStrokes(part.map((s) => boxOf(s))).em * (where.zoom ?? 1) > params.labelMaxEm) return null;
    if (part === strokes) {
      if (chosen.length && inkShare(strokes, new Set(chosen.flatMap(strokesOf))) >= params.labelCover) return null;
    } else {
      const own = readSymbols(part, where.zoom ?? 1, params);
      const used = new Set(own.chosen.flatMap((r) => [...r.pieces, ...r.leadPieces].filter((k): k is number => k !== null).flatMap((k) => own.pieces[k].strokes)));
      if (inkShare(part, used) >= params.labelSplitCover) return null;
    }
    const label = readLabel(part, set, where.context, params)[0];
    return isLabel(label, part, where, params) ? label : null;
  };
  const whole = written(strokes);
  if (whole) return { label: whole, split: 0 };
  // Parts, then a label: after the first part in drawing order, then after the second, … the first
  // place where what is left reads as a label (a `=` in it may read as plates, a part of its own).
  const ends = chosen.map((r) => Math.max(...strokesOf(r)) + 1).sort((a, b) => a - b);
  for (let j = 0, split = 0; j < ends.length; j++) {
    if (ends[j] <= split) continue;
    split = ends[j];
    if (split >= n) break;
    const label = written(strokes.slice(split));
    if (label) return { label, split };
  }
  return drawn;
}
