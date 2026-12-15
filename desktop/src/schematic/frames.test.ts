import { describe, expect, it } from 'vitest';
import { wireBetween, type Placeable, type Point, type Rect } from './geometry';
import { cleanFrames, crossingFrames, FRAME_MARGIN, frameAround, frameLayouts, hiddenByFrames, renamed, renamedInFrames, type Frame, type FrameKit } from './frames';

/** An upright two-pin part 80 long, its body 14 wide. */
const part = (id: string, x: number, y: number): Placeable => ({ id, kind: 'resistor', x, y, rotation: 1 });
const pins = (e: Placeable): Point[] => (e.kind === 'wire' ? [{ x: e.x, y: e.y }, { x: e.x2!, y: e.y2! }] : [{ x: e.x, y: e.y - 40 }, { x: e.x, y: e.y + 40 }]);
const kit: FrameKit<Placeable> = {
  pins,
  obstacles: (e): Rect[] => (e.kind === 'wire' ? [] : [{ x: e.x - 7, y: e.y - 40, w: 14, h: 80 }]),
};
const w = (id: string, ax: number, ay: number, bx: number, by: number) => wireBetween(id, { x: ax, y: ay }, { x: bx, y: by });

// A source V on the left, a load R on the right, joined by two wires.
const circuit = [part('V', 0, 40), part('R', 200, 40), w('W1', 0, 0, 200, 0), w('W2', 0, 80, 200, 80)];

describe('frames', () => {
  it('makes a frame around a selection with its terminals named in drawing order', () => {
    expect(frameAround(circuit, ['V'], kit, 'Battery', [])).toEqual({
      id: 'F1',
      label: 'Battery',
      members: ['V'],
      terminals: [
        { part: 'V', pin: 0, name: 'A' },
        { part: 'V', pin: 1, name: 'B' },
      ],
    });
  });

  it('is drawn around its members with a margin, the terminals where the wires leave it', () => {
    const frame = frameAround(circuit, ['V'], kit, 'Battery', []);
    const [layout] = frameLayouts([frame], circuit, kit);
    expect(layout.rect).toEqual({ x: -7 - FRAME_MARGIN, y: -FRAME_MARGIN, w: 14 + 2 * FRAME_MARGIN, h: 80 + 2 * FRAME_MARGIN });
    // The pins sit on the wires inside the frame; the dots go to its right edge.
    expect(layout.terminals.map((t) => t.dot)).toEqual([
      { x: 7 + FRAME_MARGIN, y: 0 },
      { x: 7 + FRAME_MARGIN, y: 80 },
    ]);
    expect(layout.terminals.map((t) => t.anchor)).toEqual(['start', 'start']);
  });

  it('puts the label on the right when a wire leaves through the left of the top edge', () => {
    const up = [...circuit, w('W3', -10, 40, -10, -60)];
    const frame: Frame = { id: 'F1', label: 'Load and more', members: ['V', 'R', 'W1', 'W2'], terminals: [] };
    const [layout] = frameLayouts([frame], up, kit);
    expect(layout.label.x + layout.label.w).toBeCloseTo(layout.rect.x + layout.rect.w - 10);
  });

  it('goes around the frames nested in it, and finds frames that cross', () => {
    const inner: Frame = { id: 'F1', label: 'Battery', members: ['V'], terminals: [] };
    const outer: Frame = { id: 'F2', label: 'Supply', members: ['V', 'W1'], terminals: [] };
    const crossing: Frame = { id: 'F3', label: 'Odd', members: ['V', 'R'], terminals: [] };
    const layouts = frameLayouts([inner, outer, crossing], circuit, kit);
    const [a, b] = layouts;
    expect(b.rect.x).toBeLessThanOrEqual(a.rect.x - FRAME_MARGIN);
    expect(b.rect.y).toBeLessThanOrEqual(a.rect.y - FRAME_MARGIN);
    expect(crossingFrames(layouts.slice(0, 2))).toEqual([]);
    expect(crossingFrames(layouts)).toEqual([['F2', 'F3']]);
  });

  it('keeps an empty placeholder at its box, hides what closed frames hold, and drops what is gone', () => {
    const placeholder: Frame = { id: 'F1', label: '?', members: [], terminals: [], closed: true, box: { x: 0, y: 0, w: 60, h: 60 } };
    const closed: Frame = { id: 'F2', label: 'Battery', members: ['V', 'X'], terminals: [{ part: 'X', pin: 0 }], closed: true };
    expect(frameLayouts([placeholder], circuit, kit)[0].rect).toEqual(placeholder.box);
    expect(hiddenByFrames([placeholder, closed])).toEqual(new Set(['V', 'X']));
    expect(cleanFrames([placeholder, closed, { id: 'F3', label: 'Gone', members: ['X'], terminals: [] }], circuit)).toEqual([
      placeholder,
      { ...closed, members: ['V'], terminals: [] },
    ]);
  });
});

describe('frame terminal names', () => {
  it('names the terminals as typed, comma-separated; the ones left over are unnamed', async () => {
    const { namesText, withNames } = await import('./FrameInspector');
    const frame = frameAround(circuit, ['V'], kit, 'Battery', []);
    expect(namesText(frame)).toBe('A, B');
    expect(withNames(frame, 'plus , ').terminals).toEqual([
      { part: 'V', pin: 0, name: 'plus' },
      { part: 'V', pin: 1 },
    ]);
  });
});

describe('frame labels to choose from', () => {
  it('offers the labels, after the current one where it is not among them', async () => {
    const { labelOptions } = await import('./FrameInspector');
    expect(labelOptions(['Battery', 'Lamp'], 'Lamp')).toEqual(['Battery', 'Lamp']);
    expect(labelOptions(['Battery', 'Lamp'], '')).toEqual(['', 'Battery', 'Lamp']);
    expect(labelOptions(['Battery', 'Lamp'], 'Device')).toEqual(['Device', 'Battery', 'Lamp']);
  });
});

describe('renamed', () => {
  it('names a part anew in the drawing and its frames, and refuses a name taken or no name', () => {
    const frame = { id: 'F1', label: 'Load', members: ['R'], terminals: [] };
    expect(renamed(circuit, [frame], 'R', 'R7')).toEqual({ elements: circuit.map((e) => (e.id === 'R' ? { ...e, id: 'R7' } : e)), frames: [{ ...frame, members: ['R7'] }] });
    expect(renamed(circuit, [frame], 'R', 'V')).toBeNull();
    expect(renamed(circuit, [frame], 'R', '7R')).toBeNull();
    expect(renamed(circuit, [frame], 'R', 'R')).toEqual({ elements: circuit, frames: [frame] });
  });
});

describe('renamedInFrames', () => {
  it('renames a part in the members and terminals of its frames', () => {
    const frame = { id: 'F1', label: 'Battery', members: ['V1', 'R1', 'W1'], terminals: [{ part: 'R1', pin: 1, name: 'A' }] };
    expect(renamedInFrames([frame], 'R1', 'Ri')).toEqual([{ ...frame, members: ['V1', 'Ri', 'W1'], terminals: [{ part: 'Ri', pin: 1, name: 'A' }] }]);
  });
});
