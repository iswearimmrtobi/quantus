import { describe, expect, it } from 'vitest';
import {
  body,
  connectedPoints,
  freshId,
  FIELDS,
  framesFromFile,
  fromFile,
  givenValues,
  IDEAL_FIELDS,
  junctionDots,
  junctionPoint,
  newElement,
  numberNodes,
  obstacles,
  foundOf,
  reverseOf,
  TARGET_QUANTITIES,
  withFound,
  withTarget,
  withUnknown,
  terminals,
  toFile,
  toKirchhoffRequest,
  toRequest,
  hasUnfinishedSource,
  type EditorElement,
} from './model';

const at = (kind: EditorElement['kind'], id: string, x: number, y: number, rotation = 0, rest: Partial<EditorElement> = {}): EditorElement => ({
  id,
  kind,
  x,
  y,
  rotation,
  ...rest,
});
const wire = (id: string, x: number, y: number, x2: number, y2: number, rest: Partial<EditorElement> = {}): EditorElement => ({
  id,
  kind: 'wire',
  x,
  y,
  x2,
  y2,
  rotation: 0,
  ...rest,
});

/**
 * A source and two resistors: V1 standing at (0, 80) from (0, 40) to (0, 120), R1 across the top
 * from (40, 0) to (120, 0), R2 down the right from (160, 40) to (160, 120), joined by ideal wires
 * and a ground under the source.
 */
const loop: EditorElement[] = [
  at('voltageSource', 'V1', 0, 80, 1, { u: '10V' }),
  at('resistor', 'R1', 80, 0, 0, { r: '1kOhm' }),
  at('resistor', 'R2', 160, 80, 1, { r: '2kOhm' }),
  wire('W1', 0, 40, 0, 0),
  wire('W2', 0, 0, 40, 0),
  wire('W3', 120, 0, 160, 0),
  wire('W4', 160, 0, 160, 40),
  wire('W5', 0, 120, 160, 120),
  at('ground', 'GND1', 0, 120),
];

describe('terminals', () => {
  it('places a part’s terminals two grid steps out, turned with it', () => {
    expect(terminals(loop[1])).toEqual({ a: { x: 40, y: 0 }, b: { x: 120, y: 0 } });
    expect(terminals(loop[0])).toEqual({ a: { x: 0, y: 40 }, b: { x: 0, y: 120 } });
  });

  it('keeps a resistor at 45° on the grid', () => {
    expect(terminals(at('resistor', 'R', 0, 0, 0.5))).toEqual({ a: { x: -40, y: -40 }, b: { x: 40, y: 40 } });
    expect(terminals(at('resistor', 'R', 0, 0, 1.5))).toEqual({ a: { x: 40, y: -40 }, b: { x: -40, y: 40 } });
  });

  it('gives a potentiometer its wiper', () => {
    const wiper = terminals(at('potentiometer', 'P', 0, 0, 2)).wiper!;
    expect([wiper.x + 0, wiper.y]).toEqual([0, 40]);
  });

  it('gives a wire its two ends and a ground one point', () => {
    expect(terminals(loop[3])).toEqual({ a: { x: 0, y: 40 }, b: { x: 0, y: 0 } });
    expect(terminals(loop[8])).toEqual({ ground: { x: 0, y: 120 } });
  });
});

