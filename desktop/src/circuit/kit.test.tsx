import { describe, expect, it } from 'vitest';
import type { CircuitValue } from '../api';
import { plainValue } from './kit';

const value = (result: string | null, more: Partial<CircuitValue> = {}): CircuitValue => ({
  status: result === null ? 'unknown' : 'known',
  result,
  value: null,
  unit: null,
  source: null,
  text: null,
  ...more,
});

describe('plain values', () => {
  it('writes a DC value as it is', () => {
    expect(plainValue('U', value('5\\,\\mathrm{V}'))).toBe('U = 5 V');
  });

  it('writes a phasor as magnitude ∠ phase', () => {
    expect(plainValue('U', value('162{,}6\\,\\mathrm{V}', { phase: '-45^{\\circ}' }))).toBe('U = 162,6 V ∠ -45°');
  });

  it('writes an RMS total with its subscript after the label', () => {
    expect(plainValue('U', value('5\\,\\mathrm{V}'), 'rms')).toBe('U_rms = 5 V');
  });

  it('writes an unknown value as a question mark, without a phase', () => {
    expect(plainValue('I', value(null, { phase: '0^{\\circ}' }))).toBe('I = ?');
  });
});
