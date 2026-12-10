import { describe, expect, it } from 'vitest';
import type { Stroke } from '../ink/strokes';
import { circle, dot, line, polyline } from '../ink/synthetic';
import { wirePoints } from '../schematic/geometry';
import { circuitInk, noteOf } from './ink';
import { circuitKit } from './kit';
import type { EditorElement } from './model';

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
    expect(reading.ghosts).toEqual([drawn]);
  });

  it('reads an L drawn in one stroke as a wire with its corner on the grid', () => {
    const reading = ink.read([polyline([{ x: 2, y: 1 }, { x: 118, y: -3 }, { x: 122, y: 78 }], { seed: 2 })], [], { zoom: 1 });
    expect(reading.elements).toHaveLength(1);
    expect(wirePoints(reading.elements[0])).toEqual([
      { x: 0, y: 0 },
      { x: 120, y: 0 },
      { x: 120, y: 80 },
    ]);
  });

  it('merges a corner drawn in two strokes into one wire', () => {
    const reading = ink.read([line({ x: 0, y: 0 }, { x: 100, y: 2 }, { seed: 1 }), later(line({ x: 103, y: 5 }, { x: 98, y: 100 }, { seed: 2 }), 300)], [], { zoom: 1 });
    expect(reading.elements).toHaveLength(1);
    expect(wirePoints(reading.elements[0])).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
  });

  it('joins two crossing wires where a dot is drawn on the crossing', () => {
    const strokes = [line({ x: 0, y: 100 }, { x: 200, y: 100 }, { seed: 1 }), later(line({ x: 100, y: 0 }, { x: 100, y: 200 }, { seed: 2 }), 300), later(dot({ x: 103, y: 98 }, { seed: 3 }), 600)];
    const reading = ink.read(strokes, [], { zoom: 1 });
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