describe('nodes', () => {
  it('numbers the nodes, ground 0, each wire end its own', () => {
    const nodes = numberNodes(loop);
    expect(nodes.grounded).toBe(true);
    expect(nodes.byPoint.get('0,120')).toBe(0);
    expect(nodes.byPoint.get('160,120')).toBe(nodes.byPoint.get('160,120'));
    // Ideal wires are elements of the solver, so their two ends are different nodes.
    expect(nodes.byPoint.get('0,40')).not.toBe(nodes.byPoint.get('0,0'));
    expect(new Set(nodes.byPoint.values()).size).toBe(nodes.pointOf.size);
    expect(toRequest(loop, nodes).nodes).toEqual([...nodes.pointOf.keys()].sort((p, q) => p - q));
  });

  it('grounds the negative terminal of the first source without a ground symbol', () => {
    const nodes = numberNodes(loop.filter((e) => e.kind !== 'ground'));
    expect(nodes.grounded).toBe(false);
    expect(nodes.byPoint.get('0,120')).toBe(0);
  });

  it('grounds the negative terminal of an AC source when it is the only source', () => {
    const ac = loop.filter((e) => e.kind !== 'ground').map((e) => (e.id === 'V1' ? { ...e, kind: 'acVoltageSource' as const } : e));
    const nodes = numberNodes(ac);
    expect(nodes.grounded).toBe(false);
    expect(nodes.byPoint.get('0,120')).toBe(0);
  });

  it('joins a terminal in the middle of an ideal wire to the wire’s start', () => {
    // R3 hangs from the middle of W5.
    const nodes = numberNodes([...loop, at('resistor', 'R3', 80, 160, 1)]);
    expect(nodes.byPoint.get('80,120')).toBe(nodes.byPoint.get('0,120'));
  });

  it('joins nothing in the middle of a resistive wire', () => {
    const resistive = loop.map((e) => (e.id === 'W5' ? { ...e, rOverride: '1Ohm' } : e));
    const nodes = numberNodes([...resistive, at('resistor', 'R3', 80, 160, 1)]);
    expect(nodes.byPoint.get('80,120')).not.toBe(nodes.byPoint.get('0,120'));
  });

  it('turns the drawing into a request', () => {
    const request = toRequest(loop, numberNodes(loop));
    expect(request.elements.map((e) => e.id)).toEqual(['V1', 'R1', 'R2', 'W1', 'W2', 'W3', 'W4', 'W5']);
    expect(request.elements[0]).toMatchObject({ kind: 'voltageSource', u: '10V' });
    expect(request.elements[0].b).toBe(0);
  });

  it('sends no unfinished source, and knows when the drawing has one', () => {
    const drawn = [...loop, at('source', 'Q1', 200, 200)];
    expect(toRequest(drawn, numberNodes(drawn)).elements.map((e) => e.id)).not.toContain('Q1');
    expect(hasUnfinishedSource(drawn)).toBe(true);
    expect(hasUnfinishedSource(loop)).toBe(false);
  });

  it('sends a resistor’s rating, and no blank resistance', () => {
    const rated = loop.map((e) => (e.id === 'R1' ? { ...e, r: '', ratedU: '230V', ratedP: '2000W' } : e));
    const r1 = toRequest(rated, numberNodes(rated)).elements.find((e) => e.id === 'R1')!;
    expect(r1).toMatchObject({ ratedU: '230V', ratedP: '2000W' });
    expect(r1).not.toHaveProperty('r');
  });

  it('sends the values of the AC parts', () => {
    const ac = [
      ...loop.map((e) => (e.id === 'V1' ? { ...e, kind: 'acVoltageSource' as const, f: '50Hz', phase: '30' } : e)),
      at('capacitor', 'C1', 80, 160, 1, { c: '10\\mu F' }),
      at('inductor', 'L1', 240, 80, 1, { l: '2mH' }),
      at('impedance', 'Z1', 320, 80, 1, { z: '3+4j' }),
    ];
    const elements = toRequest(ac, numberNodes(ac)).elements;
    const byId = (id: string) => elements.find((e) => e.id === id)!;
    expect(byId('V1')).toMatchObject({ kind: 'acVoltageSource', u: '10V', f: '50Hz', phase: '30' });
    expect(byId('C1')).toMatchObject({ kind: 'capacitor', c: '10\\mu F' });
    expect(byId('L1')).toMatchObject({ kind: 'inductor', l: '2mH' });
    expect(byId('Z1')).toMatchObject({ kind: 'impedance', z: '3+4j' });
  });

  it('keeps a file round trip', () => {
    expect(fromFile(toFile(loop))).toEqual(loop);
    expect(toFile(loop)).not.toHaveProperty('frames');
  });

  it('keeps the frames in the file, without what is gone', () => {
    const frames = [
      { id: 'F1', label: 'Battery', members: ['V1', 'W1'], terminals: [{ part: 'V1', pin: 0, name: 'A' }], closed: true },
      { id: 'F2', label: 'Gone', members: ['X'], terminals: [] },
    ];
    const file = JSON.parse(JSON.stringify(toFile(loop, frames)));
    expect(framesFromFile(file)).toEqual([frames[0]]);
    expect(fromFile(file)).toEqual(loop);
    expect(framesFromFile({ elements: [] })).toEqual([]);
  });
});

