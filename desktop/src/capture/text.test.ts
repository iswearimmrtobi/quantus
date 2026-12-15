import { describe, expect, it } from 'vitest';
import { glyphSet, type GlyphTemplate } from '../ink/glyphs';
import TEMPLATES from '../ink/templates.json';
import type { CorpusFile } from './corpus';
import { glyphReport, glyphTemplatesOf, labelReport } from './text';

const FILES = import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' });
const SPLIT = import.meta.glob<{ templates: string[]; tests: string[] }>('../../../test/ink/split.json', { eager: true, import: 'default' });
const split = Object.values(SPLIT)[0] ?? { templates: [], tests: [] };
const sessions = (names: string[]) => Object.entries(FILES).filter(([path]) => names.some((name) => path.endsWith(`/${name}`))).map(([, file]) => file);

describe.skipIf(!Object.keys(FILES).length)('glyph templates', () => {
  it('are what the template sessions make: run `npm run ink:templates` after changing them', () => {
    expect(glyphTemplatesOf(sessions(split.templates))).toEqual(TEMPLATES);
  });

  it('read the glyphs of the test sessions', () => {
    // D1's spike with the one template session: 80.8 % top-1, 93.3 % top-3; as built 79.8 % and 93.9 %.
    const report = glyphReport(sessions(split.tests), glyphSet(TEMPLATES as GlyphTemplate[]));
    const pct = (n: number) => `${((100 * n) / report.of).toFixed(1)} %`;
    console.log(
      `glyphs of the test split: top-1 ${pct(report.top1)}, top-3 ${pct(report.top3)} of ${report.of}, ${report.ms.toFixed(2)} ms a glyph; ` +
        report.confusions
          .slice(0, 12)
          .map(([k, n]) => `${k} ${n}`)
          .join(', '),
    );
    expect(report.top1 / report.of).toBeGreaterThanOrEqual(0.79);
    expect(report.top3 / report.of).toBeGreaterThanOrEqual(0.93);
  });

  it('read the labels of the test sessions', () => {
    // Without context, as written: 65 of 120 read exactly (james 26, tobifrosch 39), 97 among the first five.
    const set = glyphSet(TEMPLATES as GlyphTemplate[]);
    for (const file of sessions(split.tests).filter((f) => f.script === 'labels')) {
      const report = labelReport([file], set);
      console.log(`labels of ${file.writer}: ${report.exact} of ${report.of} exactly, ${report.top5} among the first five, ${report.ms.toFixed(1)} ms a label; ${report.misses.slice(0, 10).join(', ')}`);
    }
    const all = labelReport(sessions(split.tests), set);
    expect(all.exact).toBeGreaterThanOrEqual(65);
    expect(all.top5).toBeGreaterThanOrEqual(97);
  });
});
