import { describe, expect, it } from 'vitest';
import { INK_PARAMS } from './params';
import {
  boxOf,
  convexHull,
  corners,
  cubicRoots,
  debounced,
  distance,
  fitEllipse,
  isBounce,
  minAreaRect,
  outlineDistance,
  pathLength,
  radialError,
  resampled,
  simplify,
  smoothed,
  type EllipseFit,
  type OrientedRect,
  type Stroke,
  type XY,
} from './strokes';
import { box, circle, coil, ellipse, line, scribble, zigzag } from './synthetic';

const pts = (...xy: [number, number][]): XY[] => xy.map(([x, y]) => ({ x, y }));
const stroke = (...xy: [number, number][]): Stroke => xy.map(([x, y], i) => ({ x, y, t: 10 * i, p: 0.5 }));
const rotate = (v: XY, angle: number): XY => ({ x: v.x * Math.cos(angle) - v.y * Math.sin(angle), y: v.x * Math.sin(angle) + v.y * Math.cos(angle) });

describe('strokes', () => {
  it('measures the path and the box', () => {
    const s = stroke([0, 0], [3, 4], [3, 10]);
    expect(pathLength(s)).toBe(11);
    expect(boxOf(s)).toEqual({ x: 0, y: 0, w: 3, h: 10 });
    expect(boxOf([])).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });

  it('resamples to an equal spacing, keeping both ends, time and pressure interpolated', () => {
    const s: Stroke = [
      { x: 0, y: 0, t: 0, p: 0 },
      { x: 10, y: 0, t: 100, p: 1 },
      { x: 10, y: 5, t: 150, p: 1 },
    ];
    const r = resampled(s, 2);
    expect(r[0]).toEqual(s[0]);
    expect(r[r.length - 1]).toEqual(s[2]);
    // 15 px of path at 2 px: 7 steps of 2 and a last one of 1.
    expect(r.length).toBe(9);
    for (let i = 1; i < r.length - 1; i++) expect(pathLength(r.slice(i - 1, i + 1))).toBeCloseTo(2, 9);
    // Around the corner the chord is shorter than the path.
    expect(r[1]).toMatchObject({ x: 2, y: 0, t: 20, p: 0.2 });
    expect(r[6]).toMatchObject({ x: 10, y: 2 });
    expect(r[6].t).toBeCloseTo(120, 9);
  });

  it('resamples a dense stroke to fewer points and a sparse one to more', () => {
    const dense = stroke(...Array.from({ length: 101 }, (_, i): [number, number] => [i / 10, 0]));
    expect(resampled(dense, 1).map((p) => p.x)).toEqual(Array.from({ length: 11 }, (_, i) => expect.closeTo(i, 9)));
    expect(resampled(stroke([0, 0], [10, 0]), 1)).toHaveLength(11);
    expect(resampled(stroke([5, 5]), 2)).toHaveLength(1);
    expect(resampled(stroke([5, 5], [5, 5]), 2)).toHaveLength(1);
  });

  it('smooths: ends and straight lines stay, jitter is damped', () => {
    const straight = stroke([0, 0], [10, 0], [20, 0], [30, 0], [40, 0]);
    expect(smoothed(straight)).toEqual(straight);
    const jagged = stroke(...Array.from({ length: 20 }, (_, i): [number, number] => [i * 4, i % 2 ? 2 : 0]));
    const s = smoothed(jagged, 2);
    expect(s[0]).toEqual(jagged[0]);
    expect(s[19]).toEqual(jagged[19]);
    const inner = s.slice(4, -4).map((p) => p.y);
    expect(Math.max(...inner) - Math.min(...inner)).toBeLessThan(1);
    expect(smoothed(jagged, 0)).toEqual(jagged);
  });

  // RInk's `fit.rs` tests.
  it('simplify (RDP) keeps the corners only', () => {
    const l = pts([0, 0], [5, 0.1], [10, 0], [10, 5], [9.9, 10]);
    expect(simplify(l, 0.5)).toEqual(pts([0, 0], [10, 0], [9.9, 10]));
    expect(simplify(l, 0.01)).toHaveLength(5);
    // Start and end at the same spot.
    const closed = pts([0, 0], [10, 0], [10, 10], [0, 10], [0, 0]);
    expect(simplify(closed, 0.5)).toEqual(closed);
  });

  it('the hull drops inner points', () => {
    const hull = convexHull(pts([0, 0], [2, 0], [1, 1], [2, 2], [0, 2]));
    expect(hull).toHaveLength(4);
    expect(hull).not.toContainEqual({ x: 1, y: 1 });
  });

  it('finds the rectangle of a turned rectangle', () => {
    const r: OrientedRect = { center: { x: 30, y: -20 }, w: 80, h: 30, angle: 0.4 };
    const cornerPoints = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([sx, sy]) => {
      const v = rotate({ x: (sx * r.w) / 2, y: (sy * r.h) / 2 }, r.angle);
      return { x: r.center.x + v.x, y: r.center.y + v.y };
    });
    const fit = minAreaRect(cornerPoints)!;
    expect(distance(fit.center, r.center)).toBeLessThan(1e-9);
    expect(fit.w * fit.h).toBeCloseTo(r.w * r.h, 6);
    expect(Math.abs(outlineDistance(fit, cornerPoints[2]))).toBeLessThan(1e-9);
    expect(outlineDistance(fit, r.center)).toBeCloseTo(15, 9);
    expect(minAreaRect(pts([1, 1], [1, 1]))).toBeNull();
  });

  it('the ellipse fit recovers the ellipse', () => {
    const truth: EllipseFit = { center: { x: 1e4, y: -500 }, rx: 120, ry: 45, angle: Math.PI / 6 };
    const points = Array.from({ length: 60 }, (_, i) => {
      const t = (2 * Math.PI * i) / 60;
      const v = rotate({ x: truth.rx * Math.cos(t), y: truth.ry * Math.sin(t) }, truth.angle);
      return { x: truth.center.x + v.x, y: truth.center.y + v.y };
    });
    const fit = fitEllipse(points)!;
    expect(distance(fit.center, truth.center)).toBeLessThan(1e-6);
    expect(fit.rx).toBeCloseTo(truth.rx, 6);
    expect(fit.ry).toBeCloseTo(truth.ry, 6);
    expect(fit.angle).toBeCloseTo(truth.angle, 9);
    expect(points.every((p) => radialError(fit, p) < 1e-9)).toBe(true);
    // Collinear points have no ellipse.
    expect(fitEllipse(Array.from({ length: 20 }, (_, i) => ({ x: i, y: 2 * i })))).toBeNull();
  });

  it('finds the roots of a cubic', () => {
    expect(cubicRoots(-6, 11, -6).sort((a, b) => a - b)).toEqual([expect.closeTo(1, 9), expect.closeTo(2, 9), expect.closeTo(3, 9)]);
    const one = cubicRoots(0, 1, 0);
    expect(one).toHaveLength(1);
    expect(Math.abs(one[0])).toBeLessThan(1e-12);
  });
});