describe('dots and boxes', () => {
  it('marks connected terminals and junctions', () => {
    const withR3 = [...loop, at('resistor', 'R3', 80, 160, 1)];
    const connected = connectedPoints(withR3);
    expect(connected.has('80,120')).toBe(true);
    expect(connected.has('0,40')).toBe(true);
    expect(connected.has('80,200')).toBe(false);
    // The ground, the source and W5 meet under the source; R3 meets W5 in its middle.
    expect(junctionDots(withR3)).toEqual([{ x: 0, y: 120 }, { x: 80, y: 120 }]);
  });

  it('draws no dots for the terminals A and B', () => {
    const marks = [wire('W1', 0, 0, 40, 0), wire('W2', 40, 0, 80, 0), at('terminal', 'A', 40, 0)];
    expect(junctionDots(marks)).toEqual([]);
  });

  it('boxes bodies and obstacles', () => {
    expect(body(loop[1])).toEqual({ x: 60, y: -7, w: 40, h: 14 });
    // At 45° the box holds the turned body's four corners: (20 + 7) / √2 out on every side.
    expect(body(at('resistor', 'R', 0, 0, 0.5)).w).toBeCloseTo((2 * 27) / Math.SQRT2, 6);
    expect(obstacles(loop)).toMatchSnapshot();
    expect(obstacles([at('potentiometer', 'P', 0, 0), at('resistor', 'R', 200, 0, 0.5), at('terminal', 'A', 0, 100)])).toMatchSnapshot();
  });

  it('boxes the AC parts', () => {
    expect(body(at('capacitor', 'C', 0, 0))).toEqual({ x: -6, y: -14, w: 12, h: 28 });
    expect(body(at('inductor', 'L', 0, 0, 1))).toEqual({ x: -7, y: -20, w: 14, h: 40 });
    const parts = [at('capacitor', 'C', 0, 0), at('inductor', 'L', 200, 0), at('impedance', 'Z', 0, 200), at('acVoltageSource', 'V', 200, 200), at('acCurrentSource', 'I', 400, 200)];
    for (const part of parts) expect(terminals(part)).toEqual({ a: { x: part.x - 40, y: part.y }, b: { x: part.x + 40, y: part.y } });
    expect(obstacles(parts)).toMatchSnapshot();
  });
});

describe('given values', () => {
  it('lists the typed fields in their order, blank ones left out', () => {
    const source: EditorElement = { id: 'V1', kind: 'voltageSource', x: 0, y: 0, rotation: 0, internalResistance: '0{,}5\\Omega', u: '12V' };
    expect(givenValues(source, FIELDS.voltageSource)).toEqual([
      { symbol: 'U', latex: '12V' },
      { symbol: 'R_i', latex: '0{,}5\\Omega' },
    ]);
    expect(givenValues({ ...source, u: '  ', internalResistance: undefined }, FIELDS.voltageSource)).toEqual([]);
  });

  it('shows only what the mode offers: an ideal wire none', () => {
    const wire: EditorElement = { id: 'W1', kind: 'wire', x: 0, y: 0, x2: 40, y2: 0, rotation: 0, length: '10m' };
    expect(givenValues(wire, FIELDS.wire)).toEqual([{ symbol: 'l', latex: '10m' }]);
    expect(givenValues(wire, IDEAL_FIELDS.wire)).toEqual([]);
  });

  it('keeps the canvas-only fields away from the solver', () => {
    const resistor: EditorElement = { id: 'R1', kind: 'resistor', x: 0, y: 0, rotation: 0, r: '1k\\Omega', shownAlso: ['power'] };
    const request = toRequest([resistor], numberNodes([resistor]));
    expect(request.elements[0]).not.toHaveProperty('shownAlso');
  });
});

