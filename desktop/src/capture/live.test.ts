import { describe, expect, it } from 'vitest';
import { fromFile, type EditorElement } from '../circuit/model';
import { drawnSymbol } from '../ink/syntheticSymbols';
import { line } from '../ink/synthetic';
import type { Stroke } from '../ink/strokes';
import { isRight, LIVE_START, liveInk, liveRead, modeOf, netsOf, replayed, scored } from './live';

const FILES = import.meta.glob('../../../test/circuits/*.json', { eager: true, import: 'default' });
const file = (name: string) => fromFile(Object.entries(FILES).find(([path]) => path.endsWith(`/${name}.json`))![1]);
/** `strokes` drawn from `t0` ms on. */
const at = (t0: number, strokes: Stroke[]): Stroke[] => strokes.map((s) => s.map((p) => ({ ...p, t: p.t + t0 })));

describe('scores', () => {
  it('names each net by the kinds of the parts on it', () => {
    // The divider: V1 to R1, R1 to R2, R2 and the ground to V1.
    expect(netsOf(file('divider'))).toEqual(['ground resistor voltageSource', 'resistor resistor', 'resistor voltageSource']);
  });

  it('finds a circuit right against itself, and counts what is missing or extra', () => {
    const divider = file('divider');
    expect(isRight(scored(divider, divider))).toBe(true);
    const withoutR2 = divider.filter((e) => e.id !== 'R2');
    const score = scored([...withoutR2, { id: 'C1', kind: 'capacitor', x: 600, y: 600, rotation: 0 }], divider);
    expect(score).toMatchObject({ parts: 4, found: 3, extra: 1, nets: 3 });
    expect(score.matched).toBeLessThan(3);
    expect(isRight(score)).toBe(false);
  });

  it('takes the Kirchhoff editor for a circuit with terminals', () => {
    expect(modeOf(file('kirchhoff-bridge'))).toBe('kirchhoff');
    expect(modeOf(file('divider'))).toBe('electronics');
  });
});

describe('reading live', () => {
  const ink = liveInk('electronics');
  // A lead, then 600 ms later the box it leads into, as two batches.
  const lead = at(0, [line({ x: 60, y: 100 }, { x: 160, y: 100 }, { seed: 1 })]);
  const box = at(600, drawnSymbol('resistor', 'box', { centre: { x: 200, y: 100 }, rotation: 0, scale: 1, seed: 2 }));
  const strokes = [...lead, ...box];
  const second = box.map((_, i) => i + 1);

  it('reads a batch that goes on drawing the last one again with it', () => {
    const first = liveRead(LIVE_START, [0], strokes, ink).state;
    expect(first.elements.map((e) => e.kind)).toEqual(['wire']);
    const both = liveRead(first, second, strokes, ink).state;
    expect(both.reads).toEqual([
      { strokes: [0], again: false },
      { strokes: second, again: true },
    ]);
    expect(both.elements.filter((e: EditorElement) => e.kind === 'resistor')).toHaveLength(1);
  });

  it('replays the reads to the same circuit', () => {
    const live = liveRead(liveRead(LIVE_START, [0], strokes, ink).state, second, strokes, ink).state;
    expect(replayed(strokes, live.reads, ink).elements).toEqual(live.elements);
  });
});
