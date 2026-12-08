/**
 * Every threshold of the recogniser in one place (modelled on RInk's `RecognitionParams`), tuned
 * against the corpus. Fractions are relative to the size named in each field; distances named
 * "screen" are in screen px and divided by the view's zoom, the others are in drawing coordinates.
 */
export interface InkParams {
  /** Resampling: the distance between two points of a resampled stroke, drawing px. */
  spacing: number;
  /** Smoothing: passes of the `[¼, ½, ¼]` kernel; 0 turns it off. */
  smoothing: number;
  /** Corner detection: RDP epsilon, as a fraction of the box's diagonal. */
  simplifyEpsilon: number;
  /**
   * Corner detection: edges shorter than this fraction of the box's diagonal (or than 1.5 × the
   * start–end gap) collapse into one corner: rounded corners, and a stroke's ends around a corner.
   */
  cornerMerge: number;
  /** Corner detection: vertices turning less than this (radians) are not corners. */
  cornerMinTurn: number;
  /** Batches: the batch is read this long after the last pen-up, ms. */
  pause: number;
  /** Clusters: strokes this close (screen px) may belong together. */
  clusterGap: number;
  /** Clusters: strokes drawn more than this apart (ms, the end of one to the start of the next) do not. */
  clusterTime: number;
  /**
   * Pen bounce: a stroke that starts within `bounceTime` ms and `bounceGap` px of the last one's end,
   * and lasts less than `bounceDuration` ms, is the pen touching down again as it lifts: it belongs
   * to that stroke. Measured on the Surface under Linux: such strokes start about 11 ms after the end,
   * within 13 px, and last 8 to 15 ms; a dot drawn on purpose lasts 48 ms or more.
   */
  bounceTime: number;
  /** Pen bounce: see `bounceTime`; px (screen px in the editor, box px in the corpus). */
  bounceGap: number;
  /** Pen bounce: see `bounceTime`; ms. */
  bounceDuration: number;
}

/** The defaults: RInk's thresholds where it has them; tune them with the corpus. */
export const INK_PARAMS: InkParams = {
  spacing: 2,
  smoothing: 1,
  simplifyEpsilon: 0.04,
  cornerMerge: 0.1,
  cornerMinTurn: (30 * Math.PI) / 180,
  pause: 500,
  clusterGap: 40,
  clusterTime: 3000,
  bounceTime: 30,
  bounceGap: 16,
  bounceDuration: 20,
};
