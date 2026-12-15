import { describe, expect, it } from 'vitest';
import { glyphSet, strokesOfTemplate, type GlyphTemplate } from './glyphs';
import { latexOfText, lineOfStrokes, readLabel } from './label';
import { boxOf, type Stroke } from './strokes';
import TEMPLATES from './templates.json';

const SET = glyphSet(TEMPLATES);
const EM = 40;
const BASELINE = 200;

/** `text` written with the templates' glyphs (the `n`th of each): the index after `_` smaller and lower. */
function written(text: string, n = 0): Stroke[] {
  const strokes: Stroke[] = [];
  let x = 50;
  let sub = false;
  for (const char of text) {
    if (char === ' ') {
      sub = false;
      continue;
    }
    if (char === '_') {
      sub = true;
      continue;
    }
    const templates = (TEMPLATES as GlyphTemplate[]).filter((t) => t.c === char);
    const template = templates[n % templates.length];
    const em = sub ? 0.6 * EM : EM;
    const baseline = sub ? BASELINE + 0.3 * EM : BASELINE;
    const glyph = strokesOfTemplate(template).map((s) => s.map((p) => ({ ...p, x: x + p.x * em, y: baseline + p.y * em })));
    strokes.push(...glyph);
    x = boxOf(glyph.flat()).x + boxOf(glyph.flat()).w + 0.3 * EM;
  }
  return strokes;
}

describe('a label', () => {
  it.each(['R_3 = 4,7kΩ', 'U = 12V', 'V_1 = 5mA', 'C_2 = ?', 'R_2', '470µF', 'f = 50Hz', 'φ = −30°', 'U_R2 = 3V', 'R_i = 0.5Ω', '36∠30°', '4+6j', 'P = 20W'])('reads %s', (text) => {
    expect(readLabel(written(text), SET)[0]?.text).toBe(text);
  });

  it('reads what it means', () => {
    expect(readLabel(written('R_3 = 4,7kΩ'), SET)[0]).toMatchObject({
      latex: 'R_{3}=4{,}7k\\Omega',
      parsed: { name: 'R', index: '3', value: { latex: '4{,}7k\\Omega', unit: 'Ω', dimension: 'resistance' } },
    });
    expect(readLabel(written('C_2 = ?'), SET)[0].parsed).toEqual({ name: 'C', index: '2', unknown: true });
    expect(readLabel(written('R_2'), SET)[0].parsed).toEqual({ name: 'R', index: '2' });
    expect(readLabel(written('470µF'), SET)[0].parsed).toEqual({ value: { latex: '470\\mu F', unit: 'F', dimension: 'capacitance' } });
    expect(readLabel(written('36∠30°'), SET)[0].parsed.value).toEqual({ latex: '36\\angle 30°', dimension: 'impedance' });
    expect(readLabel(written('φ = −30°'), SET)[0].parsed.value).toEqual({ latex: '-30°', unit: '°', dimension: 'angle' });
  });

  it('keeps every glyph with its strokes, and the index as a subscript', () => {
    const strokes = written('U_1 = 9V');
    const read = readLabel(strokes, SET)[0];
    expect(read.glyphs.map((g) => g.char).join('')).toBe('U1=9V');
    expect(read.glyphs.map((g) => g.sub)).toEqual([false, true, false, false, false]);
    expect(read.glyphs.flatMap((g) => g.strokes).sort((a, b) => a - b)).toEqual(strokes.map((_, i) => i));
  });

  it('finds its line from its tall strokes', () => {
    // R, a subscript 3, =, 4, a comma, 7: tall strokes on the line at 200, an em of 40.
    const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
    const boxes = [box(0, 160, 4, 40), box(2, 158, 24, 24), box(30, 184, 14, 24), box(60, 175, 20, 1), box(60, 185, 20, 1), box(90, 162, 24, 38), box(120, 196, 3, 8), box(130, 160, 22, 41)];
    expect(lineOfStrokes(boxes)).toEqual({ baseline: 200, em: 40 });
  });

  it('lists other readings after the first, and none for no strokes', () => {
    const read = readLabel(written('U = 12V'), SET);
    expect(read.length).toBeGreaterThan(1);
    expect(new Set(read.map((r) => r.latex)).size).toBe(read.length);
    expect(read.every((r, i) => i === 0 || r.cost >= read[i - 1].cost)).toBe(true);
    expect(readLabel([], SET)).toEqual([]);
  });

  it('prefers the letters and units the caller expects', () => {
    const strokes = written('R_1 = ?');
    const asP = readLabel(strokes, SET, { letters: ['P'] }, { ...SET_PARAMS, labelContext: 5 });
    expect(asP[0].parsed.name).toBe('P');
  });
});

describe('a prompt as LaTeX', () => {
  it.each([
    ['R_3 = 4,7kΩ', 'R_{3}=4{,}7k\\Omega'],
    ['R_1 = ?', 'R_{1}=?'],
    ['L_3', 'L_{3}'],
    ['440Hz', '440Hz'],
    ['470uF', '470\\mu F'],
    ['φ = −45°', '\\varphi=-45°'],
    ['Z_6 = 11∠45°', 'Z_{6}=11\\angle 45°'],
    ['4+6j', '4+6j'],
    ['U_R7 = 12mV', 'U_{R7}=12mV'],
  ])('%s', (text, latex) => {
    expect(latexOfText(text)).toBe(latex);
  });
});

import { INK_PARAMS as SET_PARAMS } from './params';
