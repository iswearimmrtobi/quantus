import { describe, expect, it } from 'vitest';
import type { CorpusFile } from './corpus';
import { bodyAlone, marksInto, symbolSamples } from './composed';
import { liveInk } from './live';
import type { Stroke } from '../ink/strokes';

// Marks drawn into a part already read (C4d): each recorded box or circle whose marks came last,
// its body read alone at the editor's size, then its marks drawn into the part placed. Counted per
// writer: the parts that became what the sample is, and why the rest did not.

/** Today's count per writer of samples that became their kind; never fewer. */
const GUARD: Record<string, number> = { james: 18, tobifrosch: 19 };

const SESSIONS = Object.values(import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' }));
const WRITERS = SESSIONS.filter((f) => f.script === 'symbols').map((f) => ({ writer: f.writer, samples: symbolSamples(f) }));

describe.skipIf(!WRITERS.length)('marks drawn into a part read', () => {
  it('changes the part into what the sample is', () => {
    const ink = liveInk('electronics');
    const lines: string[] = [];
    for (const { writer, samples } of WRITERS) {
      const tally = new Map<string, number>();
      const count = (key: string) => tally.set(key, (tally.get(key) ?? 0) + 1);
      let right = 0;
      for (const sample of samples) {
        const body = bodyAlone(sample, { x: 400, y: 400 });
        const local = marksInto(sample);
        if (!body || !local) continue;
        const first = ink.read(body, [], { zoom: 1 }).elements.filter((e) => e.kind !== 'wire' && e.kind !== 'ink');
        if (first.length !== 1) {
          count(`${sample.kind}: body read as ${first.map((e) => e.kind).join('+') || 'nothing'}`);
          continue;
        }
        const part = first[0];
        const t0 = Math.max(...body.flat().map((p) => p.t)) + 1500;
        const marks: Stroke[] = local.map((s) => s.map((p) => ({ ...p, x: p.x + part.x, y: p.y + part.y, t: p.t + t0 })));
        const before = ink.read(body, [], { zoom: 1 }).elements;
        const after = ink.read(marks, before, { zoom: 1 }).elements.filter((e) => e.kind !== 'wire' && e.kind !== 'ink');
        const kinds = after.map((e) => e.kind).join('+');
        if (kinds === sample.kind) right++;
        count(`${sample.kind}: ${kinds === sample.kind ? 'right' : `${part.kind} became ${kinds || 'nothing'}`}`);
      }
      lines.push(`${writer}: ${right} right\n  ${[...tally].sort().map(([k, n]) => `${k}: ${n}`).join('\n  ')}`);
      expect(right).toBeGreaterThanOrEqual(GUARD[writer] ?? 0);
    }
    console.log(`marks drawn into a part read:\n${lines.join('\n')}`);
  });
});
