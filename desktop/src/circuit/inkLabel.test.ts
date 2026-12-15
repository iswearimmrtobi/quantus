import { describe, expect, it } from 'vitest';
import type { ParsedLabel } from '../ink/label';
import UNITS from '../ink/units.json';
import type { Rect } from '../schematic/geometry';
import { appliedLabel, labelContextOf, type LabelOptions } from './inkLabel';
import { body, FIELDS, INK_FIELDS, type EditorElement, type EditorKind } from './model';

const part = (id: string, kind: EditorKind, x: number, y: number, rotation = 0, rest: Partial<EditorElement> = {}): EditorElement => ({ id, kind, x, y, rotation, ...rest });

/** A source on the left, two resistors in a row, a potentiometer and a power load below. */
const CIRCUIT: EditorElement[] = [
  part('V1', 'voltageSource', 0, 0, 1),
  part('R1', 'resistor', 200, 0),
  part('R2', 'resistor', 400, 0, 0, { target: { quantity: 'current', value: '1mA' } }),
  part('P1', 'potentiometer', 200, 300),
  part('PL1', 'powerLoad', 400, 300),
];
const at = (id: string): EditorElement => CIRCUIT.find((e) => e.id === id)!;
/** A label's box written just above a part's body. */
const above = (id: string): Rect => {
  const b = body(at(id));
  return { x: b.x + b.w / 2 - 15, y: b.y - 30, w: 30, h: 20 };
};
const FAR: Rect = { x: 1000, y: 1000, w: 30, h: 20 };
const ELECTRONICS: LabelOptions = { targets: true };
const KIRCHHOFF: LabelOptions = { targets: false };

const value = (latex: string, dimension?: string, unit?: string) => ({ latex, ...(unit && { unit }), ...(dimension && { dimension }) });
const V = (latex: string) => value(latex, 'voltage', 'V');
const OHM = (latex: string) => value(latex, 'resistance', 'Ω');

/** The fields that differ between the circuit and what the label made of it, per part. */
function changes(next: EditorElement[]): Record<string, Partial<EditorElement> | 'gone' | 'new'> {
  const out: Record<string, Partial<EditorElement> | 'gone' | 'new'> = {};
  for (const before of CIRCUIT) {
    const after = next.find((e) => e.id === before.id);
    if (!after) {
      out[before.id] = 'gone';
      continue;
    }
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof EditorElement>;
    const diff: Record<string, unknown> = {};
    for (const key of keys) if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) diff[key] = after[key];
    if (Object.keys(diff).length) out[before.id] = diff as Partial<EditorElement>;
  }
  for (const e of next) if (!CIRCUIT.some((b) => b.id === e.id)) out[e.id] = 'new';
  return out;
}

