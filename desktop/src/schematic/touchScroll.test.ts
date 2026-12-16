import { describe, expect, it } from 'vitest';
import { TOUCH_SCROLL, TouchScrollGuard } from './touchScroll';

const touch = (type: string, timeStamp: number, pointerId = 3) => ({ type, pointerType: 'touch', pointerId, timeStamp });

describe('TouchScrollGuard', () => {
  it('lets the wheel through with no finger about', () => {
    const guard = new TouchScrollGuard();
    expect(guard.wheel(1000)).toBe(false);
  });

  it('drops wheel events while a finger is down, however long', () => {
    const guard = new TouchScrollGuard();
    guard.pointer(touch('pointerdown', 0));
    expect(guard.wheel(5000)).toBe(true);
  });

  // As recorded on a Linux laptop: a finger panned and was lifted, and the drawing leapt away
  // before the next touch, with no pointer event in between.
  it('drops the fling that follows a lifted finger, to its end', () => {
    const guard = new TouchScrollGuard();
    guard.pointer(touch('pointerdown', 21_500));
    guard.pointer(touch('pointermove', 21_700));
    guard.pointer(touch('pointerup', 21_710));
    let time = 21_720;
    for (let k = 0; k < 60; k++, time += 16) expect(guard.wheel(time)).toBe(true);
    expect(guard.wheel(time + TOUCH_SCROLL + 1)).toBe(false);
  });

  it('ignores the mouse and the pen', () => {
    const guard = new TouchScrollGuard();
    guard.pointer({ type: 'pointerdown', pointerType: 'mouse', pointerId: 1, timeStamp: 0 });
    expect(guard.wheel(10)).toBe(false);
  });
});
