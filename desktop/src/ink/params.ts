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
};
