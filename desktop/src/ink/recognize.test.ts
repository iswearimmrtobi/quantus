import { describe, expect, it } from 'vitest';
import { builtInGlyphs } from './glyphs';
import { arbitrate, isLabel } from './recognize';
import type { Stroke } from './strokes';
import { line } from './synthetic';
import { drawnSymbol } from './syntheticSymbols';
import { writtenText } from './syntheticText';
import { readLabel } from './label';

const SET = builtInGlyphs();
/** `strokes` drawn `t0` ms later. */
const later = (strokes: Stroke[], t0: number) => strokes.map((s) => s.map((p) => ({ ...p, t: p.t + t0 })));
const resistor = drawnSymbol('resistor', 'box', { centre: { x: 200, y: 200 }, rotation: 0, scale: 1, seed: 1 });

describe('the arbiter', () => {
  it('takes a label for written', () => {
    const strokes = writtenText('U = 12V', { em: 24 });
    expect(arbitrate(strokes, SET)).toMatchObject({ split: 0, label: { text: 'U = 12V' } });
  });

  it('takes a part for drawn', () => {
    expect(arbitrate(resistor, SET)).toEqual({ label: null, split: resistor.length });
  });

  it('splits a part drawn and its label written after it, though its = reads as plates', () => {
    const label = later(writtenText('R = 2kΩ', { left: 175, baseline: 175, em: 18 }), 5000);
    expect(arbitrate([...resistor, ...label], SET)).toMatchObject({ split: resistor.length, label: { text: 'R = 2kΩ' } });
  });

  it('takes no wire for text: a glyph is no longer than a glyph is', () => {
    const hand = { seed: 3, wobble: 0.3, jitter: 0.1 };
    // Two uprights and a long bar under them, as `φ_8` would read.
    const wires = [line({ x: 0, y: 0 }, { x: 0, y: 110 }, hand), line({ x: -300, y: 130 }, { x: 300, y: 130 }, hand), line({ x: 40, y: 0 }, { x: 40, y: 100 }, hand)];
    expect(arbitrate(wires, SET).label).toBeNull();
  });

  it('takes as a label only what means something, at the size of handwriting', () => {
    const one = writtenText('1', { em: 24 });
    expect(isLabel(readLabel(one, SET)[0], one, {})).toBe(false);
    const big = writtenText('U = 12V', { em: 200 });
    expect(isLabel(readLabel(big, SET)[0], big, {})).toBe(false);
    expect(isLabel(readLabel(big, SET)[0], big, { zoom: 0.25 })).toBe(true);
  });
});
