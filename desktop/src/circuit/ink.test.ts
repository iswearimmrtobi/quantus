import { describe, expect, it } from 'vitest';
import type { Stroke } from '../ink/strokes';
import { arrow, box, circle, dot, handDrawn, head, line, polyline, zigzag } from '../ink/synthetic';
import { strokesOf, type CorpusFile } from '../capture/corpus';
import { onPath, pointKey, wirePoints, withPath } from '../schematic/geometry';
import type { PartKit } from '../schematic/kit';
import { circuitInk, labelCluster, noteOf } from './ink';
import { drawnSymbol } from '../ink/syntheticSymbols';
import { writtenText } from '../ink/syntheticText';
import { circuitKit } from './kit';
import { mergedWires } from '../schematic/wiring';
import type { EditorElement, EditorKind } from './model';

const stroke = (...xy: [number, number][]): Stroke => xy.map(([x, y], t) => ({ x, y, t, p: 0.5 }));
const ink = circuitInk(circuitKit(['resistor', 'voltageSource', 'ground']));
const resistor = (id: string, x: number, y: number, rotation = 0): EditorElement => ({ id, kind: 'resistor', x, y, rotation });
/** `s` drawn `t0` ms later. */
const later = (s: Stroke, t0: number): Stroke => s.map((p) => ({ ...p, t: p.t + t0 }));

describe('circuit ink', () => {
  it('keeps a batch as a note at the middle of its box, points relative to it', () => {
    const note = noteOf([stroke([10, 20], [30.04, 40]), stroke([50, 0])], []);
    expect(note).toEqual({ id: 'N1', kind: 'ink', x: 30, y: 20, rotation: 0, strokes: [[-20, 0, 0, 20], [20, -20]] });
  });

  it('names a note after those there are, and adds it to the drawing', () => {
    const elements: EditorElement[] = [{ id: 'N1', kind: 'ink', x: 0, y: 0, rotation: 0, strokes: [[0, 0]] }];
    const reading = ink.read([circle({ x: 0, y: 0 }, 15, { seed: 1 })], elements, { zoom: 1 });
    expect(reading.elements.map((e) => e.id)).toEqual(['N1', 'N2']);
    expect(reading.ghosts).toEqual([]);
  });

  it('keeps each cluster that is no wire as a note of its own, all in one reading', () => {
    const near = [circle({ x: 0, y: 0 }, 15, { seed: 1 }), later(circle({ x: 30, y: 0 }, 10, { seed: 2 }), 400)];
    const far = later(circle({ x: 410, y: 400 }, 10, { seed: 3 }), 800);
    const reading = ink.read([...near, far], [], { zoom: 1 });
    expect(reading.elements.map((e) => e.id)).toEqual(['N1', 'N2']);
    expect(reading.elements[0].strokes).toHaveLength(2);
    expect(reading.elements[1].x).toBeCloseTo(410, -1);
  });

  it('adds nothing for an empty batch', () => {
    const reading = ink.read([], [], { zoom: 1 });
    expect(reading.elements).toEqual([]);
  });

  it('reads a line between two resistors as a wire between their pins, and shows its ink as a ghost', () => {
    const elements = [resistor('R1', 0, 0), resistor('R2', 200, 0)];
    const drawn = line({ x: 44, y: 3 }, { x: 155, y: -4 }, { seed: 1 });
    const reading = ink.read([drawn], elements, { zoom: 1 });
    const wire = reading.elements.find((e) => e.kind === 'wire');
    expect(wire && wirePoints(wire)).toEqual([
      { x: 40, y: 0 },
      { x: 160, y: 0 },
    ]);
    expect(reading.ghosts).toEqual([{ strokes: [drawn], ids: [wire?.id] }]);
  });

  it('keeps a line that meets no pin and no wire as a note: a wire starts at a part or a wire', () => {
    const reading = ink.read([polyline([{ x: 2, y: 1 }, { x: 118, y: -3 }, { x: 122, y: 78 }], { seed: 2 })], [], { zoom: 1 });
    expect(reading.elements.map((e) => e.kind)).toEqual(['ink']);
  });

  it('reads an L drawn in one stroke as a wire with its corner on the grid', () => {
    // From R1's pin b at (0, 0).
    const reading = ink.read([polyline([{ x: 2, y: 1 }, { x: 118, y: -3 }, { x: 122, y: 78 }], { seed: 2 })], [resistor('R1', -40, 0)], { zoom: 1 });
    expect(reading.elements).toHaveLength(2);
    expect(wirePoints(reading.elements[1])).toEqual([
      { x: 0, y: 0 },
      { x: 120, y: 0 },
      { x: 120, y: 80 },
    ]);
  });

  it('merges a corner drawn in two strokes into one wire', () => {
    const reading = ink.read([line({ x: 0, y: 0 }, { x: 100, y: 2 }, { seed: 1 }), later(line({ x: 103, y: 5 }, { x: 98, y: 100 }, { seed: 2 }), 300)], [resistor('R1', -40, 0)], { zoom: 1 });
    expect(reading.elements).toHaveLength(2);
    expect(wirePoints(reading.elements[1])).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
  });

  it('joins two crossing wires where a dot is drawn on the crossing', () => {
    const strokes = [line({ x: 0, y: 100 }, { x: 200, y: 100 }, { seed: 1 }), later(line({ x: 100, y: 0 }, { x: 100, y: 200 }, { seed: 2 }), 300), later(dot({ x: 103, y: 98 }, { seed: 3 }), 600)];
    // From R1's pin b at (0, 100) and R2's pin b at (100, 0).
    const reading = ink.read(strokes, [resistor('R1', -40, 100), resistor('R2', 100, -40, 1)], { zoom: 1 });
    expect(reading.elements.filter((e) => e.kind === 'wire')).toHaveLength(3);
    // The first wire is cut at the crossing: both halves end there, in the middle of the second.
    const ends = reading.elements.flatMap((e) => [wirePoints(e)[0], wirePoints(e).at(-1)]);
    expect(ends.filter((p) => p!.x === 100 && p!.y === 100)).toHaveLength(2);
  });

  it('keeps a dot that is on no crossing as a note', () => {
    const reading = ink.read([dot({ x: 50, y: 50 }, { seed: 1 })], [], { zoom: 1 });
    expect(reading.elements.map((e) => e.kind)).toEqual(['ink']);
  });
});

