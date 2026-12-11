import { describe, expect, it } from 'vitest';
import { fromFile, isIdealWire, type EditorElement } from '../circuit/model';
import type { CorpusFile } from './corpus';
import { composed, symbolSamples, type SymbolSample } from './composed';
import { isRight, liveInk, modeOf, netDiff, scored, type Score } from './live';

// The circuits of test/circuits/ composed from each writer's recorded symbols (C4c), read as one
// batch and scored; the totals are printed per writer and guarded.

/** Today's totals per writer: parts found, nets matched; never fewer. */
const GUARD: Record<string, { found: number; matched: number }> = {
  james: { found: 274, matched: 141 },
  tobifrosch: { found: 269, matched: 139 },
};

// Wires with a resistance are drawn by no pen yet (their labels are Later).
const FILES = Object.entries(import.meta.glob('../../../test/circuits/*.json', { eager: true, import: 'default' }))
  .map(([path, file]) => ({ name: path.replace(/^.*\/(.*)\.json$/, '$1'), elements: fromFile(file) }))
  .filter(({ elements }) => elements.every((e) => e.kind !== 'wire' || isIdealWire(e)));
const SESSIONS = Object.values(import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' }));
const WRITERS = SESSIONS.filter((f) => f.script === 'symbols').map((f) => ({ writer: f.writer, samples: symbolSamples(f) }));
export const SEEDS = [1, 2, 3];

/** Every circuit of every seed composed from `samples` and scored. */
export function composedScores(samples: readonly SymbolSample[], read = (target: readonly EditorElement[], strokes: ReturnType<typeof composed>) => liveInk(modeOf(target)).read(strokes!, [], { zoom: 1 }).elements) {
  const scores: { name: string; seed: number; score: Score; open: number; misses: string[] }[] = [];
  for (const { name, elements } of FILES) {
    for (const seed of SEEDS) {
      const strokes = composed(elements, samples, seed);
      if (!strokes) continue;
      const got = read(elements, strokes);
      const diff = netDiff(got, elements);
      scores.push({ name, seed, score: scored(got, elements), open: diff.open.length, misses: diff.misses.map((m) => m.how) });
    }
  }
  return scores;
}

describe.skipIf(!WRITERS.length)('composed circuits', () => {
  it('reads the circuits drawn from each writer’s symbols', () => {
    const lines: string[] = [];
    const totals: { writer: string; found: number; matched: number }[] = [];
    for (const { writer, samples } of WRITERS) {
      const scores = composedScores(samples);
      const sum = (key: keyof Score) => scores.reduce((n, s) => n + s.score[key], 0);
      const open = scores.reduce((n, s) => n + s.open, 0);
      const right = scores.filter((s) => isRight(s.score)).length;
      const how = (kind: string) => scores.reduce((n, s) => n + s.misses.filter((m) => m === kind).length, 0);
      lines.push(`${writer}: ${sum('found')}/${sum('parts')} parts, ${sum('extra')} extra, ${sum('matched')}/${sum('nets')} nets, ${right}/${scores.length} right, ${open} open pins; nets missed: ${how('missing')} a part missing, ${how('split')} split, ${how('merged')} merged`);
      const worst = [...scores].sort((x, y) => x.score.matched / x.score.nets - y.score.matched / y.score.nets).slice(0, 5);
      for (const s of worst) lines.push(`  ${s.name} #${s.seed}: ${s.score.found}/${s.score.parts} parts, ${s.score.extra} extra, ${s.score.matched}/${s.score.nets} nets, ${s.open} open`);
      totals.push({ writer, found: sum('found'), matched: sum('matched') });
    }
    console.log(`composed circuits:\n${lines.join('\n')}`);
    for (const { writer, found, matched } of totals) {
      const guard = GUARD[writer];
      if (!guard) continue;
      expect(found).toBeGreaterThanOrEqual(guard.found);
      expect(matched).toBeGreaterThanOrEqual(guard.matched);
    }
  });
});