describe('a label applied', () => {
  // [what is written, where, the mode, what changes]
  const table: [string, ParsedLabel, Rect, LabelOptions, ReturnType<typeof changes> | string][] = [
    ['U = 12V at a source sets its U', { name: 'U', value: V('12V') }, above('V1'), ELECTRONICS, { V1: { u: '12V' } }],
    ['E = 9V too', { name: 'E', value: V('9V') }, above('V1'), ELECTRONICS, { V1: { u: '9V' } }],
    ['R = 4,7kΩ at a resistor sets its R', { name: 'R', value: OHM('4{,}7k\\Omega') }, above('R1'), ELECTRONICS, { R1: { r: '4{,}7k\\Omega' } }],
    ['R_i = 0,5Ω at a source its internal resistance', { name: 'R', index: 'i', value: OHM('0{,}5\\Omega') }, above('V1'), ELECTRONICS, { V1: { internalResistance: '0{,}5\\Omega' } }],
    ['12V alone at a source, by its dimension', { value: V('12V') }, above('V1'), ELECTRONICS, { V1: { u: '12V' } }],
    ['0,5Ω alone at a source: its internal resistance', { value: OHM('0{,}5\\Omega') }, above('V1'), ELECTRONICS, { V1: { internalResistance: '0{,}5\\Omega' } }],
    [
      'U = 5V at a resistor is a target, the other one cleared',
      { name: 'U', value: V('5V') },
      above('R1'),
      ELECTRONICS,
      { R1: { target: { quantity: 'voltage', value: '5V' } }, R2: { target: undefined } },
    ],
    ['5V alone at a resistor too', { value: V('5V') }, above('R1'), ELECTRONICS, { R1: { target: { quantity: 'voltage', value: '5V' } }, R2: { target: undefined } }],
    ['R = ? marks the unknown', { name: 'R', unknown: true }, above('R1'), ELECTRONICS, { R1: { unknown: 'r' } }],
    ['I = ? shows the current', { name: 'I', unknown: true }, above('R1'), ELECTRONICS, { R1: { shownAlso: ['current'] } }],
    ['P = 20W at a power load sets its P', { name: 'P', value: value('20W', 'power', 'W') }, above('PL1'), ELECTRONICS, { PL1: { p: '20W' } }],
    ['R_3 alone renames the resistor', { name: 'R', index: '3' }, above('R1'), ELECTRONICS, { R1: 'gone', R3: 'new' }],
    ['R_2 = 1kΩ far off goes to R2', { name: 'R', index: '2', value: OHM('1k\\Omega') }, FAR, ELECTRONICS, { R2: { r: '1k\\Omega' } }],
    ['V_1 = 12V far off goes to V1', { name: 'V', index: '1', value: V('12V') }, FAR, ELECTRONICS, { V1: { u: '12V' } }],
    ['U_2 = 3V: the part whose id ends in 2', { name: 'U', index: '2', value: V('3V') }, FAR, ELECTRONICS, { R2: { target: { quantity: 'voltage', value: '3V' } } }],
    [
      'I_R1 = 2mA: the part the index names',
      { name: 'I', index: 'R1', value: value('2mA', 'current', 'A') },
      FAR,
      ELECTRONICS,
      { R1: { target: { quantity: 'current', value: '2mA' } }, R2: { target: undefined } },
    ],
    ['P_1 = 5W at potentiometer P1 is a power target', { name: 'P', index: '1', value: value('5W', 'power', 'W') }, FAR, ELECTRONICS, { P1: { target: { quantity: 'power', value: '5W' } }, R2: { target: undefined } }],
    ['R_5 = 1kΩ with no R5: the resistor near it takes the name', { name: 'R', index: '5', value: OHM('1k\\Omega') }, above('R1'), ELECTRONICS, { R1: 'gone', R5: 'new' }],
    ['R = 1kΩ far from every part', { name: 'R', value: OHM('1k\\Omega') }, FAR, ELECTRONICS, 'ink.whichPart'],
    ['R = 12V fits no part', { name: 'R', value: V('12V') }, above('R1'), ELECTRONICS, 'ink.whichPart'],
    ['U_7 = 3V: no part ends in 7', { name: 'U', index: '7', value: V('3V') }, FAR, ELECTRONICS, 'ink.whichPart'],
    ['Kirchhoff: U = 12V at a source still sets it', { name: 'U', value: V('12V') }, above('V1'), KIRCHHOFF, { V1: { u: '12V' } }],
    ['Kirchhoff: U = 5V at a resistor is no target', { name: 'U', value: V('5V') }, above('R1'), KIRCHHOFF, 'ink.noTargets'],
    ['Kirchhoff: R = ? neither', { name: 'R', unknown: true }, above('R1'), KIRCHHOFF, 'ink.noTargets'],
    ['Kirchhoff: I = ? shows the current', { name: 'I', unknown: true }, above('R1'), KIRCHHOFF, { R1: { shownAlso: ['current'] } }],
  ];

  it.each(table)('%s', (_, label, box, options, expected) => {
    const applied = appliedLabel(label, box, CIRCUIT, options);
    if (typeof expected === 'string') expect(applied).toEqual({ flash: expected });
    else {
      expect('flash' in applied ? applied.flash : changes(applied.elements)).toEqual(expected);
    }
  });

  it('keeps the value given, names the part it went to, and the new name', () => {
    const r5 = appliedLabel({ name: 'R', index: '5', value: OHM('1k\\Omega') }, above('R1'), CIRCUIT, ELECTRONICS);
    expect(r5).toMatchObject({ ids: ['R5'], renamed: { from: 'R1', to: 'R5' } });
    expect('elements' in r5 && r5.elements.find((e) => e.id === 'R5')).toMatchObject({ kind: 'resistor', r: '1k\\Omega' });
    // A value written into the field solved for makes it known again; the unknown's value goes.
    const marked = CIRCUIT.map((e) => (e.id === 'R1' ? { ...e, r: '1k\\Omega', unknown: 'r' } : e));
    const known = appliedLabel({ name: 'R', value: OHM('2k\\Omega') }, above('R1'), marked, ELECTRONICS);
    expect('elements' in known && known.elements.find((e) => e.id === 'R1')).not.toHaveProperty('unknown');
    const unknown = appliedLabel({ name: 'R', unknown: true }, above('R1'), marked, ELECTRONICS);
    expect('elements' in unknown && unknown.elements.find((e) => e.id === 'R1')).not.toHaveProperty('r');
  });

  it('asks which part where two are as near', () => {
    const pair = [part('R1', 'resistor', 200, 0), part('R2', 'resistor', 300, 0)];
    expect(appliedLabel({ name: 'R', value: OHM('1k\\Omega') }, { x: 240, y: -10, w: 20, h: 20 }, pair, ELECTRONICS)).toEqual({ flash: 'ink.whichPart' });
  });
});