describe('circuit ink: parts', () => {
  const kit = circuitKit(['resistor', 'voltageSource', 'ground', 'terminal']);
  const parts = circuitInk(kit);
  const drawn = (kind: string, style: string, x: number, y: number, rotation = 0, seed = 1) => drawnSymbol(kind, style, { centre: { x, y }, rotation, scale: 1, seed });
  const terminal = (id: string, x: number, y: number): EditorElement => ({ id, kind: 'terminal', x, y, rotation: 0 });
  const kinds = (elements: EditorElement[]) => elements.map((e) => e.kind).sort();

  it('places a drawn resistor on the grid, turned as drawn, and shows its ink as a ghost', () => {
    const strokes = drawn('resistor', 'box', 203, 97, 1);
    const reading = parts.read(strokes, [], { zoom: 1 });
    expect(reading.elements).toEqual([{ ...kit.newPart([], 'resistor', { x: 200, y: 100 }), rotation: 1 }]);
    expect(reading.ghosts).toEqual([{ strokes, ids: ['R1'] }]);
  });

  it('sets a part drawn across a wire into the wire', () => {
    const w = withPath<EditorElement>({ id: 'W1', kind: 'wire', x: 0, y: 0, rotation: 0 }, [{ x: 0, y: 100 }, { x: 400, y: 100 }]);
    const reading = parts.read(drawn('resistor', 'zigzag', 200, 100), [w], { zoom: 1 });
    expect(kinds(reading.elements)).toEqual(['resistor', 'wire', 'wire']);
    const wires = reading.elements.filter((e) => e.kind === 'wire').map((e) => wirePoints(e));
    expect(wires).toEqual([[{ x: 0, y: 100 }, { x: 160, y: 100 }], [{ x: 240, y: 100 }, { x: 400, y: 100 }]]);
  });

  it('moves a part a grid step so that its pin lands on a pin drawn near it', () => {
    const reading = parts.read(drawn('resistor', 'box', 222, 100), [resistor('R1', 100, 100)], { zoom: 1 });
    expect(reading.elements[1]).toMatchObject({ kind: 'resistor', x: 220, y: 100 });
  });

  it('draws a line that stops short of an open pin, running at it, on to it; a short stroke beside it is no wire', () => {
    const r1 = resistor('R1', 200, 100);
    const lead = parts.read([line({ x: 60, y: 101 }, { x: 130, y: 99 }, { seed: 5 })], [r1], { zoom: 1 });
    expect(lead.elements.filter((e) => e.kind === 'wire').map(wirePoints)).toEqual([[{ x: 60, y: 100 }, { x: 160, y: 100 }]]);
    const letter = parts.read([line({ x: 135, y: 70 }, { x: 137, y: 82 }, { seed: 6 })], [r1], { zoom: 1 });
    expect(kinds(letter.elements)).toEqual(['ink', 'resistor']);
  });

  it('places a part across its axis halfway between its body and its drawn leads', () => {
    // The box sits low (its middle snaps to 120), its leads run on the line above: the wires go on
    // from the leads.
    const strokes = [
      line({ x: 40, y: 104 }, { x: 80, y: 104 }, { seed: 1 }),
      later(box({ x: 100, y: 112 }, 40, 24, 0, { seed: 2 }), 300),
      later(line({ x: 120, y: 104 }, { x: 160, y: 104 }, { seed: 3 }), 900),
    ];
    const reading = parts.read(strokes, [], { zoom: 1 });
    expect(reading.elements.find((e) => e.kind === 'resistor')).toMatchObject({ x: 100, y: 100 });
  });

  it('draws a line from a part to a pin as a wire, and keeps a line that meets nothing as a note', () => {
    const strokes = [...drawn('resistor', 'box', 260, 100), later(line({ x: 142, y: 101 }, { x: 219, y: 99 }, { seed: 4 }), 3000)];
    const reading = parts.read(strokes, [resistor('R1', 100, 100)], { zoom: 1 });
    expect(kinds(reading.elements)).toEqual(['resistor', 'resistor', 'wire']);
    expect(wirePoints(reading.elements.find((e) => e.kind === 'wire')!)).toEqual([{ x: 140, y: 100 }, { x: 220, y: 100 }]);
  });

  it('keeps a part that would overlap another as a note, and says why', () => {
    const reading = parts.read(drawn('resistor', 'box', 110, 100), [resistor('R1', 100, 100)], { zoom: 1 });
    expect(kinds(reading.elements)).toEqual(['ink', 'resistor']);
    expect(reading.flash).toBe('ink.noRoom');
    expect(reading.ghosts).toEqual([]);
  });

  it('places a drawn terminal on the wire end it is drawn at, and a third as a note', () => {
    const w = withPath<EditorElement>({ id: 'W1', kind: 'wire', x: 0, y: 0, rotation: 0 }, [{ x: 100, y: 100 }, { x: 300, y: 100 }]);
    const ring = [circle({ x: 306, y: 98 }, 8, { seed: 2 })];
    expect(parts.read(ring, [w], { zoom: 1 }).elements[1]).toMatchObject({ kind: 'terminal', x: 300, y: 100 });
    const full = parts.read(ring, [w, terminal('A', 0, 0), terminal('B', 0, 200)], { zoom: 1 });
    expect(full.elements.at(-1)?.kind).toBe('ink');
    expect(full.flash).toBe('ink.twoTerminals');
  });

  it('keeps a part the mode does not have as a note, naming its kind', () => {
    const reading = parts.read(drawn('capacitor', 'plates', 200, 100), [], { zoom: 1 });
    expect(kinds(reading.elements)).toEqual(['ink']);
    expect(reading.flash).toBe('ink.notInMode');
    expect(reading.flashKind).toBe('capacitor');
  });
});

