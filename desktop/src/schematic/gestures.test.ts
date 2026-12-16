import { describe, expect, it } from 'vitest';
import { closedLoop, forgetTouches, HOLD, isPenBounce, isTap, pinched, withinSlop } from './gestures';
import type { View } from './view';

/** Where the drawing point `p` lies on the canvas in `view`. */
const onCanvas = (view: View, p: { x: number; y: number }) => ({ x: view.x + p.x * view.zoom, y: view.y + p.y * view.zoom });
/** The drawing point under the canvas point `c` in `view`. */
const inDrawing = (view: View, c: { x: number; y: number }) => ({ x: (c.x - view.x) / view.zoom, y: (c.y - view.y) / view.zoom });

describe('pinch', () => {
  const origin: View = { x: 30, y: -10, zoom: 1.5 };

  it('pans with the midpoint when the fingers keep their distance', () => {
    const view = pinched(
      origin,
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      [
        { x: 140, y: 80 },
        { x: 240, y: 80 },
      ],
    );
    expect(view).toEqual({ x: 70, y: -30, zoom: 1.5 });
  });

  it('zooms by the spread, the point under the midpoint staying under it', () => {
    const from: [{ x: number; y: number }, { x: number; y: number }] = [
      { x: 100, y: 100 },
      { x: 200, y: 200 },
    ];
    const under = inDrawing(origin, { x: 150, y: 150 });
    const to: typeof from = [
      { x: 60, y: 90 },
      { x: 260, y: 290 },
    ];
    const view = pinched(origin, from, to);
    expect(view.zoom).toBeCloseTo(3);
    const now = onCanvas(view, under);
    expect(now.x).toBeCloseTo(160);
    expect(now.y).toBeCloseTo(190);
  });

  it('keeps the zoom within its limits, still pinned at the midpoint', () => {
    const view = pinched(
      origin,
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      [
        { x: 0, y: 0 },
        { x: 1000, y: 0 },
      ],
    );
    expect(view.zoom).toBe(4);
  });

  it('does not zoom when the fingers met', () => {
    const same = { x: 50, y: 50 };
    expect(pinched(origin, [same, same], [same, { x: 80, y: 50 }]).zoom).toBe(1.5);
  });

  it('tells a tap from a move', () => {
    expect(withinSlop({ x: 0, y: 0 }, { x: 2, y: 3 })).toBe(true);
    expect(withinSlop({ x: 0, y: 0 }, { x: 4, y: 0 })).toBe(false);
  });
});

describe('isTap', () => {
  it('is a tap when let go before the hold', () => {
    expect(isTap(1000, 1000 + HOLD - 1)).toBe(true);
  });
  it('is no tap once held', () => {
    expect(isTap(1000, 1000 + HOLD)).toBe(false);
  });
});

describe('closedLoop', () => {
  const square = (side: number, gap = 0) => [
    { x: 0, y: 0 },
    { x: side, y: 0 },
    { x: side, y: side },
    { x: 0, y: side },
    { x: 0, y: gap },
  ];

  it('is a loop when the end comes back to the start', () => {
    expect(closedLoop(square(50, 10), 1)).toBe(true);
  });
  it('is no loop when the end stays far from the start', () => {
    expect(closedLoop(square(50, 40), 1)).toBe(false);
  });
  it('is no loop when too small on screen', () => {
    expect(closedLoop(square(10), 1)).toBe(false);
    expect(closedLoop(square(10), 4)).toBe(true);
  });
  it('is no loop for a short stroke', () => {
    expect(closedLoop([{ x: 0, y: 0 }, { x: 5, y: 0 }], 1)).toBe(false);
  });
});

describe('isPenBounce', () => {
  const at = (...xyt: [number, number, number][]) => xyt.map(([x, y, t]) => ({ x, y, t, p: 0.5 }));
  const stroke = at([0, 0, 1000], [50, 0, 1100]);

  it('is a short touch-down right after the last stroke, at its end', () => {
    expect(isPenBounce(stroke, at([52, 3, 1111], [52.2, 3, 1123]), 1)).toBe(true);
    expect(isPenBounce(null, at([52, 3, 1111], [52.2, 3, 1123]), 1)).toBe(false);
    expect(isPenBounce(stroke, at([52, 3, 1300], [52.2, 3, 1312]), 1)).toBe(false);
  });

  it('measures the gap on the screen', () => {
    // 12 drawing px: 12 screen px at zoom 1, 24 at zoom 2.
    const next = at([62, 0, 1111], [62, 0, 1120]);
    expect(isPenBounce(stroke, next, 1)).toBe(true);
    expect(isPenBounce(stroke, next, 2)).toBe(false);
  });
});

describe('forgetTouches', () => {
  it('forgets the touches and keeps the pen and the mouse', () => {
    const pointers = new Map([
      [1, { type: 'touch' }],
      [2, { type: 'pen' }],
      [3, { type: 'touch' }],
      [4, { type: 'mouse' }],
    ]);
    expect(forgetTouches(pointers)).toEqual([1, 3]);
    expect([...pointers.keys()]).toEqual([2, 4]);
  });

  it('forgets nothing without a touch', () => {
    const pointers = new Map([[2, { type: 'pen' }]]);
    expect(forgetTouches(pointers)).toEqual([]);
    expect(pointers.size).toBe(1);
  });
});
