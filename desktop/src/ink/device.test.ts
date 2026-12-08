import { describe, expect, it } from 'vitest';
import { isPen, pointerTool } from './device';

const event = (pointerType: string, button = 0, buttons = 1) => ({ pointerType, button, buttons });

describe('pointerTool', () => {
  it('reads a pen and its eraser end from the event', () => {
    expect(pointerTool(event('pen'), undefined)).toBe('pen');
    expect(pointerTool(event('pen', 5, 32), undefined)).toBe('eraser');
    expect(pointerTool(event('pen', -1, 32), undefined)).toBe('eraser');
  });

  it('takes a touch as a finger, whatever the shell says', () => {
    expect(pointerTool(event('touch'), 'pen')).toBe('touch');
  });

  it('takes a mouse event as the tool the Linux shell names', () => {
    expect(pointerTool(event('mouse'), undefined)).toBe('mouse');
    expect(pointerTool(event('mouse'), 'mouse')).toBe('mouse');
    expect(pointerTool(event('mouse'), 'pen')).toBe('pen');
    expect(pointerTool(event('mouse'), 'eraser')).toBe('eraser');
    expect(pointerTool(event('mouse'), 'something else')).toBe('mouse');
  });

  it('counts both ends as a pen', () => {
    expect(isPen(event('mouse'), 'eraser')).toBe(true);
    expect(isPen(event('pen'), undefined)).toBe(true);
    expect(isPen(event('mouse'), 'mouse')).toBe(false);
    expect(isPen(event('touch'), 'pen')).toBe(false);
  });
});
