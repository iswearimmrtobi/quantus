import { useEffect, useMemo, useRef, useState } from 'react';
import { circuitPicture } from '../circuit/picture';
import type { EditorElement } from '../circuit/model';
import { InkBatch, type PenState } from '../ink/batch';
import { isBounce, type Stroke } from '../ink/strokes';
import { LIVE_START, liveInk, liveRead, modeOf, replayed, scored, type LiveRead, type LiveSample, type LiveState, type Verdict } from './live';

/**
 * A circuit drawn live in the recorder (plans/hand-drawn-circuits.md B8): the strokes wait in an
 * `InkBatch` fed with the pen's state, as in the editor, and each batch is read as the editor reads
 * it. Inactive (every handler a no-op) where `target` is null: the recorder's other prompts.
 */
export interface LiveCircuit {
  /** The drawing so far. */
  state: LiveState;
  /** The editor's message of the last read, if any. */
  flash: string | null;
  /** How many strokes wait to be read. */
  pending: number;
  /** A finished stroke: joined onto the last when it is a pen bounce, else added; then it waits. */
  onStroke(stroke: Stroke): void;
  onPen(state: PenState): void;
  /** Drops the last stroke not read yet; false when every stroke is read. */
  undo(): boolean;
  /** Forgets the drawing, to start again. */
  clear(): void;
  readNow(): void;
  /** The pending strokes read, the sample's live part with `verdict`. */
  finish(verdict: Verdict): LiveSample;
}

export function useLiveCircuit(
  target: EditorElement[] | null,
  strokes: Stroke[],
  setStrokes: (strokes: Stroke[]) => void,
  /** Changes with the prompt: a new drawing. */
  key: number,
  /** The reads saved with the pending strokes, to resume. */
  savedReads: () => LiveRead[],
  persist: (reads: LiveRead[]) => void,
): LiveCircuit {
  const mode = target ? modeOf(target) : 'electronics';
  const ink = useMemo(() => liveInk(mode), [mode]);
  const refs = useRef({ strokes, ink, setStrokes, persist });
  refs.current = { ...refs.current, ink, setStrokes, persist };
  const stateRef = useRef<LiveState>(LIVE_START);
  const [state, setState] = useState<LiveState>(LIVE_START);
  const [flash, setFlash] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const [batch] = useState(
    () =>
      new InkBatch({
        flush: (read) => {
          const all = refs.current.strokes;
          const fresh = read.map((stroke) => all.indexOf(stroke)).filter((i) => i >= 0);
          if (!fresh.length) return;
          const next = liveRead(stateRef.current, fresh, all, refs.current.ink);
          stateRef.current = next.state;
          setState(next.state);
          setFlash(next.flash ?? null);
          refs.current.persist(next.state.reads);
        },
        change: (list) => setPending(list.length),
      }),
  );

  const reset = (to: LiveState) => {
    stateRef.current = to;
    setState(to);
    setFlash(null);
  };
  const setAll = (next: Stroke[]) => {
    refs.current.strokes = next;
    refs.current.setStrokes(next);
  };

  // A new prompt starts from nothing; the first resumes what was saved, the strokes not read waiting.
  const first = useRef(true);
  useEffect(() => {
    batch.clear();
    if (!target) return reset(LIVE_START);
    const all = strokes;
    refs.current.strokes = all;
    const reads = first.current ? savedReads() : [];
    first.current = false;
    const valid = reads.every((read) => read.strokes.every((i) => i >= 0 && i < all.length));
    const resumed = valid ? replayed(all, reads, ink) : LIVE_START;
    reset(resumed);
    const read = new Set((valid ? reads : []).flatMap((r) => r.strokes));
    all.forEach((stroke, i) => !read.has(i) && batch.add(stroke));
    // Only the prompt starts it again, not each stroke.
  }, [key, !!target]);
  useEffect(() => () => batch.clear(), [batch]);

  return {
    state,
    flash,
    pending,
    onStroke(stroke) {
      if (!target) return;
      const list = refs.current.strokes;
      const last = list[list.length - 1];
      // A pen bounce belongs to the stroke before it, while that one still waits.
      if (last && batch.pending.includes(last) && isBounce(last, stroke)) {
        const joined = [...last, ...stroke];
        batch.dropLast();
        setAll([...list.slice(0, -1), joined]);
        batch.add(joined);
      } else {
        setAll([...list, stroke]);
        batch.add(stroke);
      }
    },
    onPen(pen) {
      if (target) batch.pen(pen);
    },
    undo() {
      if (!target || !batch.pending.length) return false;
      batch.dropLast();
      setAll(refs.current.strokes.slice(0, -1));
      return true;
    },
    clear() {
      batch.clear();
      reset(LIVE_START);
      refs.current.persist([]);
      setAll([]);
    },
    readNow() {
      batch.flush();
    },
    finish(verdict) {
      batch.flush();
      const { reads, elements } = stateRef.current;
      return { mode, reads, verdict, elements, score: scored(elements, target ?? []) };
    },
  };
}

/** The circuit read, drawn over the strokes in their coordinates (the box's px are the editor's at zoom 1). */
export function LiveOverlay({ elements }: { elements: EditorElement[] }) {
  const picture = useMemo(() => (elements.length ? circuitPicture(elements, { theme: 'app' }) : null), [elements]);
  if (!picture) return null;
  const [x, y] = /viewBox="([-\d.]+) ([-\d.]+)/.exec(picture.svg)?.slice(1).map(Number) ?? [0, 0];
  return (
    <img
      className="rec-live-read"
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture.svg)}`}
      style={{ left: x, top: y, width: picture.width, height: picture.height }}
      alt="The circuit read"
    />
  );
}
