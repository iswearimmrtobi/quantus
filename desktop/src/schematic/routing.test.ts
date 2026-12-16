import { describe, expect, it } from 'vitest';
import { ends, type EditorElement } from '../circuit/model';
import { movedBy, wirePoints, withPath, type Path, type Point } from './geometry';
import { clearDrawnPath, clearRoute, legalEnds, overlaps, pinOutward, pinOutwardsAt } from './routing';
import { attachments, faultsAdded, followed, wiringFaults } from './wiring';

const p = (x: number, y: number): Point => ({ x, y });
const resistor = (id: string, x: number, y: number, rotation = 0): EditorElement => ({ id, kind: 'resistor', x, y, rotation });
const wire = (id: string, ...points: Point[]): EditorElement => withPath({ id, kind: 'wire', x: 0, y: 0, rotation: 0 }, points);

/** Whether `path` runs only across and down. */
const upright = (path: Path) => path.slice(1).every((q, k) => q.x === path[k].x || q.y === path[k].y);

describe('pinOutward', () => {
  it('points from the middle of the part out through the pin', () => {
    const r = resistor('R1', 0, 0);
    expect(pinOutward(r, p(-40, 0))).toEqual(p(-1, 0));
    expect(pinOutward(r, p(40, 0))).toEqual(p(1, 0));
    expect(pinOutward(resistor('R2', 0, 0, 1), p(0, 40))).toEqual(p(0, 1));
    expect(pinOutward(resistor('R3', 0, 0, 0.5), p(40, 40))).toEqual(p(1, 1));
  });
  it('has no way for a pin on the middle', () => {
    expect(pinOutward({ id: 'G', kind: 'ground', x: 0, y: 0, rotation: 0 }, p(0, 0))).toBeNull();
  });
});

describe('legalEnds', () => {
  it('lets a wire leave a pin outward or sideways, never back into its part', () => {
    const left = [p(-1, 0)];
    expect(legalEnds([p(-40, 0), p(-80, 0)], left)).toBe(true);
    expect(legalEnds([p(-40, 0), p(-40, 40)], left)).toBe(true);
    expect(legalEnds([p(-40, 0), p(80, 0)], left)).toBe(false);
  });
  it('checks the way into the end pin the same way', () => {
    expect(legalEnds([p(-100, 0), p(-40, 0)], [], [p(-1, 0)])).toBe(true);
    expect(legalEnds([p(100, 0), p(-40, 0)], [], [p(-1, 0)])).toBe(false);
  });
});

describe('overlaps', () => {
  it('finds two wires that run along each other', () => {
    expect(overlaps([p(0, 0), p(100, 0)], [[p(60, 0), p(200, 0)]])).toBe(true);
  });
  it('lets wires cross, meet at a point or run side by side', () => {
    expect(overlaps([p(0, 0), p(100, 0)], [[p(50, -40), p(50, 40)]])).toBe(false);
    expect(overlaps([p(0, 0), p(100, 0)], [[p(100, 0), p(200, 0)]])).toBe(false);
    expect(overlaps([p(0, 0), p(100, 0)], [[p(0, 20), p(100, 20)]])).toBe(false);
  });
  it('finds a wire that runs back along itself', () => {
    expect(overlaps([p(0, 0), p(100, 0), p(100, 20), p(100, 0)], [])).toBe(true);
  });
});

