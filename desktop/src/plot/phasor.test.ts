import { describe, expect, it } from 'vitest';
import { division, place, reach, tip, type Phasor } from './phasor';

const voltage = (label: string, magnitude: number, degrees: number, fixed = false): Phasor => ({ label, magnitude, degrees, kind: 'voltage', fixed });
const near = (p: { x: number; y: number }, x: number, y: number) => {
  expect(p.x).toBeCloseTo(x, 12);
  expect(p.y).toBeCloseTo(y, 12);
};

describe('tip', () => {
  it('turns counter-clockwise from the real axis', () => {
    near(tip(voltage('U', 2, 0)), 2, 0);
    near(tip(voltage('U', 2, 90)), 0, 2);
    near(tip(voltage('U', 2, -90)), 0, -2);
    near(tip(voltage('U', Math.SQRT2, 45)), 1, 1);
  });
});

describe('place', () => {
  // A series RLC: U_R = 1 ∠ 0°, U_L = 2 ∠ 90°, U_C = 1 ∠ −90°, and the source U = √2 ∠ 45°.
  const phasors = [voltage('U', Math.SQRT2, 45, true), voltage('U_R', 1, 0), voltage('U_L', 2, 90), voltage('U_C', 1, -90)];

  it('starts every arrow at the origin unless chained', () => {
    for (const p of place(phasors, false)) near(p.from, 0, 0);
  });

  it('chains the free ones head to tail, so they end on the fixed one', () => {
    const placed = place(phasors, true);
    near(placed[0].from, 0, 0);
    near(placed[1].from, 0, 0);
    near(placed[2].from, 1, 0);
    near(placed[3].from, 1, 2);
    near(placed[3].to, placed[0].to.x, placed[0].to.y);
  });

  it('chains each kind on its own', () => {
    const current: Phasor = { label: 'I', magnitude: 1, degrees: 0, kind: 'current' };
    const placed = place([voltage('U_1', 1, 0), current, voltage('U_2', 1, 0)], true);
    near(placed[1].from, 0, 0);
    near(placed[2].from, 1, 0);
  });
});

describe('reach', () => {
  it('is the farthest point of the kind, a chain included', () => {
    const placed = place([voltage('a', 3, 0), voltage('b', 4, 90)], true);
    expect(reach(placed, 'voltage')).toBeCloseTo(5, 12);
    expect(reach(placed, 'current')).toBe(0);
  });
});

describe('division', () => {
  it('is 1, 2 or 5 times a power of ten that reaches', () => {
    expect(division(10, 4)).toBe(5);
    expect(division(8, 4)).toBe(2);
    expect(division(4, 4)).toBe(1);
    expect(division(4.1, 4)).toBe(2);
    expect(division(0.03, 4)).toBe(0.01);
    expect(division(230 * Math.SQRT2, 4)).toBe(100);
  });

  it('is 1 with nothing to reach', () => {
    expect(division(0, 4)).toBe(1);
    expect(division(NaN, 4)).toBe(1);
  });
});
