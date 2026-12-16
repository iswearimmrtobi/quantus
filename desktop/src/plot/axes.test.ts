import { describe, expect, it } from 'vitest';
import { logTicks, prefixed, ticks, unprefixed } from './axes';

describe('ticks', () => {
  it('steps by 1, 2 or 5 times a power of ten', () => {
    expect(ticks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(ticks(-1, 1, 4)).toEqual([-1, -0.5, 0, 0.5, 1]);
  });
});

describe('logTicks', () => {
  it('puts 1, 2 and 5 into every decade', () => {
    expect(logTicks(1, 100, 10)).toEqual([
      { value: 1, major: true },
      { value: 2, major: false },
      { value: 5, major: false },
      { value: 10, major: true },
      { value: 20, major: false },
      { value: 50, major: false },
      { value: 100, major: true },
    ]);
  });

  it('keeps the ends of a range off the grid out', () => {
    expect(logTicks(3, 30, 10).map((t) => t.value)).toEqual([5, 10, 20]);
  });

  it('gives exact values below 1', () => {
    expect(logTicks(0.001, 0.01, 10).map((t) => t.value)).toEqual([0.001, 0.002, 0.005, 0.01]);
  });

  it('keeps only the powers of ten when 1-2-5 would crowd', () => {
    expect(logTicks(1, 1e6, 8).map((t) => t.value)).toEqual([1, 10, 100, 1e3, 1e4, 1e5, 1e6]);
    expect(logTicks(1, 1e6, 8).every((t) => t.major)).toBe(true);
  });

  it('skips decades over a very wide range', () => {
    expect(logTicks(1e-6, 1e6, 6).map((t) => t.value)).toEqual([1e-6, 1e-4, 1e-2, 1, 1e2, 1e4, 1e6]);
  });

  it('is empty for a range not above 0', () => {
    expect(logTicks(0, 10, 5)).toEqual([]);
    expect(logTicks(10, 1, 5)).toEqual([]);
  });
});

describe('prefixed', () => {
  it('chooses the prefix by size', () => {
    expect(prefixed(1)).toBe('1');
    expect(prefixed(2000)).toBe('2k');
    expect(prefixed(1.5e6)).toBe('1.5M');
    expect(prefixed(0.1)).toBe('100m');
    expect(prefixed(2e-6)).toBe('2µ');
    expect(prefixed(-50e3)).toBe('-50k');
  });

  it('rounds to the given digits and uses the decimal separator', () => {
    expect(prefixed(1591.549, 4)).toBe('1.592k');
    expect(prefixed(1591.549, 4, ',')).toBe('1,592k');
  });
});

describe('unprefixed', () => {
  it('multiplies out the prefix', () => {
    expect(unprefixed('1.5', 'kHz', 'Hz')).toBe(1500);
    expect(unprefixed('2', 'V', 'V')).toBe(2);
    expect(unprefixed('250', 'mA', 'A')).toBeCloseTo(0.25, 15);
    expect(unprefixed('3', 'µA', 'A')).toBeCloseTo(3e-6, 20);
    expect(unprefixed('3', 'uA', 'A')).toBeCloseTo(3e-6, 20);
  });

  it('is null for another unit or no number', () => {
    expect(unprefixed('1', 'V', 'A')).toBeNull();
    expect(unprefixed('1', 'xV', 'V')).toBeNull();
    expect(unprefixed(null, 'V', 'V')).toBeNull();
    expect(unprefixed('1', null, 'V')).toBeNull();
    expect(unprefixed('', 'V', 'V')).toBeNull();
    expect(unprefixed('abc', 'V', 'V')).toBeNull();
  });
});
