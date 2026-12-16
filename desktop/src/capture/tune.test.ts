import { describe, it } from 'vitest';
import { fromFile } from '../circuit/model';
import { INK_PARAMS, type InkParams } from '../ink/params';
import { readSymbols } from '../ink/symbols';
import { composedScores, drawableCircuits, symbolSamples } from './composed';
import { strokesOf, type CorpusFile } from './corpus';
import { liveInk, modeOf, scored } from './live';

/**
 * Tuning `InkParams` (plans/hand-drawn-circuits.md C4c): a coordinate search over the recognition
 * thresholds on one writer (the circuits composed from their symbols, their symbols session, and
 * their still circuits), the result checked on the others. Slow, so it runs only when asked:
 *
 *     INK_TUNE=1 npx vitest run src/capture/tune.test.ts --pool=forks --poolOptions.forks.singleFork
 *
 * `INK_TUNE_WRITER` names the writer tuned on (tobifrosch), `INK_TUNE_MINUTES` the time budget (10).
 * It prints what it would change and the scores before and after; `params.ts` is changed by hand,
 * with only what holds on the writers it was not tuned on.
 */

const env = import.meta.env as Record<string, string | undefined>;
const FILES = drawableCircuits(import.meta.glob('../../../test/circuits/*.json', { eager: true, import: 'default' }));
const ALL_FILES = import.meta.glob('../../../test/circuits/*.json', { eager: true, import: 'default' });
const SESSIONS = Object.values(import.meta.glob<CorpusFile>('../../../test/ink/sessions/*.json', { eager: true, import: 'default' }));

/** Timings and pen bounces are measured, not tuned; the rest of the params are. */
const FIXED = new Set<keyof InkParams>(['pause', 'hoverPause', 'clusterTime', 'bounceTime', 'bounceGap', 'bounceDuration']);

/** What a writer's data scores with `params`: each part found, net matched and symbol read counts one, each part extra less one. */
function score(writer: string, params: InkParams) {
  let [found, matched, extra, symbols, still] = [0, 0, 0, 0, 0];
  for (const file of SESSIONS.filter((f) => f.writer === writer)) {
    if (file.script === 'symbols') {
      for (const s of composedScores(FILES, symbolSamples(file), params)) {
        found += s.score.found;
        matched += s.score.matched;
        extra += s.score.extra;
      }
      for (const sample of file.samples.filter((s) => !s.skipped && s.prompt.kind)) {
        if (readSymbols(strokesOf(sample), 1, params).chosen[0]?.kind === sample.prompt.kind) symbols++;
      }
    }
    if (file.script === 'circuits') {
      for (const sample of file.samples.filter((s) => !s.skipped)) {
        const entry = Object.entries(ALL_FILES).find(([path]) => path.endsWith(`/${sample.prompt.text}.json`));
        if (!entry) continue;
        const target = fromFile(entry[1]);
        const s = scored(liveInk(modeOf(target), params).read(strokesOf(sample), [], { zoom: 1 }).elements, target);
        still += s.found + s.matched - s.extra;
      }
    }
  }
  return { total: found + matched - extra + symbols + still, found, matched, extra, symbols, still };
}

/** The values tried for a param: a fifth less and a quarter more, or one less and one more for small counts. */
function tries(value: number): number[] {
  if (Number.isInteger(value) && value <= 10) return [value - 1, value + 1].filter((v) => v >= 0);
  return [value * 0.8, value * 1.25].map((v) => Math.round(v * 1e4) / 1e4);
}

describe.runIf(env.INK_TUNE)('tuning InkParams', () => {
  it(
    'searches the recognition params on one writer and checks them on the others',
    () => {
      const writer = env.INK_TUNE_WRITER ?? 'tobifrosch';
      const others = [...new Set(SESSIONS.map((f) => f.writer))].filter((w) => w !== writer);
      const until = Date.now() + Number(env.INK_TUNE_MINUTES ?? 10) * 60_000;
      const keys = (Object.keys(INK_PARAMS) as (keyof InkParams)[]).filter((k) => !FIXED.has(k) && typeof INK_PARAMS[k] === 'number');
      let params: InkParams = { ...INK_PARAMS };
      let best = score(writer, params);
      const start = best;
      const log: string[] = [];
      for (let pass = 0; pass < 2 && Date.now() < until; pass++) {
        let improved = false;
        for (const key of keys) {
          if (Date.now() >= until) break;
          for (const value of tries(params[key] as number)) {
            const next = { ...params, [key]: value };
            const s = score(writer, next);
            if (s.total > best.total) {
              log.push(`pass ${pass + 1}: ${key} ${params[key]} -> ${value} (${best.total} -> ${s.total})`);
              [params, best, improved] = [next, s, true];
            }
          }
        }
        if (!improved) break;
      }
      const changed = keys.filter((k) => params[k] !== INK_PARAMS[k]).map((k) => `${k}: ${INK_PARAMS[k]} -> ${params[k]}`);
      const lines = [`tuned on ${writer}: ${JSON.stringify(start)} -> ${JSON.stringify(best)}`, ...log, `changed: ${changed.join(', ') || 'nothing'}`];
      for (const other of others) lines.push(`checked on ${other}: ${JSON.stringify(score(other, INK_PARAMS))} -> ${JSON.stringify(score(other, params))}`);
      console.log(lines.join('\n'));
    },
    60 * 60_000,
  );
});
