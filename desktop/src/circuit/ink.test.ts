import { describe, expect, it } from 'vitest';
import type { Stroke } from '../ink/strokes';
import { circuitInk, noteOf } from './ink';
import type { EditorElement } from './model';

const stroke = (...xy: [number, number][]): Stroke => xy.map(([x, y], t) => ({ x, y, t, p: 0.5 }));

describe('circuit ink', () => {
  it('keeps a batch as a note at the middle of its box, points relative to it', () => {
    const note = noteOf([stroke([10, 20], [30.04, 40]), stroke([50, 0])], []);
    expect(note).toEqual({ id: 'N1', kind: 'ink', x: 30, y: 20, rotation: 0, strokes: [[-20, 0, 0, 20], [20, -20]] });
  });

  it('names a note after those there are, and adds it to the drawing', () => {
    const elements: EditorElement[] = [{ id: 'N1', kind: 'ink', x: 0, y: 0, rotation: 0, strokes: [[0, 0]] }];
    const reading = circuitInk.read([stroke([0, 0], [10, 10])], elements, { zoom: 1 });
    expect(reading.elements.map((e) => e.id)).toEqual(['N1', 'N2']);
    expect(reading.ghosts).toEqual([]);
  });

  it('keeps each cluster of a batch as a note of its own, all in one reading', () => {
    const near = [stroke([0, 0], [20, 0]), stroke([25, 5], [25, 20])];
    const far = stroke([400, 400], [420, 400]);
    const reading = circuitInk.read([...near, far], [], { zoom: 1 });
    expect(reading.elements.map((e) => e.id)).toEqual(['N1', 'N2']);
    expect(reading.elements[0].strokes).toHaveLength(2);
    expect(reading.elements[1]).toMatchObject({ x: 410, y: 400 });
  });

  it('adds nothing for an empty batch', () => {
    const reading = circuitInk.read([], [], { zoom: 1 });
    expect(reading.elements).toEqual([]);
  });
});
