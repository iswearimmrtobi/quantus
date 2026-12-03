import { describe, expect, it } from 'vitest';
import { distanceToLoop, faceOfLoop, insetPolygon, loopShape } from './loops';
import type { Face } from './taps';

// A 200 × 120 rectangle, clockwise on the screen, with a pin splitting the top side.
const rectangle = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 200, y: 0 },
  { x: 200, y: 120 },
  { x: 0, y: 120 },
];

describe('insetPolygon', () => {
  it('moves a rectangle inward, dropping the points on its sides', () => {
    expect(insetPolygon(rectangle, 32)).toEqual([
      { x: 32, y: 32 },
      { x: 168, y: 32 },
      { x: 168, y: 88 },
      { x: 32, y: 88 },
    ]);
  });

  it('reads a polygon given the other way round the same', () => {
    expect(insetPolygon([...rectangle].reverse(), 32)).toContainEqual({ x: 32, y: 32 });
  });

  it('moves an L-shaped face inward at its inner corner too', () => {
    const l = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 100, y: 100 },
      { x: 100, y: 200 },
      { x: 0, y: 200 },
    ];
    expect(insetPolygon(l, 20)).toContainEqual({ x: 80, y: 80 });
  });

  it('keeps a small face open', () => {
    const small = insetPolygon(
      [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
        { x: 80, y: 40 },
        { x: 0, y: 40 },
      ],
      32,
    );
    expect(small[0]).toEqual({ x: 12, y: 12 });
    expect(small[2]).toEqual({ x: 68, y: 28 });
  });
});

describe('loopShape', () => {
  it('opens clockwise in the middle of the top side, the arrow pointing right', () => {
    const shape = loopShape(rectangle, true)!;
    expect(shape.direction).toEqual({ x: 1, y: 0 });
    expect(shape.tip.y).toBe(32);
    expect(shape.tip.x).toBeLessThan(100);
    expect(shape.d.startsWith('M109 32')).toBe(true);
    expect(shape.nameAt.y).toBeGreaterThan(32);
  });

  it('turns the other way with the arrow pointing left', () => {
    const shape = loopShape(rectangle, false)!;
    expect(shape.direction).toEqual({ x: -1, y: 0 });
    expect(shape.tip.x).toBeGreaterThan(100);
    expect(shape.nameAt.y).toBeGreaterThan(32);
  });
});

describe('faceOfLoop', () => {
  const faces: Face[] = [
    { polygon: rectangle, members: ['V1', 'W1', 'R1'], area: 1 },
    { polygon: rectangle.map((p) => ({ x: p.x + 200, y: p.y })), members: ['R1', 'W2', 'R2'], area: 1 },
  ];
  const isWire = (id: string) => id.startsWith('W');

  it('finds the face by its parts, wires aside', () => {
    expect(faceOfLoop(faces, ['R1', 'R2', 'W2#b1'], isWire)).toBe(faces[1]);
    expect(faceOfLoop(faces, ['V1', 'R1'], isWire)).toBe(faces[0]);
  });

  it('has none for a loop round both meshes', () => {
    expect(faceOfLoop(faces, ['V1', 'R2'], isWire)).toBeNull();
  });
});

describe('distanceToLoop', () => {
  it('measures to the nearest side', () => {
    const outline = insetPolygon(rectangle, 32);
    expect(distanceToLoop(outline, { x: 100, y: 40 })).toBe(8);
  });
});