describe('circuit ink: labels', () => {
  const source: EditorElement = { id: 'V1', kind: 'voltageSource', x: 0, y: 0, rotation: 1 };
  const r1 = resistor('R1', 200, 0);
  const drawing = [source, r1];
  /** `text` written above the middle of R1, an em of 24. */
  const atR1 = (text: string) => writtenText(text, { left: 170, baseline: -20, em: 24 });
  const ELECTRONICS = { targets: true };

  it('sets a value written at a part, the strokes read', () => {
    const strokes = writtenText('U = 12V', { left: -40, baseline: -40, em: 24 });
    const reading = labelCluster(strokes, drawing, ELECTRONICS);
    expect(reading?.elements.find((e) => e.id === 'V1')).toMatchObject({ u: '12V' });
    expect(reading?.elements).toHaveLength(2);
    expect(reading?.read).toBe(strokes);
  });

  it('makes a target of a result, and names a part', () => {
    expect(labelCluster(atR1('U = 5V'), drawing, ELECTRONICS)?.elements.find((e) => e.id === 'R1')).toMatchObject({ target: { quantity: 'voltage', value: '5V' } });
    const named = labelCluster(atR1('R_3'), drawing, ELECTRONICS);
    expect(named?.elements.map((e) => e.id)).toEqual(['V1', 'R3']);
    expect(named?.renamed).toEqual({ from: 'R1', to: 'R3' });
  });

  it('keeps a label as a note where it means no part, saying so; Kirchhoff has no targets', () => {
    const far = labelCluster(writtenText('R = 10Ω', { left: 600, baseline: 600, em: 24 }), drawing, ELECTRONICS);
    expect(far?.elements.map((e) => e.kind)).toEqual(['voltageSource', 'resistor', 'ink']);
    expect(far?.flash).toBe('ink.whichPart');
    expect(labelCluster(atR1('U = 5V'), drawing, { targets: false })?.flash).toBe('ink.noTargets');
  });

  it('reads a label written at a part in one reading, the strokes its ghost, its new name told', () => {
    const strokes = writtenText('U = 12V', { left: -40, baseline: -40, em: 24 });
    const reading = ink.read(strokes, drawing, { zoom: 1 });
    expect(reading.elements).toEqual([{ ...source, u: '12V' }, r1]);
    expect(reading.ghosts).toEqual([{ strokes, ids: ['V1'] }]);
    expect(ink.read(atR1('U = 5V'), drawing, { zoom: 1 }).elements[1]).toMatchObject({ target: { quantity: 'voltage', value: '5V' } });
    expect(ink.read(atR1('R_3'), drawing, { zoom: 1 }).renamed).toEqual([{ from: 'R1', to: 'R3' }]);
    const far = ink.read(writtenText('R = 10Ω', { left: 600, baseline: 600, em: 24 }), drawing, { zoom: 1 });
    expect([far.elements.map((e) => e.kind), far.flash]).toEqual([['voltageSource', 'resistor', 'ink'], 'ink.whichPart']);
  });

  it('reads a part drawn and its label written after it, in one cluster, the label at that part', () => {
    const body = drawnSymbol('resistor', 'box', { centre: { x: 200, y: 200 }, rotation: 0, scale: 1, seed: 1 });
    const end = body[body.length - 1][body[body.length - 1].length - 1].t;
    const label = writtenText('R = 2kΩ', { left: 175, baseline: 175, em: 18 }).map((s) => s.map((p) => ({ ...p, t: p.t + end + 300 })));
    const reading = ink.read([...body, ...label], [], { zoom: 1 });
    expect(reading.elements).toEqual([expect.objectContaining({ id: 'R1', kind: 'resistor', r: '2k\\Omega' })]);
    expect(reading.ghosts[0].strokes).toHaveLength(body.length + label.length);
  });

  it('reads no label in a drawing', () => {
    expect(labelCluster([zigzag({ x: 0, y: 300 }, { x: 80, y: 300 }, 4, 10, { seed: 1, wobble: 0.6, jitter: 0.25 })], drawing, ELECTRONICS)).toBeNull();
  });
});

