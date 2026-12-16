import { describe, expect, it } from 'vitest';
import { strokesOf, type CorpusFile } from '../capture/corpus';
import { distance } from './strokes';
import { readSymbols, straightPieces } from './symbols';
import { coil, line, polyline } from './synthetic';
import { drawnSymbol, SYNTHETIC_STYLES } from './syntheticSymbols';

const C = { x: 400, y: 300 };
const SCALES = [1.5, 2.5, 4];
const SEEDS = [1, 2, 3];
/** Styles drawn without a polarity: a half turn reads as the same part. */
const UNPOLAR = new Set(['resistor', 'capacitor', 'inductor', 'impedance', 'powerLoad', 'voltageSource circle-line', 'acVoltageSource circle-tilde', 'currentSource circle-line-across']);

const same = (kind: string, style: string, want: number, got: number) => {
  if (kind === 'terminal') return true;
  const mod = UNPOLAR.has(kind) || UNPOLAR.has(`${kind} ${style}`) ? 2 : 4;
  return (((want - got) % mod) + mod) % mod === 0;
};

/** Every miss among the drawings of `kind` in `style` at `rotations`. */
function misses(kind: string, style: string, rotations: number[], split = false): string[] {
  const out: string[] = [];
  for (const rotation of rotations) {
    for (const scale of SCALES) {
      for (const seed of SEEDS) {
        const strokes = drawnSymbol(kind, style, { centre: C, rotation, scale, seed, split });
        const best = readSymbols(strokes).chosen[0];
        const where = `${kind} ${style} r${rotation} ×${scale} #${seed}${split ? ' split' : ''}`;
        if (!best) out.push(`${where}: nothing`);
        else if (best.kind !== kind || best.style !== style) out.push(`${where}: ${best.kind} ${best.style} ${best.score.toFixed(2)}`);
        else if (!same(kind, style, rotation, best.rotation)) out.push(`${where}: rotation ${best.rotation}`);
        else if (distance(best.centre, C) > 6 * scale) out.push(`${where}: centre off by ${distance(best.centre, C).toFixed(0)}`);
      }
    }
  }
  return out;
}

describe('symbols', () => {
  for (const [kind, styles] of Object.entries(SYNTHETIC_STYLES)) {
    for (const style of styles) {
      it(`reads ${kind} ${style} at every quarter turn`, () => {
        expect(misses(kind, style, [0, 1, 2, 3])).toEqual([]);
      });
    }
  }

  it('reads a resistor at 45°', () => {
    expect([...misses('resistor', 'box', [0.5, 1.5]), ...misses('resistor', 'zigzag', [0.5, 1.5])]).toEqual([]);
  });

  it('reads a box drawn as the wire running on into its top side and a U', () => {
    for (const style of ['resistor box', 'impedance box-z', 'potentiometer box-arrow', 'inductor filled-box']) {
      const [kind, s] = style.split(' ');
      expect(misses(kind, s, [0, 1], true)).toEqual([]);
    }
  });

  it('finds the drawn leads, pin a first', () => {
    const strokes = drawnSymbol('voltageSource', 'circle-plus-minus', { centre: C, rotation: 0, scale: 2, seed: 1 });
    const best = readSymbols(strokes).chosen[0];
    expect(best.leads[0] && distance(best.leads[0], { x: C.x - 80, y: C.y })).toBeLessThan(6);
    expect(best.leads[1] && distance(best.leads[1], { x: C.x + 80, y: C.y })).toBeLessThan(6);
  });

  it('reads nothing in a lone line or a few loose strokes', () => {
    expect(readSymbols([line({ x: 0, y: 0 }, { x: 200, y: 0 }, { seed: 1 })]).chosen).toEqual([]);
  });

  it('cuts a closed box begun in the middle of a side into four sides', () => {
    const square = [
      { x: 50, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 40 },
      { x: 0, y: 40 },
      { x: 0, y: 0 },
      { x: 50, y: 0 },
    ];
    expect(straightPieces(square)).toHaveLength(4);
  });

  it('reads a coil drawn in one stroke with the wire before it and round a corner after it', () => {
    const parts = [line({ x: 100, y: 200 }, { x: 160, y: 200 }, { seed: 1 }), coil({ x: 160, y: 200 }, { x: 240, y: 200 }, 4, 10, { seed: 2 }), polyline([{ x: 240, y: 200 }, { x: 320, y: 200 }, { x: 320, y: 280 }], { seed: 3 })];
    let t0 = 0;
    const stroke = parts.flatMap((s) => {
      const out = s.map((p) => ({ ...p, t: p.t + t0 }));
      t0 = out[out.length - 1].t + 1;
      return out;
    });
    const best = readSymbols([stroke]).chosen[0];
    expect(best).toMatchObject({ kind: 'inductor', style: 'coil', rotation: 0 });
    expect(distance(best.centre, { x: 200, y: 195 })).toBeLessThan(15);
  });

  it('reads two parts drawn in one cluster as two', () => {
    const strokes = [
      ...drawnSymbol('resistor', 'box', { centre: { x: 200, y: 200 }, rotation: 0, scale: 2, seed: 1 }),
      ...drawnSymbol('capacitor', 'plates', { centre: { x: 200, y: 400 }, rotation: 1, scale: 2, seed: 2 }),
    ];
    const chosen = readSymbols(strokes).chosen;
    expect(chosen.map((r) => r.kind).sort()).toEqual(['capacitor', 'resistor']);
  });
});

