// @ts-expect-error: the app's tsconfig has no Node types; Vitest runs in Node, where this is.
import { cpus } from 'node:os';
import { describe, expect, it } from 'vitest';
import { circuitInk } from '../circuit/ink';
import { circuitKit } from '../circuit/kit';
import type { EditorElement } from '../circuit/model';
import { glyphSet, type GlyphTemplate } from '../ink/glyphs';
import { boxOf } from '../ink/strokes';
import TEMPLATES from '../ink/templates.json';
import { snap } from '../schematic/geometry';
import { strokesOf, type CorpusFile } from './corpus';
import { drawingFor, glyphReport, glyphTemplatesOf, labelReport } from './text';

// The label report (D7): glyphs and labels of the test split of `test/ink/split.json`, held against
// the plan's targets, and guarded at today's numbers where they are missed; the time a label takes
// in the editor.

const FILES = import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' });
const SPLIT = import.meta.glob<{ templates: string[]; tests: string[] }>('../../../test/ink/split.json', { eager: true, import: 'default' });
const split = Object.values(SPLIT)[0] ?? { templates: [], tests: [] };
const sessions = (names: string[]) => Object.entries(FILES).filter(([path]) => names.some((name) => path.endsWith(`/${name}`))).map(([, file]) => file);
const TESTS = sessions(split.tests);
const SET = glyphSet(TEMPLATES as GlyphTemplate[]);

/** The targets of the plan (Targets): glyph top-1, labels read exactly, a batch in the editor, ms. */
const TARGET = { glyph: 0.95, label: 0.9, ms: 30 };
/**
 * Today's numbers on the test split, never to fall below, while the targets are missed: the one
 * template session's glyphs read the other sessions' at 79.8 % top-1 and 93.9 % top-3 (D1's spike:
 * 80.8 % and 93.3 %); without context, 65 of 120 labels read exactly (james 26, tobifrosch 39), 97
 * among the first five; beside the part they were meant for (F1), 71 (31, 40) and 97. With F2's
 * grammar (no `070`, no `P_i`, no bare number, no negative resistance): 68 and 98; at their part 73
 * (32, 41) and 100. With F3's context per part (a unit fits its name, a foreign letter dear, a
 * reading that goes nowhere dearer): 70 and 100; at their part 75 (34, 41) and 101. With F4's
 * sizes (a unit's range, the significant digits): 77 and 104; at their part 82 (36, 46) and 105.
 * With F5's indices weighed by the drawing's ids: at their part 88 and 106.
 */
const GUARD = { glyphTop1: 0.79, glyphTop3: 0.93, labelExact: 77, labelTop5: 104, atPartExact: 88, atPartTop5: 106 };

const pct = (x: number) => `${(100 * x).toFixed(1)} %`;
const meets = (x: number, target: number) => (x >= target ? 'target met' : `target ${pct(target)} missed`);

describe('the drawing a corpus label was meant for', () => {
  const box = { x: 0, y: 0, w: 60, h: 40 };
  it.each([
    ['L_6 = 1mH', 'inductor', 'L6'],
    ['I_R2 = 2A', 'resistor', 'R2'],
    ['U_9 = 1,5kV', 'resistor', 'R9'],
    ['V_3', 'voltageSource', 'V3'],
    ['R_i = 0,5Ω', 'voltageSource', 'V1'],
    ['P = 60kW', 'powerLoad', 'PL1'],
    ['P_9', 'potentiometer', 'P9'],
    ['P_6 = ?', 'resistor', 'R6'],
    ['φ = −30°', 'acVoltageSource', 'V1'],
    ['24V', 'voltageSource', 'V1'],
    ['440Hz', 'acVoltageSource', 'V1'],
    ['4+6j', 'impedance', 'Z1'],
    ['36∠30°', 'impedance', 'Z1'],
  ])('%s: %s %s, and a part of another kind', (text, kind, id) => {
    const [part, other] = drawingFor(text, box);
    expect([part.kind, part.id]).toEqual([kind, id]);
    expect(other.kind).not.toBe(kind);
  });
});

