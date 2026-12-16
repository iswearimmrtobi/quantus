import { describe, expect, it } from 'vitest';
import type { CorpusFile } from './corpus';
import { composedScores, drawableCircuits, symbolSamples } from './composed';
import { isRight, type Score } from './live';

// The circuits of test/circuits/ composed from each writer's recorded symbols (C4c), read as one
// batch, and drawn in order and read batch by batch (C4d); scored, the totals printed per writer
// and guarded.

/** Today's totals per writer and way: parts found, nets matched; never fewer. */
const GUARD: Record<string, Record<'batch' | 'order', { found: number; matched: number }>> = {
  james: { batch: { found: 278, matched: 156 }, order: { found: 278, matched: 156 } },
  tobifrosch: { batch: { found: 276, matched: 149 }, order: { found: 276, matched: 151 } },
};

const FILES = drawableCircuits(import.meta.glob('../../../test/circuits/*.json', { eager: true, import: 'default' }));
const SESSIONS = Object.values(import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' }));
const WRITERS = SESSIONS.filter((f) => f.script === 'symbols').map((f) => ({ writer: f.writer, samples: symbolSamples(f) }));

describe.skipIf(!WRITERS.length)('composed circuits', () => {
  it.each(['batch', 'order'] as const)('reads the circuits drawn from each writer’s symbols (%s)', (way) => {
    const lines: string[] = [];
    const totals: { writer: string; found: number; matched: number }[] = [];
    for (const { writer, samples } of WRITERS) {
      const scores = composedScores(FILES, samples, undefined, way === 'order');
      const sum = (key: keyof Score) => scores.reduce((n, s) => n + s.score[key], 0);
      const open = scores.reduce((n, s) => n + s.open, 0);
      const right = scores.filter((s) => isRight(s.score)).length;
      const how = (kind: string) => scores.reduce((n, s) => n + s.misses.filter((m) => m === kind).length, 0);
      lines.push(`${writer}: ${sum('found')}/${sum('parts')} parts, ${sum('extra')} extra, ${sum('matched')}/${sum('nets')} nets, ${right}/${scores.length} right, ${open} open pins; nets missed: ${how('missing')} a part missing, ${how('split')} split, ${how('merged')} merged`);
      const worst = [...scores].sort((x, y) => x.score.matched / x.score.nets - y.score.matched / y.score.nets).slice(0, 5);
      for (const s of worst) lines.push(`  ${s.name} #${s.seed}: ${s.score.found}/${s.score.parts} parts, ${s.score.extra} extra, ${s.score.matched}/${s.score.nets} nets, ${s.open} open`);
      totals.push({ writer, found: sum('found'), matched: sum('matched') });
    }
    console.log(`composed circuits, ${way === 'order' ? 'in order' : 'one batch'}:\n${lines.join('\n')}`);
    for (const { writer, found, matched } of totals) {
      const guard = GUARD[writer]?.[way];
      if (!guard) continue;
      expect(found).toBeGreaterThanOrEqual(guard.found);
      expect(matched).toBeGreaterThanOrEqual(guard.matched);
    }
    // Corpus-wide: a few seconds, more on a slow machine.
  }, 30_000);
});
