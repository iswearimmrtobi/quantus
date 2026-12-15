/**
 * Text for tests, written with the glyph templates themselves (`templates.json`): a label laid out
 * glyph by glyph on a line, the index after `_` smaller and lower, as a hand writes a subscript.
 */

import { strokesOfTemplate, type GlyphTemplate } from './glyphs';
import { boxOf, type Stroke } from './strokes';
import TEMPLATES from './templates.json';

/**
 * `text` written on the line at `baseline` from `left`, an em of `em` (drawing px), with the `n`th
 * template of each glyph; a space ends a subscript. Each stroke 10 ms a point, the glyphs in turn.
 */
export function writtenText(text: string, { left = 50, baseline = 200, em = 40, n = 0 }: { left?: number; baseline?: number; em?: number; n?: number } = {}): Stroke[] {
  const strokes: Stroke[] = [];
  let x = left;
  let sub = false;
  let t = 0;
  for (const char of text) {
    if (char === ' ') {
      sub = false;
      continue;
    }
    if (char === '_') {
      sub = true;
      continue;
    }
    const templates = (TEMPLATES as GlyphTemplate[]).filter((g) => g.c === char);
    if (!templates.length) throw new Error(`no template of ${char}`);
    const size = sub ? 0.6 * em : em;
    const line = sub ? baseline + 0.3 * em : baseline;
    const glyph = strokesOfTemplate(templates[n % templates.length]).map((s) => s.map((p, i) => ({ x: x + p.x * size, y: line + p.y * size, t: t + 10 * i, p: 0.5 })));
    for (const s of glyph) t = s[s.length - 1].t + 100;
    strokes.push(...glyph);
    const box = boxOf(glyph.flat());
    x = box.x + box.w + 0.3 * em;
  }
  return strokes;
}