describe('circuit ink: marks drawn into a part', () => {
  const kit = circuitKit(['resistor', 'inductor', 'potentiometer', 'impedance', 'powerLoad', 'voltageSource', 'acVoltageSource', 'currentSource', 'acCurrentSource']);
  const marks = circuitInk(kit);
  const hand = (seed: number) => ({ seed, wobble: 0.6, jitter: 0.25 });
  const part = (id: string, kind: EditorKind, rotation = 0): EditorElement => ({ id, kind, x: 200, y: 200, rotation });
  /** A point of a part at (200, 200) turned by `rotation`, from its own coordinates. */
  const T = (x: number, y: number, rotation = 0) => {
    const a = (rotation * Math.PI) / 2;
    return { x: 200 + x * Math.round(Math.cos(a)) - y * Math.round(Math.sin(a)), y: 200 + x * Math.round(Math.sin(a)) + y * Math.round(Math.cos(a)) };
  };
  const wired = [part('R1', 'resistor'), { ...withPath({ id: 'W1', kind: 'wire', x: 0, y: 0, rotation: 0 } as EditorElement, [{ x: 100, y: 200 }, { x: 160, y: 200 }]) }];
  const after = (strokes: Stroke[], elements: EditorElement[] = wired) => marks.read(strokes, elements, { zoom: 1 });
  const kindsOf = (elements: EditorElement[]) => elements.filter((e) => e.kind !== 'wire').map((e) => e.kind);

  it('makes a resistor filled afterwards an inductor, in its place, its wire still on its pin', () => {
    const reading = after([zigzag(T(-17, 0), T(17, 0), 9, 5, hand(1))]);
    expect(kindsOf(reading.elements)).toEqual(['inductor']);
    const inductor = reading.elements.find((e) => e.kind === 'inductor')!;
    expect([inductor.x, inductor.y, inductor.rotation]).toEqual([200, 200, 0]);
    expect(reading.elements.find((e) => e.kind === 'wire')).toBeDefined();
    expect(reading.settled).toBe(true);
    // The fill's ghost names the part it became, not the wire left as it was.
    expect(reading.ghosts.map((g) => g.ids)).toEqual([[inductor.id]]);
  });

  it('keeps marks that would make a part the mode does not have as a note, naming its kind', () => {
    const kirchhoff = circuitInk(circuitKit(['resistor', 'voltageSource', 'currentSource', 'wire', 'terminal']));
    const reading = kirchhoff.read([zigzag(T(-17, 0), T(17, 0), 9, 5, hand(1))], wired, { zoom: 1 });
    expect(kindsOf(reading.elements)).toEqual(['resistor', 'ink']);
    expect([reading.flash, reading.flashKind]).toEqual(['ink.notInMode', 'inductor']);
  });

  it('makes a resistor turned upright and filled an inductor turned the same', () => {
    const reading = after([zigzag(T(-17, 0, 1), T(17, 0, 1), 9, 5, hand(2))], [part('R1', 'resistor', 1)]);
    expect(reading.elements.map((e) => [e.kind, e.rotation])).toEqual([['inductor', 1]]);
  });

  it('makes a resistor with a wiper drawn to it a potentiometer, its wiper drawn on a wire', () => {
    const reading = after([line(T(0, -75), T(0, -9), hand(3)), later(head(T(0, -75), T(0, -8), 6, hand(4)), 300)]);
    expect(kindsOf(reading.elements)).toEqual(['potentiometer']);
    const wire = reading.elements.filter((e) => e.kind === 'wire').map((e) => wirePoints(e));
    expect(wire).toContainEqual([{ x: 200, y: 160 }, { x: 200, y: 120 }]);
  });

  it('makes a resistor with a Z in it an impedance, and with a P a power load', () => {
    const z = polyline([T(-4, -4), T(4, -4), T(-4, 4), T(4, 4)], hand(5));
    expect(kindsOf(after([z]).elements)).toEqual(['impedance']);
    // A P's stem drawn down and back up, then its bowl.
    const stem = polyline([T(-3, -6), T(-3, 6), T(-3, -6)], hand(6));
    const bowl = handDrawn((t) => ({ x: 197 + 6 * Math.sin(Math.PI * t), y: 194 + 6 * t }), hand(11));
    expect(kindsOf(after([stem, later(bowl, 300)]).elements)).toEqual(['powerLoad']);
  });

  it('makes an AC voltage source with an arrow beside it an AC current source', () => {
    const reading = after([arrow(T(-9, -22), T(9, -22), 5, hand(7))], [part('V1', 'acVoltageSource')]);
    expect(kindsOf(reading.elements)).toEqual(['acCurrentSource']);
  });

  it('makes a current source with a ~ in it an AC current source', () => {
    const sine = handDrawn((t) => ({ x: 191 + 18 * t, y: 200 - 7 * Math.sin(2 * Math.PI * t) }), { ...hand(8), wobble: 0.2 });
    const reading = after([sine], [part('I1', 'currentSource')]);
    expect(kindsOf(reading.elements)).toEqual(['acCurrentSource']);
  });

  it('reads a circle with two leads and nothing in it as an unfinished source, and + and − drawn into it make it a voltage source', () => {
    const ring = drawnSymbol('terminal', 'circle', { centre: { x: 200, y: 200 }, rotation: 0, scale: 14 / 8, seed: 12 });
    const leads = [line(T(-40, 0), T(-14, 0), hand(13)), line(T(14, 0), T(40, 0), hand(14))];
    const first = marks.read([...leads, ...ring.map((s) => later(s, 600))], [], { zoom: 1 });
    expect(kindsOf(first.elements)).toEqual(['source']);
    const signs = [line(T(-10, 0), T(-3, 0), hand(15)), later(line(T(-6.5, -3.5), T(-6.5, 3.5), hand(16)), 200), later(line(T(3, 0), T(10, 0), hand(17)), 400)];
    const reading = marks.read(signs, first.elements, { zoom: 1 });
    expect(reading.elements.map((e) => [e.kind, e.x, e.y])).toEqual([['voltageSource', 200, 200]]);
  });

  it('leaves a part a mark makes nothing of, and a wire drawn from its pin', () => {
    expect(kindsOf(after([dot(T(0, 0), hand(9))]).elements)).toEqual(['resistor', 'ink']);
    const reading = after([line(T(42, 0), T(100, 0), hand(10))]);
    expect(kindsOf(reading.elements)).toEqual(['resistor']);
    expect(reading.elements.filter((e) => e.kind === 'wire')).toHaveLength(2);
  });
});

