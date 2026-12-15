/**
 * Every threshold of the recogniser in one place (modelled on RInk's `RecognitionParams`), tuned
 * against the corpus. Fractions are relative to the size named in each field; distances named
 * "screen" are in screen px and divided by the view's zoom, the others are in drawing coordinates.
 */
export interface InkParams {
  /** Resampling: the distance between two points of a resampled stroke, drawing px. */
  spacing: number;
  /**
   * Smoothing: passes of the `[¼, ½, ¼]` kernel; 0 turns it off. The search of C4c chose 2, which
   * blunts the synthetic arrows and letters inside circles and boxes: left at 1.
   */
  smoothing: number;
  /** Corner detection: RDP epsilon, as a fraction of the box's diagonal. */
  simplifyEpsilon: number;
  /**
   * Corner detection: edges shorter than this fraction of the box's diagonal (or than 1.5 × the
   * start–end gap) collapse into one corner: rounded corners, and a stroke's ends around a corner.
   */
  cornerMerge: number;
  /**
   * Polyline: a hook at a stroke's end folds into the piece beside it only when shorter than this
   * too, drawing px: on a long wire a tenth of the diagonal is a real turn to a pin.
   */
  hookMax: number;
  /**
   * Corner detection: vertices turning less than this (radians) are not corners. 37.5° since the
   * search of C4c (30° before): found on tobifrosch's data, it holds on james's.
   */
  cornerMinTurn: number;
  /** Batches: the batch is read this long after the last pen-up, ms, the pen out of range. */
  pause: number;
  /**
   * Batches: this long instead while the pen hovers over the canvas, ms: the hand is still at the
   * drawing, perhaps between the strokes of one part.
   */
  hoverPause: number;
  /**
   * Clusters: strokes this close (screen px) may belong together. 50 since the search of C4c (40
   * before): a lead drawn a little apart from its part is read with it; most of what the search
   * found, on tobifrosch's data and on james's.
   */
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
  /** Primitives: a stroke whose box's diagonal is within this many screen px is a dot. */
  dotSize: number;
  /** Primitives: a closed stroke ends within this fraction of its box's diagonal from its start. */
  closeGap: number;
  /** Line: the farthest point from the chord, as a fraction of its length, at which the score reaches 0. */
  lineDeviation: number;
  /** Line: path length over chord, less 1, at which the score reaches 0 (running back and forth). */
  lineDetour: number;
  /** Polyline: the farthest point from it, as a fraction of the box's diagonal, at which the score reaches 0. */
  polylineDeviation: number;
  /** Polyline: at most this many pieces (a wire's bends); more is a zigzag or a scribble. */
  polylineMaxSegments: number;
  /** Ellipse: the mean radial error at which the score reaches 0. */
  ellipseError: number;
  /** Rectangle: how far (radians) a corner may be from a right angle before the score reaches 0. */
  rectangleTurn: number;
  /** Rectangle: the mean distance from its outline, as a fraction of its diagonal, at which the score reaches 0. */
  rectangleError: number;
  /** Swings: a stroke must leave the line between its ends by this fraction of its length. */
  swingMin: number;
  /** Swings: it turns back when it has moved back this fraction of its widest reach. */
  swingRetreat: number;
  /** Zigzag and coil: a peak reaches at least this fraction of the widest reach. */
  peakReach: number;
  /** Zigzag: at least this many peaks. */
  zigzagMinPeaks: number;
  /** Zigzag and coil: the spread (std / mean) of spacing and reach at which the score reaches 0. */
  zigzagIrregularity: number;
  /** Coil: at least this many loops or arcs. */
  coilMinLoops: number;
  /** Coil: between loops the stroke comes back within this fraction of its reach from the line. */
  coilBack: number;
  /** Zigzag and coil: tops turning less than this (radians, see `sharpness`) are round, a coil's arcs. */
  roundTop: number;
  /** Coil: a row whose rounder side still turns this much (radians) is a zigzag's teeth. */
  sharpTooth: number;
  /** Coil: past round arcs, a cusp may overshoot the line by this fraction of the reach. */
  coilCusp: number;
  /** Arrow: a barb reaches at most this fraction of the shaft. */
  arrowHead: number;
  /** Arrow: a barb points back along the shaft within this angle, radians. */
  arrowAngle: number;
  /** Arrow: points within this fraction of the shaft from the tip are the tip. */
  arrowTipNear: number;
  /** Arrow: a head drawn apart has its point within this fraction of the shaft from the shaft's end. */
  arrowHeadGap: number;
  /** Arrow: the score of a head with a single barb (two, on both sides, score 1). */
  arrowOneBarb: number;
  /** Wires: a piece within this angle (radians) of an axis runs along it; a more slanted one alone becomes an L. */
  wireAxis: number;
  /** Wires: a line or polyline scoring less is no wire. */
  wireMinScore: number;
  /** Pieces: RDP ε for cutting a stroke into straight pieces, screen px (at most `simplifyEpsilon` of the diagonal). */
  pieceEpsilon: number;
  /** Pieces: a stroke cut into more pieces than this is a mark (a letter, a sine), not straight pieces. */
  pieceMaxSegments: number;
  /** Pieces: a stroke whose pieces are shorter than this on average, screen px, is a mark. */
  pieceMinLength: number;
  /** Symbols: how far apart (screen px) two lines may be and still meet, on top of the sizes in each rule. */
  joinGap: number;
  /** Symbols: sides of a box, plates and bars are parallel within this angle, radians. */
  boxParallel: number;
  /** Symbols: a box's two ends are covered at least this much by drawn pieces. */
  boxCover: number;
  /** Symbols: a lead leaves the body within this angle of its axis, radians. */
  leadAngle: number;
  /** Symbols: a body shorter than this, screen px, is no part (a letter's loop). */
  symbolMinSize: number;
  /** Symbols: a reading scoring less is not taken. */
  symbolMinScore: number;
  /** Placing a part: how far from its snapped middle it may go, drawing px, to put its pins on the drawing. */
  placeReach: number;
  /** Placing a part: what each pin landing on a pin or wire is worth, drawing px of distance from where it was drawn. */
  placeLanding: number;
  /** Tidying: how far, drawing px, a drawn wire's open end is taken to a pin (two grid steps). */
  tidyReach: number;
  /**
   * Tidying: the longest step, drawing px, taken out of a drawn wire (one grid step); a wire drawn two
   * lines above the pins it runs between is drawn so.
   */
  tidyStep: number;
  /**
   * Marks drawn into a part already placed (C4d) are read at this many times the zoom: the editor's
   * parts are about half the size hands draw symbols at (the writers' 2 to 3), so the marks too.
   */
  markZoom: number;
  /** Glyphs: a glyph's box is scaled as if it were at least this fraction of the em, so a dot stays a dot. */
  glyphMinSize: number;
  /** Glyphs: the weight of the directed half of the map (which way a stroke runs) against the undirected. */
  glyphDirected: number;
  /** Glyphs: the weight of the line context (size and place on the line, in em) against the map. */
  glyphContext: number;
  /** Glyphs: a mark inside a part's box reads as a letter (Z, P) within this distance of its templates; else its shape is guessed. */
  glyphMarkDistance: number;
  /** Labels: a glyph is at most this many strokes. */
  labelMaxStrokes: number;
  /** Labels: strokes this far apart side to side (em) may still be one glyph. */
  labelJoin: number;
  /** Labels: a glyph is at most this wide, em. */
  labelMaxWidth: number;
  /** Labels: the beam's width, hypotheses kept at each stroke. */
  labelBeam: number;
  /** Labels: what each glyph costs on top of its distance; more favours fewer, bigger glyphs. */
  labelGlyph: number;
  /** Labels: what it costs to read two strokes as two glyphs where the second lies wholly over the first side to side (`=`, `i`, `%`). */
  labelSplit: number;
  /** Labels: what an index costs that does not sit where it is read (a subscript read on the line, or the other way). */
  labelZone: number;
  /**
   * Labels: a reading whose glyphs are further from their templates than this on average is no
   * label. Measured: labels read rightly 0.72 in the median, at most 0.94; symbols 1.10, 0.88 in
   * the lowest tenth. With the arbiter's cover (D6) 0.9 takes 112 of 120 labels and 1 of 222 symbols.
   */
  labelMaxDistance: number;
  /** Labels: written where a part is near and the label starts with a letter, its glyphs may lie this much further from their templates. */
  labelNearPart: number;
  /** Labels: text is written at most this big, its em in screen px (the writers' labels: 43 and 84 in the median, at most 113); a wire's strokes are longer. */
  labelMaxEm: number;
  /** Arbiter: a cluster that reads as a label is one where the parts read in it explain less than this share of its ink. */
  labelCover: number;
  /**
   * Arbiter: after a split, the strokes left are a label only where the parts read in them explain
   * less than this share of their ink: a part drawn there is as big as the text around it.
   */
  labelSplitCover: number;
  /** Labels (F3): what a name costs whose letter no part of the drawing takes (`L_7` where there is no coil). */
  labelForeign: number;
  /** Labels (F3): what a reading costs that goes to no part (`LabelContext.fits`). */
  labelNowhere: number;
  /** Labels (F4): what a value costs per decade outside what is written of its unit (`units.json`, `8MH`), at most three. 0.3 and 0.5 read the same on the test split. */
  labelDecade: number;
  /** Labels (F4): what a value costs per significant digit past two (`606W`). */
  labelMantissa: number;
  /** Labels (F5): what an index costs that names no part of the drawing (`V_5` where V4 is); half where it reaches a part by its number only (`P_1` at R1). 0.4 read 88 of 120 beside their part, 0.2 and 0.8 86. */
  labelIndex: number;
  /** Labels (F2): what a named value written without a unit (`f = 1066`) costs over one with it. */
  labelNoUnit: number;
}