describe('clearRoute', () => {
  it('lays the usual way where it keeps the rules', () => {
    expect(clearRoute(p(40, 0), p(200, 80), true)).toEqual([p(40, 0), p(120, 0), p(120, 80), p(200, 80)]);
  });

  it('goes round a part instead of back through it', () => {
    // From R1's left pin to a point right of R1, in line with it.
    const path = clearRoute(p(-40, 0), p(120, 0), true, true, { outFrom: [p(-1, 0)] })!;
    expect(path).not.toBeNull();
    expect(legalEnds(path, [p(-1, 0)])).toBe(true);
    expect(upright(path)).toBe(true);
    expect(path[0]).toEqual(p(-40, 0));
    expect(path[path.length - 1]).toEqual(p(120, 0));
  });

  it('shifts a wire that would run along another one', () => {
    const avoid = [[p(100, -100), p(100, 100)]];
    const path = clearRoute(p(0, -60), p(200, 60), true, true, { avoid })!;
    expect(path).not.toEqual([p(0, -60), p(100, -60), p(100, 60), p(200, 60)]);
    expect(overlaps(path, avoid)).toBe(false);
    expect(upright(path)).toBe(true);
  });

  it('crosses another wire where it has to', () => {
    const avoid = [[p(100, -100), p(100, 100)]];
    expect(clearRoute(p(0, 0), p(200, 0), true, true, { avoid })).toEqual([p(0, 0), p(200, 0)]);
  });

  it('finds a way round when the simple shapes are all taken', () => {
    // Pins at (0, 0) and (200, 0), both pointing up; the straight line and the shapes below are taken.
    const avoid = [[p(-200, 0), p(400, 0)]];
    const path = clearRoute(p(0, 0), p(200, 0), true, true, { outFrom: [p(0, -1)], outTo: [p(0, -1)], avoid })!;
    expect(path).not.toBeNull();
    expect(overlaps(path, avoid)).toBe(false);
    expect(legalEnds(path, [p(0, -1)], [p(0, -1)])).toBe(true);
  });

  it('gives none when every way is shut', () => {
    // A pin pointing left at (0, 0), shut in by wires on every side but the part's.
    const avoid = [
      [p(-20, -20), p(-20, 20)],
      [p(-20, -20), p(20, -20)],
      [p(-20, 20), p(20, 20)],
      [p(0, 0), p(-20, 0)],
      [p(0, 0), p(0, -20)],
      [p(0, 0), p(0, 20)],
    ];
    expect(clearRoute(p(0, 0), p(200, 0), true, true, { outFrom: [p(-1, 0)], avoid })).toBeNull();
  });
});

describe('clearDrawnPath', () => {
  it('draws the L into the open as before', () => {
    expect(clearDrawnPath(p(0, 0), p(80, 40), true, false, { from: null, to: null }, {})).toEqual([p(0, 0), p(80, 0), p(80, 40)]);
  });
  it('does not draw from a left pin straight to the right through its part', () => {
    const path = clearDrawnPath(p(-40, 0), p(120, 0), true, false, { from: true, to: null }, { outFrom: [p(-1, 0)] })!;
    expect(legalEnds(path, [p(-1, 0)])).toBe(true);
  });
  it('does not lay a second wire along the first one out of the same pin', () => {
    const avoid = [[p(40, 0), p(120, 0)]];
    const path = clearDrawnPath(p(40, 0), p(200, 0), true, false, { from: true, to: null }, { outFrom: [p(1, 0)], avoid })!;
    expect(overlaps(path, avoid)).toBe(false);
  });
});

describe('wires that follow a part keep the rules', () => {
  // R1's pins at (-40, 0) and (40, 0); R2's at (160, 0) and (240, 0); W1 joins R1 to R2.
  const r1 = resistor('R1', 0, 0);
  const r2 = resistor('R2', 200, 0);
  const w1 = wire('W1', p(40, 0), p(160, 0));

  it('goes round R2 when R2 is moved to the left of R1', () => {
    const elements = [r1, r2, w1];
    const attached = attachments(elements, new Set(['R2']), ends);
    const moved = followed(movedBy(elements, new Map([['R2', r2]]), -400, 0), attached, ends);
    const path = wirePoints(moved[2]);
    expect(legalEnds(path, pinOutwardsAt(moved, path[0], ends), pinOutwardsAt(moved, path[path.length - 1], ends))).toBe(true);
    expect(faultsAdded(elements, moved, ends)).toBe(false);
  });

  it('keeps clear of a wire beside it', () => {
    // W2 runs from R1's right pin up and over; R2 moved up would lay W1 along W2's upright piece.
    const w2 = wire('W2', p(40, 0), p(40, -200));
    const elements = [r1, r2, w1, w2].map((e) => (e.id === 'W1' ? wire('W1', p(40, 0), p(160, 0)) : e));
    const attached = attachments(elements, new Set(['R2']), ends);
    const moved = followed(movedBy(elements, new Map([['R2', r2]]), -120, -120), attached, ends);
    expect(wiringFaults(moved, ends).size).toBe(0);
  });

  it('finds a wire moved onto another one', () => {
    const w2 = wire('W2', p(0, 100), p(200, 100));
    const w3 = wire('W3', p(0, 140), p(200, 140));
    const elements = [w2, w3];
    const moved = movedBy(elements, new Map([['W3', w3]]), 40, -40);
    expect(faultsAdded(elements, moved, ends)).toBe(true);
  });
});