// The recorded symbol samples, where there are any (plans/hand-drawn-circuits.md, B7).
const SESSIONS = Object.values(import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' }));
const SAMPLES = SESSIONS.filter((file) => file.script === 'symbols').flatMap((file) => file.samples.filter((s) => !s.skipped && s.prompt.kind));

describe.skipIf(!SAMPLES.length)('symbols on the corpus', () => {
  it('reads the recorded symbols as their kind', () => {
    const read = SAMPLES.filter((s) => readSymbols(strokesOf(s)).chosen[0]?.kind === s.prompt.kind);
    expect(read.length / SAMPLES.length).toBeGreaterThanOrEqual(0.9);
  });
});

// The recorded circuits (B7's first `circuits` session): the parts read against the parts of each
// circuit's file in `test/circuits/`. The rules were tuned on these drawings, so this guards against
// going back, it does not measure; the measure is C7's report over the test split.
const CIRCUITS = SESSIONS.filter((file) => file.script === 'circuits').flatMap((file) => file.samples.filter((s) => !s.skipped));
const FILES = import.meta.glob<{ elements: { kind: string }[] }>('../../../test/circuits/*.json', { eager: true, import: 'default' });

describe.skipIf(!CIRCUITS.length)('symbols in the recorded circuits', () => {
  it('reads nearly every part, and few that are not there', () => {
    let [wanted, found, extra] = [0, 0, 0];
    const lines: string[] = [];
    for (const sample of CIRCUITS) {
      const file = Object.entries(FILES).find(([path]) => path.endsWith(`/${sample.prompt.text}.json`))?.[1];
      const want = (file?.elements ?? []).map((e) => e.kind).filter((kind) => kind !== 'wire');
      const got = readSymbols(strokesOf(sample)).chosen.map((r) => r.kind as string);
      const left = [...want];
      for (const kind of got) {
        const at = left.indexOf(kind);
        if (at >= 0) left.splice(at, 1);
        else extra++;
      }
      wanted += want.length;
      found += want.length - left.length;
      if (left.length) lines.push(`${sample.prompt.text}: missed ${left.join(', ')}`);
    }
    console.log(`symbols in the recorded circuits: ${found} of ${wanted} parts, ${extra} extra\n${lines.join('\n')}`);
    expect(found / wanted).toBeGreaterThanOrEqual(0.9);
    expect(extra).toBeLessThanOrEqual(2);
  });
});