describe('reverse requests', () => {
  // A divider: 12 V over R1 and R2; R2 blank.
  const divider = (r2: Partial<EditorElement> = {}, r1: Partial<EditorElement> = {}): EditorElement[] => [
    at('voltageSource', 'V1', 0, 40, 1, { u: '12V' }),
    at('resistor', 'R1', 80, 0, 0, { r: '1k\\Omega', ...r1 }),
    at('resistor', 'R2', 160, 40, 1, r2),
  ];

  it('has none without a target, or with a blank one', () => {
    expect(reverseOf(divider())).toBeNull();
    expect(reverseOf(divider({ target: { quantity: 'voltage', value: ' ' } }))).toBeNull();
  });

  it('solves for the only blank field when none is marked', () => {
    expect(reverseOf(divider({ target: { quantity: 'voltage', value: ' 5V ' } }))).toEqual({
      request: { element: 'R2', parameter: 'resistance', measure: { kind: 'voltage', element: 'R2' }, value: '5V' },
    });
  });

  it('ignores blank fields that cannot be solved for, ideal wires and rated resistors', () => {
    const elements = [
      ...divider({}, { target: { quantity: 'current', value: '2mA' } }),
      wire('W1', 0, 0, 80, 0),
      at('resistor', 'R3', 240, 40, 1, { ratedU: '230V', ratedP: '100W' }),
    ];
    expect(reverseOf(elements)).toEqual({
      request: { element: 'R2', parameter: 'resistance', measure: { kind: 'current', element: 'R1' }, value: '2mA' },
    });
  });

  it('solves for the marked field, its typed value ignored', () => {
    const elements = divider({ r: '2k\\Omega' }, { unknown: 'r', target: { quantity: 'power', value: '10mW' } });
    expect(reverseOf(elements)).toEqual({
      request: { element: 'R1', parameter: 'resistance', measure: { kind: 'power', element: 'R1' }, value: '10mW' },
    });
    expect(toRequest(elements, numberNodes(elements)).elements.find((e) => e.id === 'R1')).not.toHaveProperty('r');
    // Kirchhoff has no targets: there the value counts.
    expect(toKirchhoffRequest(elements).elements.find((e) => e.id === 'R1')).toHaveProperty('r', '1k\\Omega');
  });

  it('finds C, L and f in an AC circuit', () => {
    const elements = [
      at('acVoltageSource', 'V1', 0, 40, 1, { u: '10V', unknown: 'f' }),
      at('capacitor', 'C1', 80, 0, 0, { c: '1\\mu F', target: { quantity: 'voltage', value: '5V' } }),
    ];
    expect(reverseOf(elements)).toMatchObject({ request: { element: 'V1', parameter: 'frequency' } });
  });

  it('says why when it cannot build one', () => {
    const target = { quantity: 'voltage', value: '5V' } as const;
    expect(reverseOf(divider({ target }, { target }))).toEqual({ reason: 'target.several' });
    expect(reverseOf(divider({ target, r: '1k\\Omega' }))).toEqual({ reason: 'target.noBlank' });
    expect(reverseOf(divider({ target }, { r: '' }))).toEqual({ reason: 'target.severalBlank' });
    expect(reverseOf(divider({ target, unknown: 'r' }, { unknown: 'r' }))).toEqual({ reason: 'target.unknowns' });
    expect(reverseOf(divider({ target, unknown: 'ratedU' }))).toEqual({ reason: 'target.notReversible' });
  });
});

describe('targets in the inspector', () => {
  const two = (): EditorElement[] => [
    at('resistor', 'R1', 0, 0, 0, { r: '1k\\Omega', target: { quantity: 'voltage', value: '5V' }, unknown: 'r' }),
    at('resistor', 'R2', 80, 0, 0, { r: '' }),
  ];

  it('offers U, I and P less what the part is given by, and nothing on a wire', () => {
    expect(TARGET_QUANTITIES.voltageSource).toEqual(['current', 'power']);
    expect(TARGET_QUANTITIES.powerLoad).toEqual(['voltage', 'current']);
    expect(TARGET_QUANTITIES.wire).toBeUndefined();
  });

  it('keeps one target and one unknown, clearing the others in the same step', () => {
    const target = { quantity: 'current', value: '2mA' } as const;
    const moved = withTarget(two(), 'R2', target);
    expect(moved.map((e) => e.target)).toEqual([undefined, target]);
    expect(moved[0]).not.toHaveProperty('target');
    expect(withTarget(two(), 'R1', undefined)[0]).not.toHaveProperty('target');
    const marked = withUnknown(two(), 'R2', 'r');
    expect(marked.map((e) => e.unknown)).toEqual([undefined, 'r']);
    expect(withUnknown(two(), 'R1', undefined)[0]).not.toHaveProperty('unknown');
  });

  it('reads the found field from the engine and writes it in, clearing the target and the unknown', () => {
    const value = { status: 'known', result: '2\\,\\mathrm{k\\Omega }', value: '2000', unit: 'Ω', source: null, text: null } as const;
    const found = foundOf(two(), { element: 'R1', parameter: 'resistance', value });
    expect(found).toEqual({ element: 'R1', key: 'r', value });
    expect(foundOf(two(), null)).toBeNull();
    const used = withFound(two(), found!);
    expect(used[0]).toEqual(at('resistor', 'R1', 0, 0, 0, { r: '2\\,\\mathrm{k\\Omega }' }));
    expect(used[1]).toEqual(two()[1]);
  });
});