describe('the fields ink writes', () => {
  it('are fields of their kind', () => {
    for (const [kind, fields] of Object.entries(INK_FIELDS)) {
      for (const field of fields) expect(FIELDS[kind as EditorKind].map((f) => f.key), `${kind} ${field.key}`).toContain(field.key);
    }
  });

  it('give the context of a label: per name, the dimensions of the parts near it', () => {
    const { dimensions } = labelContextOf(above('V1'), CIRCUIT);
    expect(dimensions).toMatchObject({ U: ['voltage'], E: ['voltage'], R_i: ['resistance'], I: ['current'], P: ['power'] });
    expect(dimensions?.['']).toEqual(expect.arrayContaining(['voltage', 'resistance', 'current', 'power']));
    expect(dimensions?.C).toBeUndefined();
    // By an index, any part of the drawing, by what the name takes there: R2's resistance, the power at PL1.
    expect(dimensions?.['R#']).toEqual(['resistance']);
    expect(dimensions?.['P#']).toEqual(['power']);
    const far = labelContextOf(FAR, CIRCUIT).dimensions ?? {};
    // Far off, only what an index reaches: `R#`, and each id as a name (`R_1`).
    expect(Object.keys(far).filter((k) => !/#$|_\d+$/.test(k))).toEqual([]);
    expect(far.V_1).toEqual(expect.arrayContaining(['voltage', 'resistance', 'current', 'power']));
  });

  it('let through what applies at a part, and nothing else (F3)', () => {
    const unitOf = Object.fromEntries(Object.entries(UNITS.units).map(([unit, info]) => [info.dimension, unit]));
    const dimensions = [...Object.keys(unitOf), 'impedance'];
    for (const kind of Object.keys(INK_FIELDS) as EditorKind[]) {
      const drawing = [part('X1', kind, 0, 0)];
      const box = { x: -15, y: -50, w: 30, h: 20 };
      const context = labelContextOf(box, drawing);
      const names = ['', ...new Set([...INK_FIELDS[kind].flatMap((f) => f.names), 'U', 'V', 'E', 'I', 'P', 'R', 'C', 'L', 'Z', 'f', 'φ'])];
      for (const name of names)
        for (const dimension of dimensions) {
          const [letter, index] = name.split('_');
          const label: ParsedLabel = { ...(letter && { name: letter }), ...(index && { index }), value: value('1', dimension, unitOf[dimension]) };
          const read = !!context.dimensions?.[name]?.includes(dimension);
          expect(context.fits!(label), `${kind}: ${name || 'a value'} as ${dimension}`).toBe(read);
        }
    }
  });
});

describe('where a label written by hand goes', () => {
  const R = { name: 'R', value: OHM('100\\Omega') };
  const goes = (box: Rect) => {
    const applied = appliedLabel(R, box, CIRCUIT, ELECTRONICS);
    return 'flash' in applied ? applied.flash : applied.ids;
  };
  // R1's body is 180…220 by −7…7, R2's 380…420.
  it('reaches as far as one and a half of its heights: big handwriting, or written zoomed out', () => {
    expect(goes({ x: 150, y: -147, w: 100, h: 60 })).toEqual(['R1']);
  });
  it('at least three grid steps, as before', () => {
    expect(goes({ x: 185, y: -67, w: 30, h: 20 })).toEqual(['R1']);
    expect(goes({ x: 185, y: -107, w: 30, h: 20 })).toEqual('ink.whichPart');
  });
  it('of two parts as near its edge, goes to the one nearer its middle', () => {
    expect(goes({ x: 190, y: -40, w: 200, h: 30 })).toEqual(['R1']);
    expect(goes({ x: 210, y: -40, w: 200, h: 30 })).toEqual(['R2']);
  });
  it('asks which part where both are as near its middle too', () => {
    expect(goes({ x: 200, y: -40, w: 200, h: 30 })).toEqual('ink.whichPart');
  });
});
