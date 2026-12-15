/**
 * Glyphs (plans/hand-drawn-circuits.md, recogniser layer 4, D2; `design/ink.md` §6.1): single
 * characters read by their nearest template. A glyph is described by a directional map (the ink's
 * direction and orientation on a 4 × 4 grid over its box) and its line context (height, width, and
 * where it sits on the line, in em), which tells `−` from `_` and `P` from `p`. The answer is an
 * n-best list, one entry per class, nearest first: the label grammar (`label.ts`) chooses from it.
 *
 * The built-in templates are `templates.json`, written by `npm run ink:templates` from the template
 * side of `test/ink/split.json`; a writer's own (E2) are added to them at load.
 */

import { INK_PARAMS, type InkParams } from './params';
import { boxOf, resampled, type InkPoint, type Stroke, type XY } from './strokes';
import TEMPLATES from './templates.json';

/** The line a glyph is written on: the baseline's y (drawing coordinates, y down) and the letter height. */
export interface Line {
  baseline: number;
  em: number;
}

/**
 * A template as `templates.json` keeps it: the character, and its strokes as flat `[x, y, …]` in
 * hundredths of an em, x from the glyph's left edge, y from the baseline (down).
 */
export interface GlyphTemplate {
  c: string;
  s: number[][];
}

/** What a glyph is compared by. */
export interface GlyphFeatures {
  /** The directional map: 4 × 4 cells × (8 directions, weighted, then 8 orientations). */
  map: Float64Array;
  /** Height, width, the bottom's and the top's height over the baseline; in em. */
  context: [number, number, number, number];
}

/** One reading of a glyph: the character and its distance to the nearest template of it. */
export interface GlyphReading {
  char: string;
  distance: number;
}

const GRID = 4;
const DIRECTIONS = 8;
const ORIENTATIONS = 8;
const CELL = DIRECTIONS + ORIENTATIONS;
/** The template's spacing, in em: dense enough for the map, sparse enough for the file. */
const TEMPLATE_SPACING = 0.04;

/**
 * The template of a glyph drawn as `strokes` on `line`: resampled every 0.04 em and kept in
 * hundredths of an em. `scripts/ink-templates.mjs` does the same, step for step.
 */
export function templateOf(char: string, strokes: readonly Stroke[], line: Line): GlyphTemplate {
  const left = Math.min(...strokes.flatMap((stroke) => stroke.map((p) => p.x)));
  const s = strokes.map((stroke) =>
    resampled(stroke, line.em * TEMPLATE_SPACING).flatMap((p) => [Math.round(((p.x - left) / line.em) * 100) + 0, Math.round(((p.y - line.baseline) / line.em) * 100) + 0]),
  );
  return { c: char, s };
}

/** A template's strokes in em, on the line at y 0 with an em of 1. */
export function strokesOfTemplate(template: GlyphTemplate): Stroke[] {
  return template.s.map((flat) => {
    const stroke: InkPoint[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) stroke.push({ x: flat[i] / 100, y: flat[i + 1] / 100, t: 0, p: 0.5 });
    return stroke;
  });
}

/** The line of a template: baseline at 0, an em of 1. */
export const TEMPLATE_LINE: Line = { baseline: 0, em: 1 };

