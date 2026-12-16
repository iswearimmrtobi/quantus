import { describe, expect, it } from 'vitest';
import { featuresOf, glyphSet, readGlyph, strokesOfTemplate, templateOf, TEMPLATE_LINE, type Line } from './glyphs';
import type { Stroke } from './strokes';
import TEMPLATES from './templates.json';

/** A stroke through `xy`, 10 ms a point. */
const stroke = (...xy: [number, number][]): Stroke => xy.map(([x, y], i) => ({ x, y, t: 10 * i, p: 0.5 }));
const line: Line = { baseline: 100, em: 40 };

/** A few glyphs drawn on `line`: a vertical bar, a dash at mid height, a dash on the baseline, an O. */
const bar = [stroke([10, 60], [10, 100])];
const minus = [stroke([0, 80], [24, 80])];
const under = [stroke([0, 101], [24, 101])];
const circle = [stroke(...Array.from({ length: 25 }, (_, i): [number, number] => [20 + 14 * Math.cos((i / 24) * 2 * Math.PI), 80 + 20 * Math.sin((i / 24) * 2 * Math.PI)]))];

const SET = glyphSet([templateOf('1', bar, line), templateOf('−', minus, line), templateOf('_', under, line), templateOf('0', circle, line)]);

describe('templates', () => {
  it('keep a glyph in hundredths of an em, from its left edge and the baseline', () => {
    const t = templateOf('1', bar, line);
    expect(t.c).toBe('1');
    expect(t.s[0].slice(0, 2)).toEqual([0, -100]);
    expect(t.s[0].slice(-2)).toEqual([0, 0]);
    // Resampled every 0.04 em: 25 steps over one em.
    expect(t.s[0]).toHaveLength(2 * 26);
    expect(strokesOfTemplate(t)[0][0]).toMatchObject({ x: 0, y: -1 });
  });

  it('describe a glyph the same wherever and however big it is written', () => {
    const a = featuresOf(circle, line);
    const moved = featuresOf(
      circle.map((s) => s.map((p) => ({ ...p, x: 2 * p.x + 300, y: 2 * (p.y - 100) + 500 }))),
      { baseline: 500, em: 80 },
    );
    expect(Array.from(moved.map).map((v) => v.toFixed(6))).toEqual(Array.from(a.map).map((v) => v.toFixed(6)));
    expect(moved.context.map((v) => v.toFixed(6))).toEqual(a.context.map((v) => v.toFixed(6)));
    const template = featuresOf(strokesOfTemplate(templateOf('0', circle, line)), TEMPLATE_LINE);
    expect(template.context[0]).toBeCloseTo(a.context[0], 1);
  });
});

describe('reading a glyph', () => {
  it('gives every character once, nearest first', () => {
    const read = readGlyph(bar, line, SET);
    expect(read.map((r) => r.char).sort()).toEqual(['0', '1', '_', '−']);
    expect(read[0].char).toBe('1');
    expect(read.every((r, i) => i === 0 || r.distance >= read[i - 1].distance)).toBe(true);
    expect(readGlyph(bar, line, SET, 2)).toHaveLength(2);
  });

  it('tells a minus from an underscore by where it sits on the line', () => {
    expect(readGlyph([stroke([200, 78], [222, 79])], line, SET)[0].char).toBe('−');
    expect(readGlyph([stroke([200, 99], [222, 100])], line, SET)[0].char).toBe('_');
  });

  it('reads a written glyph with personal templates added', () => {
    // A slanted bar with a flag, as some write the 1: the built-in templates of the corpus.
    const one = [stroke([300, 72], [310, 60], [310, 100])];
    const builtIn = glyphSet(TEMPLATES);
    expect(builtIn.chars).toHaveLength(49);
    const mine = glyphSet(TEMPLATES, [templateOf('Ω', one, line)]);
    expect(mine.entries.at(-1)?.personal).toBe(true);
    expect(readGlyph(one, line, mine)[0].char).toBe('Ω');
  });
});
