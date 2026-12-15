import { describe, expect, it } from 'vitest';
import { drawableCircuits, symbolSamples } from './composed';
import type { CorpusFile } from './corpus';
import { precision, recall, scribbleReport, shown, symbolReport, wireReport } from './shapes';

// The shape report (C7): precision and recall per class on the test split of `test/ink/split.json`,
// held against the plan's targets, and on the sessions the rules were tuned on and the composed
// circuits (drawn from those), printed and guarded against going back.

const FILES = import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' });
const SPLIT = import.meta.glob<{ templates: string[]; tests: string[] }>('../../../test/ink/split.json', { eager: true, import: 'default' });
const split = Object.values(SPLIT)[0] ?? { templates: [], tests: [] };
const sessions = (names: string[]) => Object.entries(FILES).filter(([path]) => names.some((name) => path.endsWith(`/${name}`))).map(([, file]) => file);
const TESTS = sessions(split.tests);
const TUNED = sessions(split.templates);
const CIRCUITS = drawableCircuits(import.meta.glob('../../../test/circuits/*.json', { eager: true, import: 'default' }));

/** The targets of the plan (Targets): symbol and wire read, scribble's false deletes. */
const TARGET = { symbol: 0.95, wire: 0.98, falseDelete: 0.01 };

/**
 * Today's numbers where the rules were tuned on, never to fall below: symbols 210 of 222 (10 read
 * wrongly), scribbles 3 of 6 (5 false: battery plates drawn back and forth, a box's fill), wires
 * james 423 of 450 (4 wrong), tobifrosch 444 of 450 (7 wrong).
 */
const GUARD = {
  symbol: { recall: 0.945, precision: 0.954 },
  scribble: { recall: 0.5, falseDelete: 0.011 },
  wire: { recall: 0.94, precision: 0.984 },
};

const pct = (x: number) => `${(100 * x).toFixed(1)} %`;

describe.skipIf(!TESTS.length && !TUNED.length)('shape report', () => {
  it('reads symbols, wires and scribbles', () => {
    const lines: string[] = [];
    for (const [name, files] of [['test split', TESTS], ['tuned on', TUNED]] as const) {
      const samples = files.flatMap((f) => f.samples);
      const symbols = symbolReport(samples);
      const scribble = scribbleReport(samples);
      const negatives = samples.filter((s) => !s.skipped && s.prompt.type !== 'circuit' && !(s.prompt.type === 'shape' && s.prompt.text === 'scribble')).length;
      lines.push(`${name} (${files.map((f) => `${f.writer} ${f.script}`).join(', ')}):`);
      lines.push(`  symbol: ${shown(symbols.all)}`);
      for (const [kind, t] of Object.entries(symbols.kinds).sort()) lines.push(`    ${kind}: ${shown(t)}`);
      lines.push(`  scribble: ${shown(scribble)}; false delete ${scribble.wrong} of ${negatives} (${pct(scribble.wrong / (negatives || 1))})`);
      lines.push(`  text read as a part (D6): ${symbols.text.asPart} of ${symbols.text.of}`);
      if (name === 'test split') {
        // Held out: the targets. Only what the split holds is measured.
        if (symbols.all.hit + symbols.all.missed) expect.soft(recall(symbols.all)).toBeGreaterThanOrEqual(TARGET.symbol);
        expect.soft(scribble.wrong / (negatives || 1)).toBeLessThan(TARGET.falseDelete);
      } else {
        expect.soft(recall(symbols.all)).toBeGreaterThanOrEqual(GUARD.symbol.recall);
        expect.soft(precision(symbols.all)).toBeGreaterThanOrEqual(GUARD.symbol.precision);
        expect.soft(recall(scribble)).toBeGreaterThanOrEqual(GUARD.scribble.recall);
        expect.soft(scribble.wrong / (negatives || 1)).toBeLessThan(GUARD.scribble.falseDelete);
      }
    }
    for (const file of TUNED.filter((f) => f.script === 'symbols')) {
      const wires = wireReport(CIRCUITS, symbolSamples(file));
      lines.push(`composed circuits in order, ${file.writer}: wire ${shown(wires)}`);
      expect.soft(recall(wires)).toBeGreaterThanOrEqual(GUARD.wire.recall);
      expect.soft(precision(wires)).toBeGreaterThanOrEqual(GUARD.wire.precision);
    }
    lines.push(`targets: symbol ${pct(TARGET.symbol)}, wire ${pct(TARGET.wire)}, scribble false delete < ${pct(TARGET.falseDelete)}`);
    console.log(`shape report:\n${lines.join('\n')}`);
  });
});
