/**
 * Batches of strokes (plans/hand-drawn-circuits.md, "Live recognition"): the strokes drawn since the
 * last read are pending; the batch is read `pause` ms after the last pen-up (`hoverPause` while the
 * pen hovers over the canvas, never while it is down), or at once when the editor flushes it (a mode
 * or file change, saving, an edit with the mouse or the keys). A batch is then clustered by space
 * and time, and each cluster read on its own.
 */

import { INK_PARAMS, type InkParams } from './params';
import { boxOf, type Box, type Stroke } from './strokes';

/** What a batch tells its owner. */
export interface BatchEvents {
  /** The pending strokes are read: never called with none. */
  flush(strokes: Stroke[]): void;
  /** The pending strokes changed (to draw them). */
  change?(pending: readonly Stroke[]): void;
}

/** Where the pen is, as the batch's timer heeds it. */
export type PenState = 'down' | 'hovering' | 'away';

/** The pending strokes of one editor and the timer that reads them. */
export class InkBatch {
  private strokes: Stroke[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private penState: PenState = 'away';

  constructor(
    private readonly events: BatchEvents,
    private readonly pause = INK_PARAMS.pause,
    private readonly hoverPause = INK_PARAMS.hoverPause,
  ) {}

  /**
   * The pen went down, hovers or went away: down, the batch waits (a stroke is being drawn); then
   * its timer starts again, `hoverPause` while the pen hovers, else `pause`.
   */
  pen(state: PenState) {
    if (state === this.penState) return;
    this.penState = state;
    if (state === 'down') this.stop();
    else if (this.strokes.length) this.restart();
  }

  /** The strokes not read yet, oldest first. */
  get pending(): readonly Stroke[] {
    return this.strokes;
  }

  /** A stroke finished: it waits, and the batch is read `pause` ms after the last one. */
  add(stroke: Stroke) {
    if (!stroke.length) return;
    this.strokes = [...this.strokes, stroke];
    this.restart();
    this.events.change?.(this.strokes);
  }

  /** Drops the last pending stroke (`Ctrl+Z` while strokes are pending); false when there was none. */
  dropLast(): boolean {
    if (!this.strokes.length) return false;
    this.strokes = this.strokes.slice(0, -1);
    if (this.strokes.length) this.restart();
    else this.stop();
    this.events.change?.(this.strokes);
    return true;
  }

  /** Drops the pending strokes of `strokes` (a scribble over them); false when none was pending. */
  drop(strokes: readonly Stroke[]): boolean {
    const kept = this.strokes.filter((stroke) => !strokes.includes(stroke));
    if (kept.length === this.strokes.length) return false;
    this.strokes = kept;
    if (this.strokes.length) this.restart();
    else this.stop();
    this.events.change?.(this.strokes);
    return true;
  }

  /** Reads the pending strokes now, if there are any. */
  flush() {
    this.stop();
    if (!this.strokes.length) return;
    const strokes = this.strokes;
    this.strokes = [];
    this.events.change?.(this.strokes);
    this.events.flush(strokes);
  }

  /** Forgets the pending strokes unread (a file loaded over them). */
  clear() {
    this.stop();
    if (!this.strokes.length) return;
    this.strokes = [];
    this.events.change?.(this.strokes);
  }

  private restart() {
    this.stop();
    if (this.penState === 'down') return;
    this.timer = setTimeout(() => this.flush(), this.penState === 'hovering' ? this.hoverPause : this.pause);
  }

  private stop() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}

/** The gap between two boxes, 0 when they overlap. */
function boxGap(a: Box, b: Box): number {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}

/** Whether some point of `a` lies within `reach` of some point of `b`. */
function within(a: Stroke, b: Stroke, reach: number): boolean {
  const reach2 = reach * reach;
  for (const p of a) for (const q of b) if ((p.x - q.x) ** 2 + (p.y - q.y) ** 2 <= reach2) return true;
  return false;
}

/**
 * `strokes` in clusters: two strokes are together when they come within `clusterGap` screen px of
 * each other (`zoom` converts) and one began at most `clusterTime` ms after the other ended; the
 * clusters are what this joins, directly or through others. Clusters come in the order of their
 * first strokes, the strokes in each in the order drawn.
 */
export function clusters(strokes: readonly Stroke[], zoom: number, params: InkParams = INK_PARAMS): Stroke[][] {
  const reach = params.clusterGap / zoom;
  const boxes = strokes.map((s) => boxOf(s));
  const span = strokes.map((s) => ({ from: s[0]?.t ?? 0, to: s[s.length - 1]?.t ?? 0 }));
  const root = strokes.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < strokes.length; i++) {
    for (let j = i + 1; j < strokes.length; j++) {
      if (find(i) === find(j)) continue;
      const pause = Math.max(span[j].from - span[i].to, span[i].from - span[j].to, 0);
      if (pause > params.clusterTime || boxGap(boxes[i], boxes[j]) > reach || !within(strokes[i], strokes[j], reach)) continue;
      root[find(j)] = find(i);
    }
  }
  const groups = new Map<number, Stroke[]>();
  strokes.forEach((s, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), s]);
  });
  return [...groups.values()];
}

/**
 * Whether `fresh` strokes go on drawing what `read` strokes (the last batch read) began: some
 * cluster of them all holds strokes of both. A part drawn lead first has its lead read as a wire
 * before the body is drawn; read with the body, the lead is the part's.
 */
export function continues(read: readonly Stroke[], fresh: readonly Stroke[], zoom: number, params: InkParams = INK_PARAMS): boolean {
  if (!read.length || !fresh.length) return false;
  return clusters([...read, ...fresh], zoom, params).some((c) => c.some((s) => read.includes(s)) && c.some((s) => fresh.includes(s)));
}