describe('corners and synthetic strokes', () => {
  it('a hand-drawn rectangle has four right-angled corners, at any start, gap and turn', () => {
    for (const [seed, angle, start, gap] of [
      [1, 0, 0, 0],
      [2, 0.3, 0.1, 0.03],
      [3, 1.2, 0.6, -0.05],
      [4, -0.7, 0.35, 0.02],
    ]) {
      const s = box({ x: 100, y: 50 }, 120, 60, angle, { seed, wobble: 1.5 }, { start, gap });
      const found = corners(s, INK_PARAMS);
      expect(found, `seed ${seed}`).toHaveLength(4);
      for (const c of found) expect(Math.abs(Math.abs(c.turn) - Math.PI / 2)).toBeLessThan((20 * Math.PI) / 180);
      const rect = minAreaRect(s)!;
      expect(Math.max(rect.w, rect.h)).toBeGreaterThan(110);
      expect(Math.min(rect.w, rect.h)).toBeGreaterThan(55);
    }
  });

  it('a hand-drawn circle fits an ellipse closely, and has no four right angles', () => {
    for (const seed of [1, 2, 3]) {
      const s = circle({ x: 0, y: 0 }, 40, { seed, wobble: 1 });
      const fit = fitEllipse(s)!;
      expect(distance(fit.center, { x: 0, y: 0 })).toBeLessThan(3);
      expect(fit.rx).toBeGreaterThan(36);
      expect(fit.ry).toBeLessThan(44);
      expect(s.reduce((sum, p) => sum + radialError(fit, p), 0) / s.length).toBeLessThan(0.06);
      const found = corners(s, INK_PARAMS);
      expect(found.length === 4 && found.every((c) => Math.abs(Math.abs(c.turn) - Math.PI / 2) < 0.2)).toBe(false);
    }
    const e = fitEllipse(ellipse({ x: 10, y: 10 }, 60, 25, 0.5, { seed: 9 }))!;
    expect(e.rx / e.ry).toBeGreaterThan(2);
    expect(e.angle).toBeCloseTo(0.5, 1);
  });

  it('a hand-drawn line simplifies to its ends', () => {
    const s = line({ x: 0, y: 0 }, { x: 200, y: 40 }, { seed: 5 });
    const simple = simplify(s, 0.04 * 200);
    expect(simple).toHaveLength(2);
    expect(distance(simple[1], { x: 200, y: 40 })).toBeLessThan(2);
  });

  it('a zigzag has its peaks, a coil loops back, a scribble reverses', () => {
    const z = zigzag({ x: 0, y: 0 }, { x: 120, y: 0 }, 6, 10, { seed: 1 });
    const zs = simplify(z, 2);
    // Two ends and six peaks.
    expect(zs).toHaveLength(8);
    expect(Math.max(...z.map((p) => Math.abs(p.y)))).toBeGreaterThan(9);
    const c = coil({ x: 0, y: 0 }, { x: 80, y: 0 }, 4, 10, { seed: 1 });
    const backwards = c.slice(1).filter((p, i) => p.x < c[i].x - 0.5).length;
    expect(backwards).toBeGreaterThan(c.length / 8);
    const s = scribble({ x: 0, y: 0 }, 60, 30, 8, { seed: 1 });
    let reversals = 0;
    const r = resampled(s, 4);
    for (let i = 2; i < r.length; i++) if (Math.sign(r[i].x - r[i - 1].x) * Math.sign(r[i - 1].x - r[i - 2].x) < 0) reversals++;
    expect(reversals).toBeGreaterThanOrEqual(8);
  });

  it('the same seed gives the same stroke, another one another', () => {
    const a = box({ x: 0, y: 0 }, 40, 20, 0, { seed: 3 });
    expect(box({ x: 0, y: 0 }, 40, 20, 0, { seed: 3 })).toEqual(a);
    expect(box({ x: 0, y: 0 }, 40, 20, 0, { seed: 4 })).not.toEqual(a);
    // Time goes forward.
    expect(a.every((p, i) => i === 0 || p.t > a[i - 1].t)).toBe(true);
  });

  describe('pen bounce', () => {
    // Points `[x, y, t]`, as the corpus records them (Surface, Linux).
    const at = (...xyt: [number, number, number][]): Stroke => xyt.map(([x, y, t]) => ({ x, y, t, p: 0.5 }));
    const wire = at([300, 160, 3600], [350, 160, 3700], [391.5, 161.2, 3757]);

    it('joins a stroke that touches down again right at the end', () => {
      const bounce = at([392.4, 165.2, 3768], [392.6, 165.6, 3783]);
      expect(isBounce(wire, bounce)).toBe(true);
      const out = debounced([wire, bounce]);
      expect(out).toHaveLength(1);
      expect(out[0]).toHaveLength(5);
    });

    it('keeps the dot of an i or j, which lasts longer', () => {
      const stem = at([100, 100, 0], [100, 140, 115]);
      const dot = at([101, 92, 120], [101.5, 92, 145], [101.6, 92.2, 169]);
      expect(debounced([stem, dot])).toHaveLength(2);
    });

    it('keeps a short stroke that starts later or further away', () => {
      expect(isBounce(wire, at([392, 162, 3800], [392.5, 162, 3810]))).toBe(false);
      expect(isBounce(wire, at([402, 161, 3768], [402.5, 161, 3778]))).toBe(false);
    });

    it('asks at pen-down with the first point alone', () => {
      expect(isBounce(wire, at([392, 163, 3770]))).toBe(true);
    });
  });
});
