import { describe, expect, it } from 'vitest';
import { strokesOf, type CorpusFile } from '../capture/corpus';
import { fitLine, headedArrow, prepared, primitives, type Primitive, type PrimitiveKind } from './primitives';
import { distance, type Stroke, type XY } from './strokes';
import { piecesOf } from './symbols';
import { arrow, box, circle, coil, dot, ellipse, head, line, polyline, scribble, zigzag } from './synthetic';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const ANGLES = [0, Math.PI / 2, Math.PI / 4, 0.3, Math.PI];
const C = { x: 200, y: 200 };

const turned = (angle: number, length: number): [XY, XY] => {
  const d = { x: (Math.cos(angle) * length) / 2, y: (Math.sin(angle) * length) / 2 };
  return [
    { x: C.x - d.x, y: C.y - d.y },
    { x: C.x + d.x, y: C.y + d.y },
  ];
};

const top = (stroke: Stroke, zoom = 1): Primitive | undefined => primitives(stroke, zoom)[0];
const kinds = (stroke: Stroke) => primitives(stroke).map((p) => `${p.kind} ${p.score.toFixed(2)}`).join(', ');

/** Expects every stroke to read first as `kind`, naming the ones that don't. */
function expectTop(kind: PrimitiveKind, strokes: [string, Stroke][]) {
  const wrong = strokes.filter(([, s]) => top(s)?.kind !== kind).map(([name, s]) => `${name}: ${kinds(s)}`);
  expect(wrong).toEqual([]);
}