/** The defaults: RInk's thresholds where it has them; tune them with the corpus. */
export const INK_PARAMS: InkParams = {
  spacing: 2,
  smoothing: 1,
  simplifyEpsilon: 0.04,
  cornerMerge: 0.1,
  hookMax: 16,
  cornerMinTurn: (37.5 * Math.PI) / 180,
  pause: 500,
  hoverPause: 1500,
  clusterGap: 50,
  clusterTime: 3000,
  bounceTime: 30,
  bounceGap: 16,
  bounceDuration: 20,
  dotSize: 6,
  closeGap: 0.35,
  lineDeviation: 0.12,
  lineDetour: 0.25,
  polylineDeviation: 0.1,
  polylineMaxSegments: 4,
  ellipseError: 0.15,
  rectangleTurn: (30 * Math.PI) / 180,
  rectangleError: 0.06,
  swingMin: 0.06,
  swingRetreat: 0.5,
  peakReach: 0.4,
  zigzagMinPeaks: 3,
  zigzagIrregularity: 0.6,
  coilMinLoops: 3,
  coilBack: 0.35,
  roundTop: (40 * Math.PI) / 180,
  sharpTooth: (60 * Math.PI) / 180,
  coilCusp: 0.6,
  arrowHead: 0.6,
  arrowAngle: (70 * Math.PI) / 180,
  arrowTipNear: 0.12,
  arrowHeadGap: 0.3,
  arrowOneBarb: 0.6,
  wireAxis: (20 * Math.PI) / 180,
  wireMinScore: 0.3,
  pieceEpsilon: 4,
  pieceMaxSegments: 12,
  pieceMinLength: 6,
  joinGap: 8,
  boxParallel: (15 * Math.PI) / 180,
  boxCover: 0.5,
  leadAngle: (30 * Math.PI) / 180,
  symbolMinSize: 10,
  symbolMinScore: 0.55,
  placeReach: 20,
  placeLanding: 40,
  tidyReach: 40,
  tidyStep: 20,
  markZoom: 2,
  glyphMinSize: 0.15,
  glyphDirected: 0.5,
  glyphContext: 0.2,
  glyphMarkDistance: 1,
  labelMaxStrokes: 4,
  labelJoin: 0.15,
  labelMaxWidth: 1.6,
  labelBeam: 24,
  labelGlyph: -0.8,
  labelSplit: 0.5,
  labelZone: 0.5,
  labelMaxDistance: 0.9,
  labelNearPart: 0.05,
  labelMaxEm: 120,
  labelCover: 0.8,
  labelSplitCover: 0.5,
  labelForeign: 0.3,
  labelNowhere: 0.6,
  labelDecade: 0.3,
  labelMantissa: 0.15,
  labelIndex: 0.4,
  labelNoUnit: 0.3,
};
