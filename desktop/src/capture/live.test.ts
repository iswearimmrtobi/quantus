import { describe, expect, it } from 'vitest';
import { fromFile, type EditorElement } from '../circuit/model';
import { drawnSymbol } from '../ink/syntheticSymbols';
import { line } from '../ink/synthetic';
import type { Stroke } from '../ink/strokes';
import { strokesOf, type CorpusFile, type Sample } from './corpus';
import { isRight, LIVE_START, liveInk, liveRead, modeOf, netDiff, netsOf, openPins, replayed, scored, type Score } from './live';

/** The still drawings' score today: parts found and nets matched, never fewer. */
const [FOUND, MATCHED] = [34, 15];
/** The still drawings' open pins today, never more. */
const OPEN = 9;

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

  it('tells where a net was read otherwise, and which pins are open', () => {
    const divider = file('divider');
    expect(openPins(divider)).toEqual([]);
    expect(netDiff(divider, divider)).toEqual({ misses: [], open: [] });
    // R2 taken out leaves R1's pin b alone; the net of the two resistors misses one, and the
    // ground's net is read without a resistor, cut from it.
    const withoutR2 = divider.filter((e) => e.id !== 'R2');
    const diff = netDiff(withoutR2, divider);
    expect(diff.open).toEqual(['R1.b']);
    expect(diff.misses.map((m) => [m.net, m.how])).toEqual([
      ['ground resistor voltageSource', 'split'],
      ['resistor resistor', 'missing'],
    ]);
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
    // The lead meets nothing: a note, until the body follows.
    const first = liveRead(LIVE_START, [0], strokes, ink).state;
    expect(first.elements.map((e) => e.kind)).toEqual(['ink']);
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

// The corpus (B8): every live sample replayed batch by batch with today's recogniser, its score
// printed next to the writer's verdict and the score at recording. The still `circuits` drawings,
// read as one batch, give the same score for comparison, and guard it.
const SESSIONS = Object.values(import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' }));
const sampleTarget = (sample: Sample) => file(sample.prompt.text ?? '');
const scoreLine = (name: string, score: Score) =>
  `${name}: ${score.found}/${score.parts} parts${score.extra ? `, ${score.extra} extra` : ''}, ${score.matched}/${score.nets} nets${isRight(score) ? ', right' : ''}`;
/** Under a score: the nets read otherwise and the open pins. */
const diffLines = (read: readonly EditorElement[], target: readonly EditorElement[]) => {
  const { misses, open } = netDiff(read, target);
  return [
    ...misses.map((m) => `  ${m.how} [${m.net}]${m.read.length ? ` read as ${m.read.map((r) => `[${r}]`).join(' ')}` : ''}`),
    ...(open.length ? [`  open pins: ${open.join(', ')}`] : []),
  ].map((line) => `\n${line}`).join('');
};

describe('the corpus, scored', () => {
  it('reads the still circuit drawings', () => {
    const samples = SESSIONS.filter((f) => f.script === 'circuits').flatMap((f) => f.samples.filter((s) => !s.skipped));
    if (!samples.length) return;
    const scores = samples.map((sample) => {
      const target = sampleTarget(sample);
      const read = liveInk(modeOf(target)).read(strokesOf(sample), [], { zoom: 1 }).elements;
      return { name: sample.prompt.text ?? '', score: scored(read, target), diff: diffLines(read, target), open: openPins(read).length };
    });
    const sum = (key: keyof Score) => scores.reduce((n, s) => n + s.score[key], 0);
    const open = scores.reduce((n, s) => n + s.open, 0);
    console.log(
      `still circuits: ${sum('found')}/${sum('parts')} parts, ${sum('extra')} extra, ${sum('matched')}/${sum('nets')} nets, ${scores.filter((s) => isRight(s.score)).length}/${scores.length} right, ${open} open pins\n` +
        scores.map((s) => scoreLine(s.name, s.score) + s.diff).join('\n'),
    );
    expect(sum('found')).toBeGreaterThanOrEqual(FOUND);
    expect(sum('matched')).toBeGreaterThanOrEqual(MATCHED);
    expect(open).toBeLessThanOrEqual(OPEN);
  });

  it('replays the live drawings', () => {
    const samples = SESSIONS.flatMap((f) => f.samples.filter((s) => !s.skipped && s.live).map((s) => ({ writer: f.writer, sample: s })));
    if (!samples.length) return;
    const lines = samples.map(({ writer, sample }) => {
      const live = sample.live!;
      const read = replayed(strokesOf(sample), live.reads, liveInk(live.mode)).elements;
      const now = scored(read, sampleTarget(sample));
      return `${writer} ${scoreLine(sample.prompt.text ?? '', now)} · said ${live.verdict}, then ${live.score.found}/${live.score.parts} parts, ${live.score.matched}/${live.score.nets} nets${diffLines(read, sampleTarget(sample))}`;
    });
    console.log(`live circuits:\n${lines.join('\n')}`);
  });
});