describe.skipIf(!Object.keys(FILES).length)('label report', () => {
  it('builds the templates from the template sessions: run `npm run ink:templates` after changing them', () => {
    expect(glyphTemplatesOf(sessions(split.templates))).toEqual(TEMPLATES);
  });

  it('reads the glyphs of the test split', () => {
    const report = glyphReport(TESTS, SET);
    const [top1, top3] = [report.top1 / report.of, report.top3 / report.of];
    const confusions = report.confusions.slice(0, 12).map(([k, n]) => `${k} ${n}`);
    console.log(`glyphs of the test split: top-1 ${pct(top1)} (${meets(top1, TARGET.glyph)}), top-3 ${pct(top3)} of ${report.of}, ${report.ms.toFixed(2)} ms a glyph; ${confusions.join(', ')}`);
    if (GUARD.glyphTop1 >= TARGET.glyph) expect(top1).toBeGreaterThanOrEqual(TARGET.glyph);
    expect(top1).toBeGreaterThanOrEqual(GUARD.glyphTop1);
    expect(top3).toBeGreaterThanOrEqual(GUARD.glyphTop3);
  });

  it('reads the labels of the test split', () => {
    for (const file of TESTS.filter((f) => f.script === 'labels')) {
      const report = labelReport([file], SET);
      console.log(`labels of ${file.writer}: ${report.exact} of ${report.of} exactly, ${report.top5} among the first five, ${report.ms.toFixed(1)} ms a label; ${report.misses.slice(0, 10).join(', ')}`);
    }
    const all = labelReport(TESTS, SET);
    console.log(`labels of the test split: ${pct(all.exact / all.of)} exactly (${meets(all.exact / all.of, TARGET.label)}), ${pct(all.top5 / all.of)} among the first five`);
    expect(all.exact).toBeGreaterThanOrEqual(GUARD.labelExact);
    expect(all.top5).toBeGreaterThanOrEqual(GUARD.labelTop5);
  });

  it('reads the labels of the test split beside the part they were meant for', () => {
    // Each label beside the part its prompt names, a part of another kind on its other side (F1).
    for (const file of TESTS.filter((f) => f.script === 'labels')) {
      const report = labelReport([file], SET, { withPart: true });
      console.log(`labels of ${file.writer} at their part: ${report.exact} of ${report.of} exactly, ${report.top5} among the first five; ${report.misses.slice(0, 12).join(', ')}`);
    }
    const all = labelReport(TESTS, SET, { withPart: true });
    console.log(`labels of the test split at their part: ${pct(all.exact / all.of)} exactly (${meets(all.exact / all.of, TARGET.label)}), ${pct(all.top5 / all.of)} among the first five`);
    expect(all.exact).toBeGreaterThanOrEqual(GUARD.atPartExact);
    expect(all.top5).toBeGreaterThanOrEqual(GUARD.atPartTop5);
  });

  it('reads a label in the editor within the time of a batch', () => {
    // Each label of the test split written above a resistor, read as the editor reads a batch.
    const ink = circuitInk(circuitKit(['resistor', 'voltageSource', 'currentSource', 'capacitor', 'inductor', 'impedance', 'powerLoad', 'potentiometer', 'acVoltageSource', 'acCurrentSource']));
    const times: number[] = [];
    for (const file of TESTS.filter((f) => f.script === 'labels'))
      for (const sample of file.samples) {
        if (sample.skipped || !sample.strokes.length) continue;
        const strokes = strokesOf(sample);
        const box = boxOf(strokes.flat());
        const drawing: EditorElement[] = [{ id: 'R1', kind: 'resistor', x: snap(box.x + box.w / 2), y: snap(box.y + box.h + 40), rotation: 0 }];
        const start = performance.now();
        ink.read(strokes, drawing, { zoom: 1 });
        times.push(performance.now() - start);
      }
    times.sort((a, b) => a - b);
    const at = (q: number) => times[Math.floor(q * (times.length - 1))];
    const cpu = cpus();
    console.log(`a label in the editor: ${at(0.5).toFixed(1)} ms in the median, ${at(0.9).toFixed(1)} in nine of ten, ${at(1).toFixed(1)} at most (target ${TARGET.ms} ms), on ${cpu[0]?.model ?? 'an unknown CPU'} (${cpu.length} threads)`);
    expect(at(0.5)).toBeLessThan(TARGET.ms);
  });
});