/** The features of a glyph drawn as `strokes` on `line`. */
export function featuresOf(strokes: readonly (readonly XY[])[], line: Line, params: InkParams = INK_PARAMS): GlyphFeatures {
  const box = boxOf(strokes.flat());
  const em = line.em > 0 ? line.em : Math.max(box.h, 1);
  // A dot stays a dot: the box is never scaled up past a fraction of the em.
  const scale = Math.max(box.w, box.h, params.glyphMinSize * em, 1e-9);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const map = new Float64Array(GRID * GRID * CELL);
  const step = scale / 40;
  let total = 0;
  const put = (x: number, y: number, weight: number, bin: number, bins: number, offset: number, wrap: boolean) => {
    const b0 = Math.floor(bin);
    const fb = bin - b0;
    const gx = x * GRID - 0.5;
    const gy = y * GRID - 0.5;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;
    for (const [ox, wx] of [
      [0, 1 - fx],
      [1, fx],
    ])
      for (const [oy, wy] of [
        [0, 1 - fy],
        [1, fy],
      ]) {
        const X = Math.min(GRID - 1, Math.max(0, ix + ox));
        const Y = Math.min(GRID - 1, Math.max(0, iy + oy));
        const cell = (Y * GRID + X) * CELL + offset;
        const w = weight * wx * wy;
        map[cell + (b0 % bins)] += w * (1 - fb);
        map[cell + (wrap ? (b0 + 1) % bins : Math.min(b0 + 1, bins - 1))] += w * fb;
      }
  };
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i++) {
      const dx = stroke[i].x - stroke[i - 1].x;
      const dy = stroke[i].y - stroke[i - 1].y;
      const length = Math.hypot(dx, dy);
      if (length === 0) continue;
      const steps = Math.max(1, Math.ceil(length / step));
      const angle = Math.atan2(dy, dx);
      const direction = (((angle / (2 * Math.PI)) * DIRECTIONS) % DIRECTIONS + DIRECTIONS) % DIRECTIONS;
      const orientation = ((((angle % Math.PI) + Math.PI) % Math.PI) / Math.PI) * ORIENTATIONS % ORIENTATIONS;
      const weight = length / steps / scale;
      for (let k = 0; k < steps; k++) {
        const x = (stroke[i - 1].x + (dx * (k + 0.5)) / steps - cx) / scale + 0.5;
        const y = (stroke[i - 1].y + (dy * (k + 0.5)) / steps - cy) / scale + 0.5;
        total += weight;
        put(x, y, weight * params.glyphDirected ** 2, direction, DIRECTIONS, 0, true);
        put(x, y, weight, orientation, ORIENTATIONS, DIRECTIONS, true);
      }
    }
  }
  // The share of the ink in each cell, square-rooted: a faint stroke still counts. The directed
  // half's weight is squared in, so it counts `glyphDirected` in the distance.
  if (total > 0) for (let i = 0; i < map.length; i++) map[i] = Math.sqrt(map[i] / total);
  const context: GlyphFeatures['context'] = [box.h / em, box.w / em, (line.baseline - (box.y + box.h)) / em, (line.baseline - box.y) / em];
  return { map, context };
}

/** The distance between two glyphs: their maps', plus their line contexts' at `glyphContext`. */
export function glyphDistance(a: GlyphFeatures, b: GlyphFeatures, params: InkParams = INK_PARAMS): number {
  let sum = 0;
  for (let i = 0; i < a.map.length; i++) sum += (a.map[i] - b.map[i]) ** 2;
  const [ah, aw, ab, at] = a.context;
  const [bh, bw, bb, bt] = b.context;
  const context = Math.abs(ah - bh) + 0.5 * Math.abs(aw - bw) + Math.abs(ab - bb) + 0.5 * Math.abs(at - bt);
  return Math.sqrt(sum) + params.glyphContext * context;
}

/** Templates ready to compare against: each with its features, grouped by character. */
export interface GlyphSet {
  readonly entries: readonly { char: string; features: GlyphFeatures; personal: boolean }[];
  readonly chars: readonly string[];
}

/** A set of `templates`, `personal` ones (a writer's own, E2) after them. */
export function glyphSet(templates: readonly GlyphTemplate[], personal: readonly GlyphTemplate[] = [], params: InkParams = INK_PARAMS): GlyphSet {
  const entries = [...templates.map((t) => ({ t, personal: false })), ...personal.map((t) => ({ t, personal: true }))].map(({ t, personal }) => ({
    char: t.c,
    features: featuresOf(strokesOfTemplate(t), TEMPLATE_LINE, params),
    personal,
  }));
  return { entries, chars: [...new Set(entries.map((e) => e.char))] };
}

/** The n-best list of a glyph's features: per character its nearest template, nearest first. */
export function readFeatures(features: GlyphFeatures, set: GlyphSet, n = Infinity, params: InkParams = INK_PARAMS): GlyphReading[] {
  const best = new Map<string, number>();
  for (const entry of set.entries) {
    const d = glyphDistance(features, entry.features, params);
    if (d < (best.get(entry.char) ?? Infinity)) best.set(entry.char, d);
  }
  return [...best]
    .map(([char, distance]) => ({ char, distance }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, n);
}

/** The n-best list of a glyph drawn as `strokes` on `line`. */
export const readGlyph = (strokes: readonly (readonly XY[])[], line: Line, set: GlyphSet, n = Infinity, params: InkParams = INK_PARAMS): GlyphReading[] =>
  readFeatures(featuresOf(strokes, line, params), set, n, params);

let BUILT_IN: GlyphSet | null = null;
/** The built-in templates (`templates.json`) as a set, made once. */
export const builtInGlyphs = (): GlyphSet => (BUILT_IN ??= glyphSet(TEMPLATES));