describe('primitives', () => {
  it('reads lines at any angle', () => {
    const strokes = SEEDS.flatMap((seed) => ANGLES.map((angle): [string, Stroke] => [`${seed}/${angle.toFixed(2)}`, line(...turned(angle, 80 + 10 * seed), { seed })]));
    expectTop('line', strokes);
    const fit = top(line({ x: 0, y: 0 }, { x: 100, y: 0 }, { seed: 1 }));
    expect(fit).toMatchObject({ kind: 'line', a: { x: expect.closeTo(0, 0) }, b: { x: expect.closeTo(100, 0) } });
  });

  it('reads a wire with bends as a polyline with its corners', () => {
    const shapes: XY[][] = [
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 60 },
      ],
      [
        { x: 0, y: 0 },
        { x: 0, y: 80 },
        { x: 120, y: 80 },
        { x: 120, y: 20 },
      ],
      [
        { x: 0, y: 0 },
        { x: 60, y: 0 },
        { x: 60, y: 60 },
        { x: 140, y: 60 },
      ],
    ];
    expectTop(
      'polyline',
      SEEDS.flatMap((seed) => shapes.map((shape, i): [string, Stroke] => [`${seed}/${i}`, polyline(shape, { seed })])),
    );
    for (const shape of shapes) {
      const fit = top(polyline(shape, { seed: 3 }));
      if (fit?.kind !== 'polyline') throw new Error('not a polyline');
      expect(fit.points).toHaveLength(shape.length);
      fit.points.forEach((p, i) => expect(distance(p, shape[i])).toBeLessThan(6));
    }
  });

  it('reads circles and ellipses, however they close', () => {
    const closings = [{}, { start: 0.3 }, { gap: 0.05 }, { gap: -0.08 }];
    expectTop(
      'ellipse',
      SEEDS.flatMap((seed) =>
        closings.flatMap((closing, i): [string, Stroke][] => [
          [`circle ${seed}/${i}`, circle(C, 20 + 3 * seed, { seed }, closing)],
          [`ellipse ${seed}/${i}`, ellipse(C, 40, 22, 0.1 * seed, { seed }, closing)],
        ]),
      ),
    );
    const fit = top(circle(C, 30, { seed: 1 }));
    if (fit?.kind !== 'ellipse') throw new Error('not an ellipse');
    expect(fit.ellipse.rx).toBeCloseTo(30, -1);
    expect(fit.ellipse.ry / fit.ellipse.rx).toBeGreaterThan(0.9);
  });

  it('reads boxes at any angle as rectangles, thin ones too', () => {
    const closings = [{}, { start: 0.1 }, { start: 0.6, gap: 0.03 }, { gap: -0.04 }];
    expectTop(
      'rectangle',
      SEEDS.flatMap((seed) =>
        closings.flatMap((closing, i): [string, Stroke][] => [
          [`box ${seed}/${i}`, box(C, 60, 40, 0.15 * seed, { seed }, closing)],
          [`resistor ${seed}/${i}`, box(C, 50, 20, ANGLES[seed % ANGLES.length], { seed }, closing)],
        ]),
      ),
    );
    const fit = top(box(C, 60, 20, 0, { seed: 2 }));
    if (fit?.kind !== 'rectangle') throw new Error('not a rectangle');
    expect(Math.max(fit.rect.w, fit.rect.h)).toBeCloseTo(60, -1);
    expect(Math.min(fit.rect.w, fit.rect.h)).toBeCloseTo(20, -1);
  });

  it('reads zigzags with their peaks and body', () => {
    expectTop(
      'zigzag',
      SEEDS.flatMap((seed) => ANGLES.map((angle): [string, Stroke] => [`${seed}/${angle.toFixed(2)}`, zigzag(...turned(angle, 60), 3 + (seed % 4), 8, { seed })])),
    );
    for (const peaks of [3, 4, 6]) {
      const fit = top(zigzag({ x: 0, y: 0 }, { x: 60, y: 0 }, peaks, 8, { seed: 1 }));
      expect(fit).toMatchObject({ kind: 'zigzag', peaks });
      // Smoothing rounds the peaks off a little.
      if (fit?.kind === 'zigzag') expect(fit.amplitude).toBeGreaterThan(6);
      if (fit?.kind === 'zigzag') expect(fit.amplitude).toBeLessThan(9);
    }
  });

  it('reads coils with their loops', () => {
    expectTop(
      'coil',
      SEEDS.flatMap((seed) => ANGLES.map((angle): [string, Stroke] => [`${seed}/${angle.toFixed(2)}`, coil(...turned(angle, 80), 3 + (seed % 3), 8, { seed })])),
    );
    for (const loops of [3, 4, 5]) expect(top(coil({ x: 0, y: 0 }, { x: 80, y: 0 }, loops, 8, { seed: 2 }))).toMatchObject({ kind: 'coil', loops });
  });

  it('tells a zigzag from a coil', () => {
    expect(primitives(zigzag({ x: 0, y: 0 }, { x: 60, y: 0 }, 4, 8, { seed: 1 })).some((p) => p.kind === 'coil')).toBe(false);
    expect(primitives(coil({ x: 0, y: 0 }, { x: 80, y: 0 }, 4, 8, { seed: 1 })).some((p) => p.kind === 'zigzag')).toBe(false);
  });

  it('reads a dot as nothing else, and the size of a dot follows the zoom', () => {
    const read = primitives(dot(C, { seed: 1 }));
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({ kind: 'dot' });
    if (read[0].kind === 'dot') expect(distance(read[0].at, C)).toBeLessThan(2);
    const small = line({ x: 0, y: 0 }, { x: 8, y: 0 }, { seed: 1 });
    expect(top(small)?.kind).toBe('line');
    expect(top(small, 0.5)?.kind).toBe('dot');
  });

  it('reads an arrow in one stroke, with its tip', () => {
    expectTop(
      'arrow',
      SEEDS.flatMap((seed) => ANGLES.map((angle): [string, Stroke] => [`${seed}/${angle.toFixed(2)}`, arrow(...turned(angle, 70), 14, { seed })])),
    );
    const fit = top(arrow({ x: 0, y: 0 }, { x: 70, y: 0 }, 14, { seed: 1 }));
    if (fit?.kind !== 'arrow') throw new Error('not an arrow');
    expect(distance(fit.tip, { x: 70, y: 0 })).toBeLessThan(5);
    expect(distance(fit.tail, { x: 0, y: 0 })).toBeLessThan(5);
  });

  it('reads a shaft and a separate head as an arrow', () => {
    for (const seed of SEEDS) {
      const [tail, tip] = turned(ANGLES[seed % ANGLES.length], 70);
      const shaft = fitLine(prepared(line(tail, tip, { seed })));
      if (!shaft) throw new Error('no shaft');
      const fit = headedArrow(shaft, prepared(head(tail, tip, 14, { seed })));
      expect(fit).toMatchObject({ kind: 'arrow' });
      expect(distance(fit!.tip, tip)).toBeLessThan(5);
      // A head at the tail turns the arrow round.
      expect(distance(headedArrow(shaft, prepared(head(tip, tail, 14, { seed })))!.tip, tail)).toBeLessThan(5);
    }
    const shaft = fitLine(prepared(line({ x: 0, y: 0 }, { x: 70, y: 0 }, { seed: 1 })))!;
    // A V far from either end, or opening the wrong way, is no head.
    expect(headedArrow(shaft, prepared(head({ x: 0, y: 0 }, { x: 35, y: 30 }, 14, { seed: 1 })))).toBeNull();
    expect(headedArrow(shaft, prepared(head({ x: 140, y: 0 }, { x: 70, y: 0 }, 14, { seed: 1 })))).toBeNull();
  });

  it('reads a scribble as a scribble first', () => {
    expectTop(
      'scribble',
      SEEDS.map((seed): [string, Stroke] => [`${seed}`, scribble(C, 60, 30, 6 + (seed % 3), { seed })]),
    );
  });

  it('does not read a line, box or circle as a zigzag, coil or scribble', () => {
    for (const seed of SEEDS) {
      for (const s of [line(...turned(0.2 * seed, 80), { seed }), box(C, 60, 40, 0, { seed }), circle(C, 30, { seed })]) {
        expect(primitives(s).filter((p) => ['zigzag', 'coil', 'scribble'].includes(p.kind))).toEqual([]);
      }
    }
  });
});

// The recorded symbol samples, where there are any (plans/hand-drawn-circuits.md, B7).
const SESSIONS = Object.values(import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' }));
/** What each symbol prompt's single strokes should read as first, where the symbol is one stroke. */
const ONE_STROKE: Record<string, PrimitiveKind> = { 'resistor zigzag': 'zigzag', 'inductor coil': 'coil', 'terminal circle': 'ellipse' };
const SAMPLES = SESSIONS.filter((file) => file.script === 'symbols').flatMap((file) =>
  file.samples
    .filter((sample) => !sample.skipped && ONE_STROKE[`${sample.prompt.kind} ${sample.prompt.style}`])
    .map((sample) => ({ expected: ONE_STROKE[`${sample.prompt.kind} ${sample.prompt.style}`], strokes: strokesOf(sample) })),
);

describe.skipIf(!SAMPLES.length)('primitives on the corpus', () => {
  // As the symbols read them: a stroke with its leads drawn on is cut into the body and the leads
  // (`piecesOf`), the body read as its primitive.
  it('reads the one-stroke symbols as their primitive', () => {
    const read = SAMPLES.filter(({ expected, strokes }) => piecesOf(strokes).some((p) => p.type === expected));
    // 16 of 18 on the iPad session: a coil drawn loosely enough to be a zigzag, and one of uneven arcs.
    expect(read.length / SAMPLES.length).toBeGreaterThanOrEqual(0.85);
  });
});
