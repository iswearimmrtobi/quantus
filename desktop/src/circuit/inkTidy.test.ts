import { describe, expect, it } from 'vitest';
import { wirePoints, withPath, type Point } from '../schematic/geometry';
import { endsToPins, partsTakenIn, tidied } from './inkTidy';
import { circuitKit } from './kit';
import type { EditorElement } from './model';

const kit = circuitKit(['resistor', 'voltageSource', 'ground']);
const wire = (id: string, ...points: [number, number][]): EditorElement =>
  withPath<EditorElement>({ id, kind: 'wire', x: 0, y: 0, rotation: 0 }, points.map(([x, y]) => ({ x, y })));
const xy = (...points: [number, number][]): Point[] => points.map(([x, y]) => ({ x, y }));
/** A resistor across at (200, 100): pins at (160, 100) and (240, 100). */
const R1: EditorElement = { id: 'R1', kind: 'resistor', x: 200, y: 100, rotation: 0 };
const paths = (elements: EditorElement[]) => elements.filter((e) => e.kind === 'wire').map(wirePoints);

describe('ends to pins', () => {
  it('takes a lead drawn into the body back to the pin it passes', () => {
    const out = endsToPins(new Set(['R1']), [R1, wire('W1', [100, 100], [220, 100])], kit);
    expect(paths(out)).toEqual([xy([100, 100], [160, 100])]);
  });

  it('drops a lead drawn into the body from a pin already wired', () => {
    const elements = [R1, wire('W1', [100, 100], [160, 100]), wire('W2', [160, 100], [200, 100])];
    expect(paths(endsToPins(new Set(['R1', 'W1']), elements, kit))).toEqual([xy([100, 100], [160, 100])]);
  });

  it('leaves the wires that were there, and ends far from a part', () => {
    const elements = [R1, wire('W1', [100, 100], [220, 100]), wire('W2', [100, 300], [300, 300])];
    expect(endsToPins(new Set(['R1', 'W1']), elements, kit)).toEqual(elements);
  });
});

describe('parts taken in', () => {
  it('cuts a new wire drawn on through a part at its pins', () => {
    const out = partsTakenIn(new Set(['R1']), [R1, wire('W1', [100, 100], [300, 100])], kit);
    expect(paths(out)).toEqual([xy([100, 100], [160, 100]), xy([240, 100], [300, 100])]);
  });

  it('leaves a wire that was there', () => {
    const elements = [R1, wire('W1', [100, 100], [300, 100])];
    expect(tidied(elements, elements, kit)).toEqual(elements);
  });
});
