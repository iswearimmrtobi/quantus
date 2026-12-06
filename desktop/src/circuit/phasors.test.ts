import { describe, expect, it } from 'vitest';
import type { CircuitResponse, CircuitValue } from '../api';
import type { EditorElement, EditorKind } from './model';
import { circuitPhasors, oneHarmonic, partPhasors, phasorOf } from './phasors';

type ElementResult = CircuitResponse['elements'][number];

const known = (value: string, unit: string, phaseValue?: string): CircuitValue => ({
  status: 'known',
  result: `${value}\\,\\mathrm{${unit}}`,
  value,
  unit,
  source: null,
  text: null,
  phaseValue,
});
const result = (id: string, voltage: CircuitValue, current: CircuitValue): ElementResult => ({ id, voltage, current, power: known('0', 'W'), resistance: null, notes: [] });
const part = (id: string, kind: EditorKind): EditorElement => ({ id, kind, x: 0, y: 0, rotation: 0 }) as EditorElement;

describe('phasorOf', () => {
  it('takes the magnitude in the base unit and the phase in degrees', () => {
    expect(phasorOf(known('250', 'mV', '-45'), 'voltage', 'U')).toEqual({ label: 'U', magnitude: 0.25, degrees: -45, kind: 'voltage' });
    expect(phasorOf(known('2', 'A', '90'), 'current', 'I')?.magnitude).toBe(2);
  });

  it('leaves out what has no phase or no known magnitude', () => {
    expect(phasorOf(known('5', 'V'), 'voltage', 'U')).toBeNull();
    expect(phasorOf(known('0', 'V', '0'), 'voltage', 'U')).toBeNull();
    expect(phasorOf({ ...known('50', '%', '0'), status: 'relative' }, 'voltage', 'U')).toBeNull();
    expect(phasorOf(known('5', 'A', '0'), 'voltage', 'U')).toBeNull();
    expect(phasorOf(undefined, 'voltage', 'U')).toBeNull();
  });
});

describe('oneHarmonic', () => {
  it('is true for one frequency above 0 Hz only', () => {
    const response = (frequencies?: CircuitValue[]) => ({ nodes: [], elements: [], reverse: null, frequencies });
    expect(oneHarmonic(response([known('50', 'Hz')]))).toBe(true);
    expect(oneHarmonic(response([known('0', 'Hz'), known('50', 'Hz')]))).toBe(false);
    expect(oneHarmonic(response([known('0', 'Hz')]))).toBe(false);
    expect(oneHarmonic(response())).toBe(false);
    expect(oneHarmonic(null)).toBe(false);
  });
});

describe('partPhasors', () => {
  it('gives U and I of a part, labelled with its id', () => {
    const phasors = partPhasors(result('C1', known('7.07', 'V', '-45'), known('7.07', 'mA', '45')));
    expect(phasors.map((p) => [p.label, p.kind, p.degrees])).toEqual([
      ['U_{\\text{C1}}', 'voltage', -45],
      ['I_{\\text{C1}}', 'current', 45],
    ]);
  });
});

describe('circuitPhasors', () => {
  const elements = [part('V1', 'acVoltageSource'), part('R1', 'resistor'), part('W1', 'wire'), part('C1', 'capacitor'), part('GND', 'ground')];
  const results = [
    result('V1', known('10', 'V', '0'), known('7', 'mA', '45')),
    result('R1', known('7.07', 'V', '45'), known('7', 'mA', '45')),
    result('W1', known('0', 'V'), known('7', 'mA', '45')),
    result('C1', known('7.07', 'V', '-45'), known('7', 'mA', '45')),
  ];

  it('gives the voltage of every part in drawing order, the sources fixed, without the ones of 0 V', () => {
    expect(circuitPhasors(elements, results).map((p) => [p.label, p.fixed])).toEqual([
      ['U_{\\text{V1}}', true],
      ['U_{\\text{R1}}', false],
      ['U_{\\text{C1}}', false],
    ]);
  });

  it('keeps only the chosen parts when some are', () => {
    expect(circuitPhasors(elements, results, ['C1', 'GND']).map((p) => p.label)).toEqual(['U_{\\text{C1}}']);
  });
});
