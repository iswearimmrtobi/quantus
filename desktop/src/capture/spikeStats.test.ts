import { describe, expect, it } from 'vitest';
import { newStats, quantile, record, recordLatency, report, summary, type Sample } from './spikeStats';

const sample = (change: Partial<Sample>): Sample => ({
  type: 'pointermove',
  pointerType: 'pen',
  pointerId: 1,
  time: 0,
  buttons: 1,
  button: -1,
  pressure: 0.5,
  tiltX: 0,
  tiltY: 0,
  twist: 0,
  width: 1,
  height: 1,
  coalesced: null,
  predicted: null,
  ...change,
});

describe('pen spike', () => {
  it('counts a stroke, its rates and coalesced samples', () => {
    const stats = newStats();
    record(stats, sample({ type: 'pointerdown', button: 0, time: 0, pressure: 0.2 }));
    for (let i = 1; i <= 10; i++) record(stats, sample({ time: i * 10, pressure: 0.2 + i * 0.01, coalesced: 2, predicted: 1 }));
    record(stats, sample({ type: 'pointerup', time: 100, buttons: 0, button: 0, pressure: 0 }));
    const s = summary(stats.types.pen);
    expect(s.downs).toBe(1);
    expect(s.eventRate).toBe(100);
    expect(s.sampleRate).toBe(200);
    expect(s.coalescedPerEvent).toBe(2);
    expect(s.predictedPerEvent).toBe(1);
    expect(s.pressureLevels).toBe(11);
    expect(s.button).toEqual([0]);
  });

  it('tells hover, tilt and the eraser', () => {
    const stats = newStats();
    record(stats, sample({ buttons: 0, pressure: 0 }));
    record(stats, sample({ buttons: 32, tiltX: 20 }));
    const s = summary(stats.types.pen);
    expect(s.hover).toBe(1);
    expect(s.tilt).toBe(true);
    expect(s.twist).toBe(false);
    expect(s.buttons).toEqual([0, 32]);
  });

  it('counts touches while the pen is down or just lifted', () => {
    const stats = newStats();
    record(stats, sample({ type: 'pointerdown', time: 0 }));
    record(stats, sample({ type: 'pointerdown', pointerType: 'touch', pointerId: 5, time: 10 }));
    record(stats, sample({ type: 'pointerup', time: 20, buttons: 0 }));
    record(stats, sample({ type: 'pointerdown', pointerType: 'touch', pointerId: 6, time: 900 }));
    record(stats, sample({ type: 'pointerdown', pointerType: 'touch', pointerId: 7, time: 5000 }));
    expect(stats.touchesNearPen).toBe(2);
  });

  it('gives quantiles of the latencies', () => {
    const stats = newStats();
    for (const ms of [5, 1, 3, 2, 4]) recordLatency(stats, 'pen', ms);
    expect(summary(stats.types.pen).latencyMedian).toBe(3);
    expect(quantile([], 0.5)).toBeNull();
    expect(report(stats, { platform: 'test' }).types.pen.latencyP95).toBe(5);
  });
});
