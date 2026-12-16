import { describe, expect, it } from 'vitest';
import { wireBetween, type Placeable, type Point, type Rect } from './geometry';
import { facesOf, inLasso, tapTarget, type TapKind, type TapKit } from './taps';

/** A two-pin part 80 long, across (rotation 0) or upright (1). */
const part = (id: string, x: number, y: number, rotation = 0): Placeable => ({ id, kind: 'resistor', x, y, rotation });
const pins = (e: Placeable): Point[] =>
  e.kind === 'wire' ? [{ x: e.x, y: e.y }, { x: e.x2!, y: e.y2! }] : e.rotation ? [{ x: e.x, y: e.y - 40 }, { x: e.x, y: e.y + 40 }] : [{ x: e.x - 40, y: e.y }, { x: e.x + 40, y: e.y }];
const kit: TapKit<Placeable> = {
  pins,
  joining: (elements) => elements.filter((e) => e.kind === 'wire').map((e) => [{ x: e.x, y: e.y }, { x: e.x2!, y: e.y2! }]),
  body: (e): Rect => (e.rotation ? { x: e.x - 7, y: e.y - 20, w: 14, h: 40 } : { x: e.x - 20, y: e.y - 7, w: 40, h: 14 }),
};
const w = (id: string, ax: number, ay: number, bx: number, by: number) => wireBetween(id, { x: ax, y: ay }, { x: bx, y: by });

// Two meshes side by side: R1 on the left, R2 in the middle, R3 on the right; wires along the top and bottom.
const ladder = [
  part('R1', 0, 40, 1),
  part('R2', 80, 40, 1),
  part('R3', 160, 40, 1),
  w('W1', 0, 0, 80, 0),
  w('W2', 80, 0, 160, 0),
  w('W3', 0, 80, 80, 80),
  w('W4', 80, 80, 160, 80),
];
const ALL = new Set<TapKind>(['node', 'part', 'wire', 'face']);

describe('faces', () => {
  it('finds the inner faces of a drawing and what lies around them', () => {
    const faces = facesOf(ladder, pins);
    expect(faces).toHaveLength(2);
    expect(faces.map((f) => [...f.members].sort())).toEqual(
      expect.arrayContaining([
        ['R1', 'R2', 'W1', 'W3'],
        ['R2', 'R3', 'W2', 'W4'],
      ]),
    );
    expect(faces.map((f) => f.area)).toEqual([6400, 6400]);
  });

  it('splits a wire where another one starts in its middle', () => {
    const tee = [part('R1', 0, 40, 1), part('R2', 80, 40, 1), w('W1', 0, 0, 160, 0), w('W3', 0, 80, 80, 80)];
    expect(facesOf(tee, pins).map((f) => [...f.members].sort())).toEqual([['R1', 'R2', 'W1', 'W3']]);
  });

  it('finds none in an open drawing', () => {
    expect(facesOf([part('R1', 0, 0), w('W1', 40, 0, 120, 0)], pins)).toEqual([]);
  });
});

describe('taps', () => {
  const faces = facesOf(ladder, pins);
  const hit = (x: number, y: number, radius = 8, kinds = ALL) => tapTarget(kit, ladder, faces, { x, y }, radius, kinds);

  it('hits a node first, then the nearest part or wire, then the face', () => {
    expect(hit(82, 3)).toEqual({ kind: 'node', point: { x: 80, y: 0 } });
    expect(hit(5, 40)).toMatchObject({ kind: 'part', element: { id: 'R1' } });
    expect(hit(40, 4)).toMatchObject({ kind: 'wire', element: { id: 'W1' }, point: { x: 40, y: 0 } });
    expect(hit(40, 40)).toMatchObject({ kind: 'face', face: { members: expect.arrayContaining(['R1', 'R2']) } });
    expect(hit(300, 300)).toBeNull();
  });

  it('only finds the kinds asked for, within the radius', () => {
    expect(hit(82, 3, 8, new Set(['wire']))).toMatchObject({ kind: 'wire', element: { id: 'W2' } });
    expect(hit(40, 20, 8)).toMatchObject({ kind: 'face' });
    // A finger's radius reaches the wire.
    expect(hit(40, 20, 22)).toMatchObject({ kind: 'wire', element: { id: 'W1' } });
  });

  it('lets a finger beside a part grab it, as the editor does for a press on empty canvas', () => {
    const grabbed = new Set<TapKind>(['part', 'wire']);
    // 15 px right of R1's body (x −7…7): missed by the mouse's radius, reached by a finger's.
    expect(hit(22, 40, 8, grabbed)).toBeNull();
    expect(hit(22, 40, 22, grabbed)).toMatchObject({ kind: 'part', element: { id: 'R1' } });
  });
});

describe('inLasso', () => {
  // A square loop from (-60, -20) to (60, 20), as a pen draws it.
  const loop = [{ x: -60, y: -20 }, { x: 60, y: -20 }, { x: 60, y: 20 }, { x: -60, y: 20 }, { x: -58, y: -18 }];

  it('chooses the parts with their place or a pin inside the loop', () => {
    expect(inLasso([part('R1', 0, 0), part('R2', 200, 0), part('R3', 90, 0)], loop, pins)).toEqual(['R1', 'R3']);
  });

  it('chooses nothing unless a part lies wholly inside: a loop round a pin or across a part is ink', () => {
    expect(inLasso([part('R1', 90, 0)], loop, pins)).toEqual([]);
    expect(inLasso([part('R1', 0, 0), part('R2', 90, 0)], loop, pins)).toEqual(['R1', 'R2']);
  });

  it('chooses nothing in a loop around empty canvas', () => {
    expect(inLasso([part('R1', 300, 300)], loop, pins)).toEqual([]);
  });
});
