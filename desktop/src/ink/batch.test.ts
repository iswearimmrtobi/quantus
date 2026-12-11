import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clusters, continues, InkBatch } from './batch';
import { INK_PARAMS } from './params';
import type { Stroke } from './strokes';

/** A stroke through `xy`, drawn from `t0` ms on, 10 ms a point. */
const stroke = (t0: number, ...xy: [number, number][]): Stroke => xy.map(([x, y], i) => ({ x, y, t: t0 + 10 * i, p: 0.5 }));

describe('the batch', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = () => {
    const flushed: Stroke[][] = [];
    const changes: number[] = [];
    const batch = new InkBatch({ flush: (s) => flushed.push(s), change: (p) => changes.push(p.length) }, 500);
    return { batch, flushed, changes };
  };

  it('is read the pause after the last stroke, all strokes at once', () => {
    const { batch, flushed, changes } = make();
    batch.add(stroke(0, [0, 0], [1, 1]));
    vi.advanceTimersByTime(400);
    batch.add(stroke(400, [5, 5], [6, 6]));
    vi.advanceTimersByTime(400);
    expect(flushed).toEqual([]);
    expect(batch.pending).toHaveLength(2);
    vi.advanceTimersByTime(100);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]).toHaveLength(2);
    expect(batch.pending).toEqual([]);
    expect(changes).toEqual([1, 2, 0]);
  });

  it('waits while the pen is down, longer while it hovers, and the pause once it is away', () => {
    const flushed: Stroke[][] = [];
    const batch = new InkBatch({ flush: (s) => flushed.push(s) }, 500, 1500);
    batch.add(stroke(0, [0, 0], [1, 1]));
    // The next stroke takes long to draw: nothing is read under it.
    batch.pen('down');
    vi.advanceTimersByTime(2000);
    expect(flushed).toEqual([]);
    batch.pen('away');
    batch.add(stroke(2000, [5, 5], [6, 6]));
    batch.pen('hovering');
    vi.advanceTimersByTime(1400);
    expect(flushed).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]).toHaveLength(2);
    // Hovering, then taken away: the pause from then.
    batch.add(stroke(5000, [9, 9]));
    vi.advanceTimersByTime(1000);
    batch.pen('away');
    vi.advanceTimersByTime(400);
    expect(flushed).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(flushed).toHaveLength(2);
  });

  it('is read at once when flushed, and not again by the timer', () => {
    const { batch, flushed } = make();
    batch.add(stroke(0, [0, 0]));
    batch.flush();
    expect(flushed).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(flushed).toHaveLength(1);
    // Nothing pending: a flush reads nothing.
    batch.flush();
    expect(flushed).toHaveLength(1);
  });

  it('drops the last pending stroke, and with none left reads nothing', () => {
    const { batch, flushed } = make();
    expect(batch.dropLast()).toBe(false);
    const a = stroke(0, [0, 0]);
    batch.add(a);
    batch.add(stroke(100, [9, 9]));
    expect(batch.dropLast()).toBe(true);
    expect(batch.pending).toEqual([a]);
    vi.advanceTimersByTime(500);
    expect(flushed).toEqual([[a]]);
    batch.add(stroke(0, [1, 1]));
    batch.dropLast();
    vi.advanceTimersByTime(1000);
    expect(flushed).toHaveLength(1);
  });

  it('drops the strokes a scribble cancels, and with none left reads nothing', () => {
    const { batch, flushed } = make();
    const [a, b, c] = [stroke(0, [0, 0]), stroke(100, [9, 9]), stroke(200, [5, 5])];
    expect(batch.drop([a])).toBe(false);
    batch.add(a);
    batch.add(b);
    expect(batch.drop([a, c])).toBe(true);
    expect(batch.pending).toEqual([b]);
    batch.drop([b]);
    vi.advanceTimersByTime(1000);
    expect(flushed).toEqual([]);
  });

  it('forgets the pending strokes when cleared, and ignores empty strokes', () => {
    const { batch, flushed } = make();
    batch.add([]);
    expect(batch.pending).toEqual([]);
    batch.add(stroke(0, [0, 0]));
    batch.clear();
    vi.advanceTimersByTime(1000);
    expect(flushed).toEqual([]);
  });
});

describe('clusters', () => {
  it('keeps strokes drawn close together, and parts those far apart', () => {
    const a = stroke(0, [0, 0], [20, 0]);
    const b = stroke(100, [30, 0], [30, 20]);
    const far = stroke(200, [300, 300], [320, 300]);
    expect(clusters([a, b, far], 1)).toEqual([[a, b], [far]]);
  });

  it('measures the gap on screen: zoomed in, the same strokes come apart', () => {
    const a = stroke(0, [0, 0], [10, 0]);
    const b = stroke(100, [40, 0], [50, 0]);
    expect(clusters([a, b], 1)).toHaveLength(1);
    expect(clusters([a, b], 2)).toHaveLength(2);
  });

  it('parts strokes drawn long apart, and joins through others', () => {
    const a = stroke(0, [0, 0], [10, 0]);
    const late = stroke(10 + INK_PARAMS.clusterTime + 1, [15, 0], [25, 0]);
    expect(clusters([a, late], 1)).toHaveLength(2);
    // A chain: a – b – c, a and c far from each other.
    const b = stroke(100, [35, 0], [60, 0]);
    const c = stroke(200, [90, 0], [120, 0]);
    expect(clusters([a, b, c], 1)).toEqual([[a, b, c]]);
  });

  it('looks at the points, not only the boxes', () => {
    // An L whose box covers a stroke far from its lines.
    const l = stroke(0, [0, 0], [0, 200], [200, 200]);
    const inside = stroke(100, [150, 50], [160, 50]);
    expect(clusters([l, inside], 1)).toHaveLength(2);
  });

  it('orders clusters by their first stroke', () => {
    const a = stroke(0, [500, 500]);
    const b = stroke(100, [0, 0]);
    const c = stroke(200, [505, 505]);
    expect(clusters([a, b, c], 1)).toEqual([[a, c], [b]]);
  });
});

describe('continues', () => {
  const lead = stroke(0, [0, 0], [20, 0]);
  it('when a fresh stroke clusters with one read', () => {
    expect(continues([lead], [stroke(1500, [25, 0], [40, 0])], 1)).toBe(true);
  });
  it('not when it is far off or late', () => {
    expect(continues([lead], [stroke(1500, [300, 0], [320, 0])], 1)).toBe(false);
    expect(continues([lead], [stroke(INK_PARAMS.clusterTime + 500, [25, 0], [40, 0])], 1)).toBe(false);
  });
  it('not with nothing read', () => {
    expect(continues([], [lead], 1)).toBe(false);
  });
});
