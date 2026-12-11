import { describe, expect, it } from 'vitest';
import { wirePoints, withPath, type Point } from '../schematic/geometry';
import { endsToPins, openEndsToOpenPins, partsTakenIn, straightened, tidied } from './inkTidy';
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

describe('open ends to open pins', () => {
  // R1's pin a at (160, 100); the ends below lie outside its body, as a wire drawn to it stopping short.
  it('takes the open end of a new wire on to an open pin near it', () => {
    const out = openEndsToOpenPins(new Set(['R1']), [R1, wire('W1', [40, 120], [140, 120])], kit);
    expect(paths(out)).toEqual([xy([40, 120], [140, 120], [140, 100], [160, 100])]);
  });

  it('takes the end of an older wire only on to the pin of a new part', () => {
    const elements = [R1, wire('W1', [40, 100], [120, 100])];
    expect(paths(openEndsToOpenPins(new Set(['W1']), elements, kit))).toEqual([xy([40, 100], [160, 100])]);
    expect(openEndsToOpenPins(new Set(['W1', 'R1']), elements, kit)).toEqual(elements);
  });

  it('joins no pin something holds', () => {
    const elements = [R1, wire('W0', [160, 100], [160, 40]), wire('W1', [40, 100], [120, 100])];
    expect(openEndsToOpenPins(new Set(['R1', 'W0']), elements, kit)).toEqual(elements);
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

describe('straightened', () => {
  it('takes a Z step of one grid line out by moving the run nothing holds', () => {
    const out = straightened(new Set(['R1']), [R1, wire('W1', [240, 100], [300, 100], [300, 120], [400, 120], [400, 200])], kit);
    expect(paths(out)).toEqual([xy([240, 100], [400, 100], [400, 200])]);
  });

  it('takes the hook out of a lead turning onto a pin beside it', () => {
    const hooked = straightened(new Set(['R1']), [R1, wire('W1', [100, 40], [180, 40], [180, 100], [160, 100])], kit);
    expect(paths(hooked)).toEqual([xy([100, 40], [160, 40], [160, 100])]);
  });

  it('keeps a step of two grid lines: a wire drawn above the pins', () => {
    const elements = [R1, wire('W1', [240, 100], [300, 100], [300, 140], [400, 140], [400, 200])];
    expect(straightened(new Set(['R1']), elements, kit)).toEqual(elements);
  });

  it('moves no run onto a pin it did not touch', () => {
    // Moved down, the run at y 80 would come onto R2's pin at (320, 100); the hook at R1 goes instead.
    const R2: EditorElement = { id: 'R2', kind: 'resistor', x: 320, y: 140, rotation: 1 };
    const out = straightened(new Set(['R1', 'R2']), [R1, R2, wire('W1', [240, 100], [260, 100], [260, 80], [400, 80], [400, 200])], kit);
    expect(paths(out)).toEqual([xy([240, 100], [240, 80], [400, 80], [400, 200])]);
  });

  it('flattens a U one grid line wide, a wobble', () => {
    const out = straightened(new Set(['R1']), [R1, wire('W1', [240, 100], [300, 100], [300, 40], [320, 40], [320, 100], [400, 100])], kit);
    expect(paths(out)).toEqual([xy([240, 100], [400, 100])]);
  });

  it('leaves a wire that was there', () => {
    const elements = [R1, wire('W1', [240, 100], [300, 100], [300, 120], [400, 120], [400, 200])];
    expect(straightened(new Set(['R1', 'W1']), elements, kit)).toEqual(elements);
  });
});
