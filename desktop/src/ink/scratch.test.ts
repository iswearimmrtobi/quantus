import { describe, expect, it } from 'vitest';
import { isScratch } from './scratch';
import type { XY } from './strokes';
import { circle, coil, ellipse, line, scribble, zigzag } from './synthetic';

/** RInk's test scribble: `passes` strokes `length` long, turned by `angle`, drifting `height` across. */
function rinkScribble(passes: number, length: number, height: number, angle: number): XY[] {
  const n = passes * 24;
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const along = length * (0.5 - 0.5 * Math.cos(Math.PI * passes * t));
    const across = height * t + 0.15 * height * Math.sin(2 * Math.PI * 1.3 * t);
    return { x: 100 + along * Math.cos(angle) - across * Math.sin(angle), y: 50 + along * Math.sin(angle) + across * Math.cos(angle) };
  });
}

const poly = (corners: [number, number][]): XY[] =>
  corners.flatMap(([x, y], i) => {
    if (i === corners.length - 1) return [{ x, y }];
    const [nx, ny] = corners[i + 1];
    return Array.from({ length: 10 }, (_, k) => ({ x: x + ((nx - x) * k) / 10, y: y + ((ny - y) * k) / 10 }));
  });

describe('isScratch', () => {
  it('takes scribbles at any angle', () => {
    for (let seed = 0; seed < 40; seed++) {
      const passes = 5 + (seed % 6);
      expect(isScratch(rinkScribble(passes, 120, 30, seed * 0.37)), `seed ${seed}`).toBe(true);
    }
    for (let seed = 1; seed <= 10; seed++) expect(isScratch(scribble({ x: 0, y: 0 }, 60, 30, 6, { seed })), `synthetic ${seed}`).toBe(true);
  });

  it('wants enough turns and size', () => {
    expect(isScratch(rinkScribble(4, 120, 30, 0))).toBe(false);
    expect(isScratch(rinkScribble(8, 12, 6, 0))).toBe(false);
    // The same, zoomed in: the size counts on the screen.
    expect(isScratch(rinkScribble(8, 12, 6, 0), 4)).toBe(true);
    expect(isScratch([])).toBe(false);
    expect(isScratch(Array.from({ length: 5 }, () => ({ x: 0, y: 0 })))).toBe(false);
  });

  it('takes no symbol for a scribble: zigzags, coils, circles, lines', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const hand = { seed };
      expect(isScratch(zigzag({ x: 0, y: 0 }, { x: 80, y: 0 }, 6, 10, hand)), `zigzag ${seed}`).toBe(false);
      expect(isScratch(zigzag({ x: 0, y: 0 }, { x: 40, y: 40 }, 4, 8, hand)), `diagonal zigzag ${seed}`).toBe(false);
      expect(isScratch(coil({ x: 0, y: 0 }, { x: 80, y: 0 }, 4, 8, hand)), `coil ${seed}`).toBe(false);
      expect(isScratch(circle({ x: 0, y: 0 }, 20, hand)), `circle ${seed}`).toBe(false);
      expect(isScratch(ellipse({ x: 0, y: 0 }, 40, 10, 0.3, hand)), `ellipse ${seed}`).toBe(false);
      expect(isScratch(line({ x: 0, y: 0 }, { x: 80, y: 20 }, hand)), `line ${seed}`).toBe(false);
    }
  });

  it('takes no letter that turns back for a scribble', () => {
    const letters = {
      W: poly([[0, 0], [5, 40], [10, 10], [15, 40], [20, 0]]),
      M: poly([[0, 40], [2, 0], [10, 30], [18, 0], [20, 40]]),
      Z: poly([[0, 0], [40, 0], [0, 30], [40, 30]]),
      www: poly([[0, 0], [5, 15], [10, 0], [15, 15], [20, 0], [25, 15], [30, 0], [35, 15], [40, 0], [45, 15], [50, 0], [55, 15], [60, 0]]),
    };
    for (const [name, points] of Object.entries(letters)) expect(isScratch(points), name).toBe(false);
  });
});