describe('ink notes', () => {
  // A note right of R1: a stroke from (-10, -4) to (10, 4), and a dot.
  const note = at('ink', 'N1', 200, 0, 0, { strokes: [[-10, -4, 0, 0, 10, 4], [0, 6]] });

  it('is named N and has the box of its strokes, turned with it', () => {
    expect(freshId(loop, 'ink')).toBe('N1');
    expect(body(note)).toEqual({ x: 190, y: -4, w: 20, h: 10 });
    expect(body({ ...note, rotation: 1 })).toEqual({ x: 194, y: -10, w: 10, h: 20 });
    expect(obstacles([note])).toEqual([body(note)]);
    expect(terminals(note)).toEqual({});
  });

  it('is left out of the solver, the nodes and the junctions', () => {
    const elements = [...loop, note];
    const nodes = numberNodes(elements);
    expect(nodes).toEqual(numberNodes(loop));
    expect(toRequest(elements, nodes)).toEqual(toRequest(loop, numberNodes(loop)));
    expect(toKirchhoffRequest(elements)).toEqual(toKirchhoffRequest(loop));
    expect(junctionDots(elements)).toEqual(junctionDots(loop));
    expect(junctionPoint(elements, { x: 0, y: 120 })).toEqual(junctionPoint(loop, { x: 0, y: 120 }));
  });

  it('goes into the file with its strokes and comes back', () => {
    const file = toFile([...loop, note]);
    expect(fromFile(JSON.parse(JSON.stringify(file)))).toContainEqual(note);
  });
});

describe('new parts', () => {
  it('numbers the ids by kind and names the terminals A and B', () => {
    expect(freshId(loop, 'resistor')).toBe('R3');
    expect(freshId(loop, 'wire')).toBe('W6');
    expect(freshId([], 'terminal')).toBe('A');
    expect(freshId([at('terminal', 'A', 0, 0)], 'terminal')).toBe('B');
    expect(freshId([at('terminal', 'A', 0, 0), at('terminal', 'B', 0, 0)], 'terminal')).toBe('T1');
  });

  it('snaps a new part and gives a new wire its length', () => {
    expect(newElement(loop, 'resistor', { x: 11, y: 29 })).toEqual({ id: 'R3', kind: 'resistor', x: 20, y: 20, rotation: 0 });
    expect(newElement([], 'wire', { x: 0, y: 0 })).toEqual({ id: 'W1', kind: 'wire', x: 0, y: 0, x2: 80, y2: 0, rotation: 0 });
  });

  it('names a power load PL and an inductor L, beside an old file’s load L1', () => {
    expect(freshId(loop, 'powerLoad')).toBe('PL1');
    expect(freshId(loop, 'inductor')).toBe('L1');
    const old = [...loop, at('powerLoad', 'L1', 0, 0)];
    expect(freshId(old, 'inductor')).toBe('L2');
    expect(freshId(old, 'powerLoad')).toBe('PL1');
    expect(freshId(loop, 'capacitor')).toBe('C1');
    expect(freshId(loop, 'impedance')).toBe('Z1');
    expect(freshId(loop, 'acVoltageSource')).toBe('V2');
    expect(freshId(loop, 'acCurrentSource')).toBe('I1');
  });
});

describe('junctions', () => {
  it('joins a terminal on two crossing ideal wires to both', () => {
    // W6 crosses W5 at (80, 120); R3 hangs from there.
    const nodes = numberNodes([...loop, wire('W6', 80, 80, 80, 140), at('resistor', 'R3', 80, 160, 1)]);
    expect(nodes.byPoint.get('80,120')).toBe(nodes.byPoint.get('0,120'));
    expect(nodes.byPoint.get('80,80')).toBe(nodes.byPoint.get('0,120'));
  });

  it('puts a junction’s dot where the most lines meet', () => {
    const withR3 = [...loop, at('resistor', 'R3', 80, 160, 1)];
    expect(junctionPoint(withR3, { x: 0, y: 120 })).toEqual({ x: 80, y: 120 });
    expect(junctionPoint(withR3, { x: 999, y: 999 })).toEqual({ x: 999, y: 999 });
  });
});