// The recorded circuits (B7's `circuits` session) read as drawn, against their files in
// `test/circuits/` (C4b): their bends, and open ends (they have none). The wires were tidied on these
// drawings, so this guards against going back; it does not measure.
const SESSIONS = Object.values(import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' }));
const CIRCUITS = SESSIONS.filter((file) => file.script === 'circuits').flatMap((file) => file.samples.filter((s) => !s.skipped));
const FILES = import.meta.glob<{ elements: (EditorElement & { a?: number; b?: number })[] }>('../../../test/circuits/*.json', { eager: true, import: 'default' });

/** The bends of the wires in `elements`, and their ends on no pin and no other wire. */
function wireFaults(elements: EditorElement[], kit: PartKit<EditorElement, EditorKind>): { bends: number; open: number } {
  const wires = elements.filter((e) => e.kind === 'wire');
  const pins = new Set(elements.filter((e) => e.kind !== 'wire' && e.kind !== 'ink').flatMap((e) => kit.pins(e).map(pointKey)));
  let [bends, open] = [0, 0];
  for (const wire of wires) {
    const path = wirePoints(wire);
    bends += path.length - 2;
    for (const end of [path[0], path[path.length - 1]]) {
      const met = wires.some((other) => {
        if (other === wire) return false;
        const way = wirePoints(other);
        return onPath(way, end) || pointKey(way[0]) === pointKey(end) || pointKey(way[way.length - 1]) === pointKey(end);
      });
      if (!pins.has(pointKey(end)) && !met) open++;
    }
  }
  return { bends, open };
}

describe.skipIf(!CIRCUITS.length)('wires in the recorded circuits', () => {
  it('has few bends and few open ends', () => {
    // Each in its mode: Kirchhoff's where the file has terminals, else the electronics editor's.
    const electronics = circuitKit(['voltageSource', 'currentSource', 'acVoltageSource', 'acCurrentSource', 'resistor', 'capacitor', 'inductor', 'impedance', 'potentiometer', 'powerLoad', 'wire', 'ground']);
    const kirchhoff = circuitKit(['voltageSource', 'currentSource', 'resistor', 'wire', 'terminal']);
    let [bends, open] = [0, 0];
    const lines: string[] = [];
    let wanted = 0;
    for (const sample of CIRCUITS) {
      // The file's corners: its wires meeting end to end, merged as drawn ones are.
      const file = Object.entries(FILES).find(([path]) => path.endsWith(`/${sample.prompt.text}.json`))?.[1];
      const kit = file?.elements.some((e) => e.kind === 'terminal') ? kirchhoff : electronics;
      const faults = wireFaults(circuitInk(kit).read(strokesOf(sample), [], { zoom: 1 }).elements, kit);
      // Their node numbers dropped, which would keep them apart.
      const plain = (file?.elements ?? []).map(({ a: _a, b: _b, ...e }) => e as EditorElement);
      const want = wireFaults(mergedWires(plain, kit.pins, kit.joining, kit.mergeable!).elements, kit).bends;
      bends += faults.bends;
      wanted += want;
      open += faults.open;
      lines.push(`${sample.prompt.text}: ${faults.bends} bends (${want} in the file), ${faults.open} open`);
    }
    console.log(`wires in the recorded circuits: ${bends} bends (${wanted} in the files), ${open} open ends\n${lines.join('\n')}`);
    // 28 until the wires beside a label and the long ones with a turn at an end were read (C4c):
    // the wires they make bring their own bends; 37 once V1 of the potentiometer sat on its leads,
    // 34 with the tuned corners and clusters; 32 once the names written beside the parts (`R_2`)
    // were read as labels (D6), not their strokes as wires.
    expect(bends).toBeLessThanOrEqual(32);
    expect(open).toBeLessThanOrEqual(8);
  });
});
