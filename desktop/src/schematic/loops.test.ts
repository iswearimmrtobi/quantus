import { describe, expect, it } from 'vitest';
import type { Placeable, Point } from './geometry';
import { distanceToLoop, insetPolygon, loopCircuit, loopPolygon, loopShape, mergeFaces, shapeOfLoop } from './loops';
import { facesOf } from './taps';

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

// Two meshes side by side: R1 down the left, R3 down the middle, R2 down the right, wires along
// the top and bottom; 0 to 400 across, 0 to 200 down.
const part = (id: string, a: Point, b: Point) => ({ id, kind: 'resistor', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, rotation: 0, a, b });
const wire = (id: string, a: Point, b: Point) => ({ id, kind: 'wire', x: a.x, y: a.y, x2: b.x, y2: b.y, rotation: 0 });
const ladder: (Placeable & { a?: Point; b?: Point })[] = [
  part('R1', { x: 0, y: 0 }, { x: 0, y: 200 }),
  part('R3', { x: 200, y: 0 }, { x: 200, y: 200 }),
  part('R2', { x: 400, y: 0 }, { x: 400, y: 200 }),
  wire('W1', { x: 0, y: 0 }, { x: 400, y: 0 }),
  wire('W2', { x: 0, y: 200 }, { x: 400, y: 200 }),
];
const pins = (e: Placeable & { a?: Point; b?: Point }) => (e.a && e.b ? [e.a, e.b] : []);
const faces = facesOf(ladder, pins);

describe('loopPolygon', () => {
  it('goes round a mesh by its parts, the wires found', () => {
    const ring = loopPolygon(ladder, pins, ['R1', 'R3'])!;
    expect(ring).toHaveLength(4);
    expect(ring).toContainEqual({ x: 200, y: 200 });
    expect(ring).not.toContainEqual({ x: 400, y: 0 });
  });

  it('goes round both meshes', () => {
    const ring = loopPolygon(ladder, pins, ['R1', 'R2'])!;
    expect(ring).toContainEqual({ x: 400, y: 200 });
    expect(ring).not.toContainEqual({ x: 200, y: 100 });
  });

  it('has none for parts that make no ring', () => {
    expect(loopPolygon(ladder, pins, ['R1'])).toBeNull();
  });
});

describe('mergeFaces', () => {
  it('takes two meshes together, their shared side dropping out', () => {
    expect(faces).toHaveLength(2);
    const outer = mergeFaces(faces)!;
    expect([...outer.members].sort()).toEqual(['R1', 'R2', 'W1', 'W2']);
    expect(outer.area).toBe(faces[0].area + faces[1].area);
  });

  it('has none for meshes apart', () => {
    const apart = { ...faces[1], polygon: faces[1].polygon.map((p) => ({ x: p.x + 1000, y: p.y })) };
    expect(mergeFaces([faces[0], apart])).toBeNull();
  });
});

describe('shapeOfLoop', () => {
  const circuit = loopCircuit(ladder, pins, faces);

  it('runs a loop round both meshes further in, its gap below and clear of the middle branch', () => {
    const mesh = shapeOfLoop(circuit, ['R1', 'R3'], true)!;
    const outer = shapeOfLoop(circuit, ['R1', 'R2'], true)!;
    expect(mesh.outline).toContainEqual({ x: 32, y: 32 });
    expect(outer.outline).toContainEqual({ x: 46, y: 46 });
    expect(outer.tip.y).toBe(154);
    expect(Math.abs(outer.tip.x - 200)).toBeGreaterThan(20);
  });
});

describe('distanceToLoop', () => {
  it('measures to the nearest side', () => {
    const outline = insetPolygon(rectangle, 32);
    expect(distanceToLoop(outline, { x: 100, y: 40 })).toBe(8);
  });
});
