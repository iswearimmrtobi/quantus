import { describe, expect, it } from 'vitest';
import { glyphSet } from './glyphs';
import { latexOfText, lineOfStrokes, readLabel, sizeCostOf } from './label';
import LABELS from '../../../test/ink/scripts/labels.json';
import { writtenText } from './syntheticText';
import { INK_PARAMS as SET_PARAMS } from './params';
import TEMPLATES from './templates.json';

const SET = glyphSet(TEMPLATES);
const EM = 40;
const BASELINE = 200;
const written = (text: string, n = 0) => writtenText(text, { baseline: BASELINE, em: EM, n });

describe('a label', () => {
  it.each(['R_3 = 4,7kΩ', 'U = 12V', 'C_2 = ?', 'R_2', '470µF', 'f = 50Hz', 'φ = −30°', 'U_R2 = 3V', 'R_i = 0.5Ω', '36∠30°', '4+6j', 'P = 20W'])('reads %s', (text) => {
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

  it('makes a letter no part takes dear, and a reading that goes to no part', () => {
    const strokes = written('R_1 = ?');
    const asP = readLabel(strokes, SET, { dimensions: { P: ['power'] } }, { ...SET_PARAMS, labelForeign: 5 });
    expect(asP[0].parsed.name).toBe('P');
    const nowhere = readLabel(strokes, SET, { fits: (label) => label.name !== 'R' }, { ...SET_PARAMS, labelNowhere: 5 });
    expect(nowhere[0].parsed.name).not.toBe('R');
  });

  it('weighs an index by the part it names in the drawing (F5)', () => {
    const prior = (ids: string[]) => readLabel(written('R_1 = ?'), SET, { ids }).find((r) => r.text === 'R_1 = ?')!.prior;
    expect(prior(['R1'])).toBe(0);
    expect(prior(['C1'])).toBeCloseTo(SET_PARAMS.labelIndex / 2);
    expect(prior(['C2'])).toBeCloseTo(SET_PARAMS.labelIndex);
  });

  it('reads no unit that does not fit its name: no one writes U = 10A', () => {
    for (const context of [{}, { dimensions: { U: ['voltage'], I: ['current'] } }]) {
      const read = readLabel(written('U = 10A'), SET, context);
      expect(read.filter((r) => r.parsed.name === 'U' && r.parsed.value?.unit === 'A')).toEqual([]);
    }
    // By its id, a part of the drawing takes all it takes: V1's current.
    expect(readLabel(written('V_1 = 5mA'), SET, { dimensions: { V_1: ['voltage', 'current', 'power', 'resistance'] } })[0]?.text).toBe('V_1 = 5mA');
    // A unit's start may fit where the unit does not: `uH` begins `uHz`.
    expect(readLabel(written('f = 10µH'), SET).filter((r) => r.parsed.name === 'f' && r.parsed.value?.unit === 'H')).toEqual([]);
    // A part's id as an index only after a quantity.
    expect(readLabel(written('I_R1 = 20A'), SET).filter((r) => /^[^UVEIP]_[A-Z]/.test(r.text))).toEqual([]);
  });
});

describe('what no label means (F2)', () => {
  const all = (text: string) => readLabel(written(text), SET).map((r) => r.text);

  it.each(['R = 0,5Ω', 'U = 0V', 'R_i = 0.1Ω', 'φ = −45°', 'U = −5V'])('reads %s still', (text) => {
    expect(all(text)[0]).toBe(text);
  });

  it('reads no number with a leading zero before a digit', () => {
    for (const text of ['R = 470Ω', 'f = 10kHz', '100µF']) expect(all(text).filter((t) => /(^|[^\d,.])0\d/.test(t))).toEqual([]);
  });

  it('reads an index i only after R, a bare number only with a name', () => {
    for (const text of ['R_i = 1Ω', '440Hz', '22µH']) {
      const read = all(text);
      expect(read.filter((t) => /^[^R]_i/.test(t))).toEqual([]);
      expect(read.filter((t) => /^[−\d][\d,.]*$/.test(t))).toEqual([]);
    }
  });

  it('reads no negative resistance, capacitance, inductance or frequency', () => {
    for (const text of ['R_i = 1Ω', 'C = 10nF', 'L = 1mH', 'f = 50Hz']) expect(all(text).filter((t) => /−[\d,.]+(.?Ω|.?F|.?H|.?Hz)$|^[RCLf](_\w+)? = −[\d,.]+$/.test(t))).toEqual([]);
  });
});

describe('the size of a value (F4)', () => {
  it('costs nothing for the values of the sample labels', () => {
    for (const { text } of LABELS.prompts) {
      const value = text.includes('=') ? text.split('=')[1].trim() : text;
      if (value === '?' || /^[A-Za-z]_/.test(value)) continue;
      expect(sizeCostOf(value), text).toBe(0);
    }
  });

  it('costs for what no one writes: far out of range, a zero with a prefix, an angle past 360°, many digits', () => {
    for (const value of ['8MH', '2GV', '0MH', '1nW', '10GHz', '11∠451°', '606W']) expect(sizeCostOf(value), value).toBeGreaterThan(0);
    for (const value of ['10mF', '0V', '4,7kΩ', '1,5kV', '−45°', '470µF']) expect(sizeCostOf(value), value).toBe(0);
    expect(sizeCostOf('8MH')).toBeGreaterThan(sizeCostOf('10GHz')!);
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

