// Writes src/ink/templates.json, the built-in glyph templates (plans/hand-drawn-circuits.md D2,
// design/ink.md §6.1): every glyph sample of the `glyphs` sessions on the template side of
// test/ink/split.json, on its box's baseline, with the session's em (the median height of its
// digits). It does what `templateOf` in src/ink/glyphs.ts and `glyphTemplatesOf` in
// src/capture/text.ts do, step for step; `text.test.ts` checks that the file is what they make.
//
//   npm run ink:templates

import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const corpus = join(here, '../../test/ink');
const out = join(here, '../src/ink/templates.json');

// InkParams' pen bounce (bounceTime, bounceGap, bounceDuration), as `debounced` reads it.
const BOUNCE = { time: 30, gap: 16, duration: 20 };
const SPACING = 0.04;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function isBounce(last, next) {
  const end = last[last.length - 1];
  const start = next[0];
  if (!end || !start) return false;
  const gap = start.t - end.t;
  return gap >= 0 && gap <= BOUNCE.time && distance(end, start) <= BOUNCE.gap && next[next.length - 1].t - start.t < BOUNCE.duration;
}

function debounced(strokes) {
  const result = [];
  for (const stroke of strokes) {
    const last = result[result.length - 1];
    if (last && isBounce(last, stroke)) result[result.length - 1] = [...last, ...stroke];
    else result.push(stroke);
  }
  return result;
}

function resampled(stroke, spacing) {
  if (stroke.length < 2 || !(spacing > 0)) return stroke.slice(0, 1);
  const result = [stroke[0]];
  let need = spacing;
  let prev = stroke[0];
  for (let i = 1; i < stroke.length; i++) {
    const next = stroke[i];
    let step = distance(prev, next);
    while (step >= need && step > 0) {
      const s = need / step;
      const point = { x: prev.x + (next.x - prev.x) * s, y: prev.y + (next.y - prev.y) * s, t: prev.t + (next.t - prev.t) * s, p: prev.p + (next.p - prev.p) * s };
      result.push(point);
      prev = point;
      step -= need;
      need = spacing;
    }
    need -= step;
    prev = next;
  }
  const last = stroke[stroke.length - 1];
  if (distance(result[result.length - 1], last) > spacing * 1e-6) result.push(last);
  else if (result.length > 1) result[result.length - 1] = last;
  return result;
}

function templateOf(char, strokes, line) {
  const left = Math.min(...strokes.flatMap((stroke) => stroke.map((p) => p.x)));
  const s = strokes.map((stroke) =>
    resampled(stroke, line.em * SPACING).flatMap((p) => [Math.round(((p.x - left) / line.em) * 100) + 0, Math.round(((p.y - line.baseline) / line.em) * 100) + 0]),
  );
  return { c: char, s };
}

const strokesOf = (sample) => debounced(sample.strokes.map((stroke) => stroke.map(([x, y, t, p]) => ({ x, y, t, p }))));

function height(strokes) {
  const ys = strokes.flat().map((p) => p.y);
  return Math.max(...ys) - Math.min(...ys);
}

function templatesOf(file) {
  const samples = file.samples.filter((s) => !s.skipped && s.strokes.length && s.prompt.type === 'glyph');
  const digits = samples
    .filter((s) => /^[0-9]$/.test(s.prompt.text))
    .map((s) => height(strokesOf(s)))
    .sort((a, b) => a - b);
  const em = digits[digits.length >> 1];
  return samples.map((s) => templateOf(s.prompt.text, strokesOf(s), { baseline: s.box.baseline, em }));
}

const split = JSON.parse(readFileSync(join(corpus, 'split.json'), 'utf8'));
const templates = split.templates
  .map((name) => JSON.parse(readFileSync(join(corpus, 'sessions', name), 'utf8')))
  .filter((file) => file.script === 'glyphs')
  .flatMap(templatesOf);

// One template a line, so a change shows as lines in the diff.
const text = `[\n${templates.map((t) => JSON.stringify(t)).join(',\n')}\n]\n`;
writeFileSync(out, text);
const chars = new Set(templates.map((t) => t.c));
console.log(`${templates.length} templates of ${chars.size} glyphs: ${(text.length / 1024).toFixed(0)} KB, ${(gzipSync(text).length / 1024).toFixed(0)} KB gzipped (budget 200 KB)`);
