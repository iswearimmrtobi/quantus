import { describe, expect, it } from 'vitest';
import type { CircuitValue } from '../api';
import { circuitKit, plainValue } from './kit';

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

describe('pasting', () => {
  it('copies a part without its target and unknown: a circuit has one of each', () => {
    const part = { id: 'R1', kind: 'resistor', x: 0, y: 0, rotation: 0, r: '1k\\Omega', target: { quantity: 'voltage', value: '5V' }, unknown: 'r' } as const;
    const copy = circuitKit(['resistor']).pasted({ ...part }, [{ ...part }]);
    expect(copy).toEqual({ id: 'R2', kind: 'resistor', x: 0, y: 0, rotation: 0, r: '1k\\Omega' });
  });
});
