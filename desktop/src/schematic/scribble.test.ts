import { describe, expect, it } from 'vitest';
import type { XY } from '../ink/strokes';
import { scribble } from '../ink/synthetic';
import type { Placeable, Rect } from './geometry';
import { scribbled, scribbledStrokes } from './scribble';

type Element = Placeable & { box?: Rect };
const part = (id: string, box: Rect): Element => ({ id, kind: 'resistor', x: box.x + box.w / 2, y: box.y + box.h / 2, rotation: 0, box });
const wire = (id: string, x: number, y: number, x2: number, y2: number): Element => ({ id, kind: 'wire', x, y, x2, y2, rotation: 0 });
const body = (e: Element) => e.box!;

/** A scribble over the box `w` × `h` about `center`, its passes going left and right. */
const over = (center: XY, w: number, h: number) => scribble(center, w, h, 6, { seed: 3, wobble: 0, jitter: 0 });

describe('scribbled', () => {
  const r1 = part('R1', { x: -30, y: -10, w: 60, h: 20 });
  const r2 = part('R2', { x: 200, y: -10, w: 60, h: 20 });

  it('deletes a part whose body it covers half of, and not one elsewhere', () => {
    expect(scribbled(body, [r1, r2], over({ x: 0, y: 0 }, 60, 24))).toEqual(['R1']);
  });

  it('leaves a part it only grazes', () => {
    expect(scribbled(body, [r1], over({ x: 40, y: 0 }, 30, 24))).toEqual([]);
  });

  it('deletes a wire it crosses twice, not one it crosses once or misses', () => {
    // The passes go across the vertical wire at x = 0.
    const vertical = wire('W1', 0, -40, 0, 40);
    const once = wire('W2', -100, 0, -100, 40);
    const far = wire('W3', 300, -40, 300, 40);
    expect(scribbled(body, [vertical, once, far], over({ x: 0, y: 0 }, 40, 30))).toEqual(['W1']);
    expect(scribbled(body, [wire('W4', 15, -40, 15, 40)], line([{ x: 0, y: 0 }, { x: 30, y: 0 }]))).toEqual([]);
  });

  it('gives a thin note an area', () => {
    const note = part('N1', { x: -20, y: 0, w: 40, h: 0 });
    expect(scribbled(body, [note], over({ x: 0, y: 0 }, 40, 20))).toEqual(['N1']);
  });

  it('deletes nothing with a stroke too small for an area', () => {
    expect(scribbled(body, [r1], [{ x: 0, y: 0 }])).toEqual([]);
  });
});

describe('scribbledStrokes', () => {
  it('cancels the pending strokes mostly under it', () => {
    const under = line([{ x: -10, y: 0 }, { x: 10, y: 0 }]);
    const half = line([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const away = line([{ x: 200, y: 0 }, { x: 220, y: 0 }]);
    const stroke = over({ x: 0, y: 0 }, 40, 20);
    expect(scribbledStrokes([under, half, away, stroke], stroke)).toEqual([under]);
  });
});

function line(points: XY[]): XY[] {
  const [a, b] = points;
  return Array.from({ length: 11 }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / 10, y: a.y + ((b.y - a.y) * k) / 10 }));
}
