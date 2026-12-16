import { describe, expect, it } from 'vitest';
import { shownLatex, typedSymbols } from './symbols';

const typed = (text: string) => typedSymbols(text).text;

describe('typedSymbols', () => {
  it('turns ohm after a number into Ω, with its prefix', () => {
    expect(typed('10Ohm')).toBe('10Ω');
    expect(typed('10 ohm')).toBe('10 Ω');
    expect(typed('4{,}7kOhm')).toBe('4{,}7kΩ');
    expect(typed('2 MOhm')).toBe('2 MΩ');
    expect(typed('5uOhm')).toBe('5µΩ');
    expect(typed('5\\,\\Omega')).toBe('5\\,Ω');
    expect(typed('10k\\Omega')).toBe('10kΩ');
  });

  it('leaves Ohm without a number alone', () => {
    expect(typed('Ohm')).toBe('Ohm');
  });

  it('turns u and mu between a number and a unit into micro', () => {
    expect(typed('10uF')).toBe('10µF');
    expect(typed('3muH')).toBe('3µH');
    expect(typed('3\\mu H')).toBe('3µH');
    expect(typed('10u')).toBe('10u');
  });

  it('turns deg after a number into °', () => {
    expect(typed('30deg')).toBe('30°');
    expect(typed('5\\angle 30deg')).toBe('5\\angle 30°');
  });

  it('turns Greek words and commands into letters', () => {
    expect(typed('2pi')).toBe('2π');
    expect(typed('\\varphi_1')).toBe('φ_1');
    expect(typed('phi + \\omega t')).toBe('φ + ωt');
    expect(typed('Delta U')).toBe('Δ U');
  });

  it('leaves Greek names inside words alone', () => {
    expect(typed('pint')).toBe('pint');
    expect(typed('alphabet')).toBe('alphabet');
    expect(typed('\\sin x')).toBe('\\sin x');
  });

  it('waits with a Greek word the caret stands right after', () => {
    expect(typedSymbols('2pi', 3)).toEqual({ text: '2pi', caret: 3 });
    expect(typedSymbols('2pi ', 4)).toEqual({ text: '2π ', caret: 3 });
  });

  it('keeps the caret behind what it was behind', () => {
    expect(typedSymbols('10Ohm', 5)).toEqual({ text: '10Ω', caret: 3 });
    expect(typedSymbols('10Ohm + 2', 2)).toEqual({ text: '10Ω + 2', caret: 2 });
    expect(typedSymbols('10Ohm + 2', 9)).toEqual({ text: '10Ω + 2', caret: 7 });
    expect(typedSymbols('10uF', 4)).toEqual({ text: '10µF', caret: 4 });
  });
});

describe('shownLatex', () => {
  it('sets the symbols as LaTeX commands', () => {
    expect(shownLatex('10Ohm')).toBe('10\\Omega{}');
    expect(shownLatex('10Ω')).toBe('10\\Omega{}');
    expect(shownLatex('4{,}7k\\Omega')).toBe('4{,}7k\\Omega{}');
    expect(shownLatex('10uF')).toBe('10\\mu{}F');
    expect(shownLatex('30°')).toBe('30^\\circ{}');
    expect(shownLatex('2pi')).toBe('2\\pi{}');
  });

  it('leaves other LaTeX as it is', () => {
    expect(shownLatex('3+4j')).toBe('3+4j');
    expect(shownLatex('\\frac{1}{2}\\,\\mathrm{V}')).toBe('\\frac{1}{2}\\,\\mathrm{V}');
  });
});
