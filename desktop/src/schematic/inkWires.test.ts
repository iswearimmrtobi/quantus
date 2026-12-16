import { describe, expect, it } from 'vitest';
import { ends, idealPaths, isIdealWire, type EditorElement } from '../circuit/model';
import { withPath, wireBetween, type Point } from './geometry';
import { gridPath, wireEnd, type WireKit } from './inkWires';

const p = (x: number, y: number): Point => ({ x, y });
const kit: WireKit<EditorElement> = {
  pins: ends,
  joining: idealPaths,
  newWire: (elements, from, to) => wireBetween(`W${elements.length + 1}`, from, to),
  wireJoins: isIdealWire,
  mergeable: isIdealWire,
};
const resistor = (id: string, x: number, y: number): EditorElement => ({ id, kind: 'resistor', x, y, rotation: 0 });
const wire = (id: string, ...points: Point[]): EditorElement => withPath({ id, kind: 'wire', x: 0, y: 0, rotation: 0 }, points);

describe('wireEnd', () => {
  const elements = [resistor('R1', 0, 0), wire('W1', p(200, -100), p(200, 100))];
  it('snaps onto a pin within one grid step', () => {
    expect(wireEnd(p(52, 9), elements, kit)).toEqual(p(40, 0));
  });
  it('snaps onto the middle of a wire within one grid step, on the grid', () => {
    expect(wireEnd(p(214, 33), elements, kit)).toEqual(p(200, 40));
  });
  it('snaps onto the grid elsewhere', () => {
    expect(wireEnd(p(97, 61), elements, kit)).toEqual(p(100, 60));
  });
  it('takes a pin before a wire', () => {
    expect(wireEnd(p(195, 95), [...elements, resistor('R2', 240, 100)], kit)).toEqual(p(200, 100));
  });
});

describe('gridPath', () => {
  it('lays a nearly straight line along its axis', () => {
    expect(gridPath([p(0, 0), p(100, 8)], p(0, 0), p(100, 0))).toEqual([p(0, 0), p(100, 0)]);
    expect(gridPath([p(0, 0), p(6, 100)], p(0, 0), p(0, 100))).toEqual([p(0, 0), p(0, 100)]);
  });
  it('makes a slanted line an L, its corner at the far end', () => {
    expect(gridPath([p(0, 0), p(100, 60)], p(0, 0), p(100, 60))).toEqual([p(0, 0), p(100, 0), p(100, 60)]);
    expect(gridPath([p(0, 0), p(60, 100)], p(0, 0), p(60, 100))).toEqual([p(0, 0), p(0, 100), p(60, 100)]);
  });
  it('lays the runs of a polyline on the grid lines nearest to where they were drawn', () => {
    const drawn = [p(1, 2), p(58, -3), p(63, 81), p(139, 77)];
    expect(gridPath(drawn, p(0, 0), p(140, 80))).toEqual([p(0, 0), p(60, 0), p(60, 80), p(140, 80)]);
  });
  it('runs a polyline through ends snapped elsewhere', () => {
    // A U whose ends snapped to pins one grid step off where they were drawn.
    const drawn = [p(0, 0), p(0, 82), p(118, 79), p(121, 2)];
    expect(gridPath(drawn, p(0, -20), p(120, 0))).toEqual([p(0, -20), p(0, 80), p(120, 80), p(120, 0)]);
  });
});
