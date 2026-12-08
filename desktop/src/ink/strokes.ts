/**
 * Strokes of the pen (plans/hand-drawn-circuits.md, recogniser layer 1). No imports from the
 * editors, no Tauri: the recogniser runs wherever the editor runs.
 */

/**
 * One sample of a stroke: drawing coordinates, the time in ms (the event's `timeStamp`), and the
 * pressure from 0 to 1 (0.5 where the device has none).
 */
export interface InkPoint {
  x: number;
  y: number;
  t: number;
  p: number;
}

/** A stroke: the samples from pen-down to pen-up, in order. */
export type Stroke = InkPoint[];
