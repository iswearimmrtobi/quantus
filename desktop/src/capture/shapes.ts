/**
 * The shape report (plans/hand-drawn-circuits.md C7): precision and recall per class, symbol, wire
 * and scribble, on the recorded sessions and the composed circuits, against the targets of the plan.
 * Pure, so the test prints it and guards it.
 */

import type { EditorElement } from '../circuit/model';
import type { GlyphSet } from '../ink/glyphs';
import { arbitrate } from '../ink/recognize';
import { isScratch } from '../ink/scratch';
import type { Stroke } from '../ink/strokes';
import { readSymbols } from '../ink/symbols';
import type { InkAdapter } from '../schematic/kit';
import { composedInOrder, readInOrder, SEEDS, type NamedCircuit, type SymbolSample } from './composed';
import { strokesOf, type Sample } from './corpus';
import { liveInk, modeOf } from './live';

/** What one class was read as: rightly (`hit`), where it was not (`false`), and missed. */
export interface Tally {
  hit: number;
  wrong: number;
  missed: number;
}

export const TALLY: Tally = { hit: 0, wrong: 0, missed: 0 };
/** Of what was read as the class, the share that was it; 1 when nothing was. */
export const precision = (t: Tally) => (t.hit + t.wrong ? t.hit / (t.hit + t.wrong) : 1);
/** Of what was the class, the share read as it; 1 when nothing was. */
export const recall = (t: Tally) => (t.hit + t.missed ? t.hit / (t.hit + t.missed) : 1);
export const added = (a: Tally, b: Tally): Tally => ({ hit: a.hit + b.hit, wrong: a.wrong + b.wrong, missed: a.missed + b.missed });

const isText = (sample: Sample) => sample.prompt.type === 'glyph' || sample.prompt.type === 'label';

/** The symbols of `samples`: per kind, and all of them; and how many texts read as a part (D6's). */
export interface SymbolReport {
  kinds: Record<string, Tally>;
  all: Tally;
  text: { asPart: number; of: number };
}

/**
 * Each sample read alone (`readSymbols`), its first reading against its prompt: a symbol's kind,
 * none for a shape (a dot, a scribble). Texts are counted apart: telling them from parts is the
 * arbiter's (D6).
 */
export function symbolReport(samples: readonly Sample[]): SymbolReport {
  const kinds: Record<string, Tally> = {};
  const tally = (kind: string) => (kinds[kind] ??= { ...TALLY });
  const text = { asPart: 0, of: 0 };
  for (const sample of samples) {
    if (sample.skipped || sample.prompt.type === 'circuit') continue;
    const got = (readSymbols(strokesOf(sample)).chosen[0]?.kind as string | undefined) ?? null;
    if (isText(sample)) {
      text.of++;
      if (got) text.asPart++;
      continue;
    }
    const want = sample.prompt.type === 'symbol' ? (sample.prompt.kind ?? null) : null;
    if (want && got === want) tally(want).hit++;
    else {
      if (want) tally(want).missed++;
      if (got) tally(got).wrong++;
    }
  }
  return { kinds, all: Object.values(kinds).reduce(added, TALLY), text };
}

/**
 * Scribble: a sample is read as one where one of its strokes is (`isScratch`), the prompt `scribble`
 * against every other sample; `wrong` is what would delete what it is drawn over (an upper bound:
 * the editor deletes only what a scribble covers).
 */
export function scribbleReport(samples: readonly Sample[]): Tally {
  const t = { ...TALLY };
  for (const sample of samples) {
    if (sample.skipped || sample.prompt.type === 'circuit') continue;
    const got = strokesOf(sample).some((stroke) => isScratch(stroke));
    const want = sample.prompt.type === 'shape' && sample.prompt.text === 'scribble';
    if (want && got) t.hit++;
    else if (want) t.missed++;
    else if (got) t.wrong++;
  }
  return t;
}

/**
 * Wires in the composed circuits, drawn in order and read as the editor reads them: a stroke is read
 * as a wire where the cluster it was read in last made or changed a wire; a part's stroke counts
 * against it only where its cluster made wires and no part (the part read as wires). Each circuit of
 * `files` with every seed.
 */
export function wireReport(files: readonly NamedCircuit[], samples: readonly SymbolSample[]): Tally {
  const t = { ...TALLY };
  for (const { elements } of files) {
    for (const seed of SEEDS) {
      const drawn = composedInOrder(elements, samples, seed);
      if (!drawn) continue;
      const ink = liveInk(modeOf(elements));
      /** What each stroke's cluster made, as of the last read of it: whether wires, whether parts. */
      const became = new Map<Stroke, { wire: boolean; part: boolean }>();
      const recording: InkAdapter<EditorElement> = {
        read(batch, before, context) {
          const reading = ink.read(batch, before, context);
          for (const stroke of batch) became.delete(stroke);
          const kinds = new Map(reading.elements.map((e) => [e.id, e.kind]));
          for (const ghost of reading.ghosts) {
            const of = ghost.ids.map((id) => kinds.get(id));
            const made = { wire: of.includes('wire'), part: of.some((k) => k && k !== 'wire' && k !== 'ink') };
            for (const stroke of ghost.strokes) became.set(stroke, made);
          }
          return reading;
        },
        erase: ink.erase,
      };
      readInOrder(drawn, recording);
      const wires = new Set(drawn.wires.map((i) => drawn.strokes[i]));
      for (const stroke of wires) {
        if (became.get(stroke)?.wire) t.hit++;
        else t.missed++;
      }
      for (const [stroke, made] of became) if (!wires.has(stroke) && made.wire && !made.part) t.wrong++;
    }
  }
  return t;
}

/** A tally as `precision / recall (hit, wrong, missed)`, in per cent. */
export const shown = (t: Tally) => `precision ${(100 * precision(t)).toFixed(1)} %, recall ${(100 * recall(t)).toFixed(1)} % (${t.hit} right, ${t.wrong} wrong, ${t.missed} missed)`;

/** Text and parts told apart by the arbiter (D6): labels and lone glyphs read as a part, parts read as text. */
export interface ArbiterReport {
  labels: { asPart: number; of: number };
  glyphs: { asPart: number; of: number };
  parts: { asText: number; of: number };
}

/**
 * Each sample read alone as the editor's arbiter reads it (`arbitrate`, no part near): a label or
 * a glyph is read as a part where it is taken as drawn and a part reads in it; a symbol is read as
 * text where it is taken as written, wholly.
 */
export function arbiterReport(samples: readonly Sample[], set: GlyphSet): ArbiterReport {
  const report: ArbiterReport = { labels: { asPart: 0, of: 0 }, glyphs: { asPart: 0, of: 0 }, parts: { asText: 0, of: 0 } };
  for (const sample of samples) {
    if (sample.skipped || !sample.strokes.length || sample.prompt.type === 'circuit' || sample.prompt.type === 'shape') continue;
    const strokes = strokesOf(sample);
    const { label, split } = arbitrate(strokes, set);
    if (sample.prompt.type === 'symbol') {
      report.parts.of++;
      if (label && split === 0) report.parts.asText++;
      continue;
    }
    const tally = sample.prompt.type === 'label' ? report.labels : report.glyphs;
    tally.of++;
    if (!(label && split === 0) && readSymbols(strokes).chosen.length) tally.asPart++;
  }
  return report;
}

