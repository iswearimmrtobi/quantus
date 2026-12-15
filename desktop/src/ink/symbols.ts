/**
 * Symbols (plans/hand-drawn-circuits.md, recogniser layer 3): which parts the strokes of a cluster
 * draw. A part is an arrangement of pieces, and a piece need not be a whole stroke: a hand draws a
 * box with the wire running on into one side and the other three as a U, or a side in two strokes
 * (design/ink.md §4.6). So the strokes are first cut into pieces (`piecesOf`), collinear pieces
 * joined into lines, and the bodies found among them; each body then gets its leads, its wiper and
 * its rotation. `symbols` returns every reading, best first; `chosenSymbols` takes the best that
 * share no piece.
 *
 * Kinds are named as the circuit editor names them, but nothing here imports the editors. A
 * rotation is in quarter turns as the editor's: the part's axis (pin a to pin b) at rotation × 90°,
 * y down; a resistor may end in a half (45°).
 */

import { builtInGlyphs, readGlyph } from './glyphs';
import { INK_PARAMS, type InkParams } from './params';
import { fitCoil, fitZigzag, headedArrow, isClosed, prepared, primitives, type CoilPrimitive, type ZigzagPrimitive } from './primitives';
import { boxOf, diagonalOf, distance, segmentDistance, simplify, turn, type EllipseFit, type InkPoint, type Stroke, type XY } from './strokes';

export type SymbolKind =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'impedance'
  | 'potentiometer'
  | 'voltageSource'
  | 'currentSource'
  | 'acVoltageSource'
  | 'acCurrentSource'
  | 'powerLoad'
  | 'ground'
  | 'terminal'
  | 'source';

/** A piece of a stroke, or of two (an arrow with its head drawn apart). */
export type Piece = { strokes: number[] } & (
  | { type: 'segment'; a: XY; b: XY; heavy?: true }
  | { type: 'ellipse'; ellipse: EllipseFit }
  | { type: 'zigzag'; fit: ZigzagPrimitive }
  | { type: 'coil'; fit: CoilPrimitive }
  | { type: 'dot'; at: XY }
  | { type: 'arrow'; tail: XY; tip: XY }
  | { type: 'mark'; points: XY[]; scribble: boolean }
);

/** One reading of a part. */
export interface SymbolReading {
  kind: SymbolKind;
  /** How it was drawn, as the capture script names it (`box`, `zigzag`, `circle-line`, …). */
  style: string;
  /** The middle of the body; a ground's pin. */
  centre: XY;
  rotation: number;
  score: number;
  /** The body's length along its axis, drawing px. */
  length: number;
  /** Where the drawn leads end, on pin a's side and on pin b's; null where none is drawn. */
  leads: [XY | null, XY | null];
  /** The pieces of the body (by index into the pieces read). */
  pieces: number[];
  /** A potentiometer's wiper: where it is drawn to. */
  wiperEnd?: XY;
  /** The pieces that are its leads, on pin a's side and on pin b's; a lead may be shared with the next part. */
  leadPieces: [number | null, number | null];
}

const sub = (a: XY, b: XY): XY => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: XY, b: XY): XY => ({ x: a.x + b.x, y: a.y + b.y });
const scaled = (a: XY, k: number): XY => ({ x: a.x * k, y: a.y * k });
const dot = (a: XY, b: XY) => a.x * b.x + a.y * b.y;
const mid = (a: XY, b: XY): XY => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const unit = (v: XY): XY => {
  const l = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / l, y: v.y / l };
};
/** `u` turned a quarter, as the editor turns: (1, 0) to (0, 1). */
const perp = (u: XY): XY => ({ x: -u.y, y: u.x });
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** The angle between two lines (0 to π/2). */
const lineAngle = (u: XY, v: XY) => Math.acos(Math.min(1, Math.abs(dot(unit(u), unit(v)))));
/** The angle between two directions (0 to π). */
const angleBetween = (u: XY, v: XY) => Math.abs(turn(u, v));

/** A frame at `c` with its x along `u`. */
interface Frame {
  c: XY;
  u: XY;
}
const local = (f: Frame, p: XY): XY => {
  const d = sub(p, f.c);
  return { x: dot(d, f.u), y: dot(d, perp(f.u)) };
};
const world = (f: Frame, p: XY): XY => add(f.c, add(scaled(f.u, p.x), scaled(perp(f.u), p.y)));

/** A few points of a piece, enough to say where it lies. */
export function pointsOf(piece: Piece): XY[] {
  switch (piece.type) {
    case 'segment':
      return [piece.a, mid(piece.a, piece.b), piece.b];
    case 'ellipse': {
      const { center, rx, ry, angle } = piece.ellipse;
      return Array.from({ length: 16 }, (_, k) => {
        const t = (k / 16) * 2 * Math.PI;
        const [x, y] = [rx * Math.cos(t), ry * Math.sin(t)];
        return { x: center.x + x * Math.cos(angle) - y * Math.sin(angle), y: center.y + x * Math.sin(angle) + y * Math.cos(angle) };
      });
    }
    case 'zigzag':
    case 'coil':
      return [piece.fit.from, mid(piece.fit.from, piece.fit.to), piece.fit.to];
    case 'dot':
      return [piece.at];
    case 'arrow':
      return [piece.tail, mid(piece.tail, piece.tip), piece.tip];
    case 'mark':
      return piece.points;
  }
}

/**
 * The straight pieces of a stroke, or null for a curvy one (a letter, a sine): RDP at most
 * `pieceEpsilon` screen px, weak turns dropped; a closed stroke's first and last piece joined when
 * they run on into each other (a box begun in the middle of a side).
 */
export function straightPieces(points: readonly XY[], zoom = 1, params: InkParams = INK_PARAMS): [XY, XY][] | null {
  if (points.length < 2) return null;
  const diagonal = diagonalOf(boxOf(points));
  let v: XY[] = simplify(points, Math.min(params.simplifyEpsilon * diagonal, params.pieceEpsilon / zoom));
  for (;;) {
    if (v.length < 3) break;
    let [weakest, least] = [-1, Infinity];
    for (let i = 1; i < v.length - 1; i++) {
      const t = Math.abs(turn(sub(v[i], v[i - 1]), sub(v[i + 1], v[i])));
      if (t < least) [weakest, least] = [i, t];
    }
    if (least >= params.cornerMinTurn) break;
    v = [...v.slice(0, weakest), ...v.slice(weakest + 1)];
  }
  let pieces = v.slice(1).map((p, i): [XY, XY] => [v[i], p]);
  // A flick as the pen lands or lifts: an end piece of a few px, much shorter than the next one.
  const flick = (end: [XY, XY], next: [XY, XY]) => distance(...end) < params.joinGap / zoom && distance(...end) < 0.2 * distance(...next);
  if (pieces.length >= 2 && flick(pieces[pieces.length - 1], pieces[pieces.length - 2])) pieces = pieces.slice(0, -1);
  if (pieces.length >= 2 && flick(pieces[0], pieces[1])) pieces = pieces.slice(1);
  if (pieces.length >= 3 && isClosed(points, params)) {
    const [first, last] = [pieces[0], pieces[pieces.length - 1]];
    if (Math.abs(turn(sub(last[1], last[0]), sub(first[1], first[0]))) < params.cornerMinTurn) pieces = [[last[0], first[1]], ...pieces.slice(1, -1)];
  }
  const mean = pieces.reduce((s, [a, b]) => s + distance(a, b), 0) / pieces.length;
  if (pieces.length > params.pieceMaxSegments || mean < params.pieceMinLength / zoom) return null;
  return pieces;
}

/**
 * A zigzag or a coil drawn in a stroke between straight runs, as a wire drawn on through an
 * inductor and round a corner: the stroke cut at its big corners (an RDP coarse enough to step over
 * the bumps), and each run tried. Returns the fit and the stroke before and after its run.
 */
function embedded(points: readonly InkPoint[], params: InkParams): { fit: ZigzagPrimitive | CoilPrimitive; before: InkPoint[]; after: InkPoint[] } | null {
  if (points.length < 10) return null;
  const diagonal = diagonalOf(boxOf(points));
  // Coarser and coarser, until the bumps fall within one run.
  for (const coarse of [0.08, 0.12, 0.16]) {
    const corners = simplify(points, coarse * diagonal).map((p) => points.indexOf(p));
    for (let k = 1; k < corners.length; k++) {
      const run = points.slice(corners[k - 1], corners[k] + 1);
      if (run.length < 10) continue;
      const fit = [fitZigzag(run, params), fitCoil(run, params)].filter((f): f is ZigzagPrimitive | CoilPrimitive => !!f && f.score >= 0.5).sort((x, y) => y.score - x.score)[0];
      if (fit) return { fit, before: points.slice(0, corners[k - 1] + 1), after: points.slice(corners[k]) };
    }
  }
  // A narrow body between long straight leads: the line between the stroke's ends runs off its
  // middle, or the body is too narrow beside its length to swing. The leads cut off, at a fine RDP.
  const fine = simplify(points, 0.02 * diagonal).map((p) => points.indexOf(p));
  if (fine.length < 4) return null;
  const long = (i: number, j: number) => distance(points[fine[i]], points[fine[j]]) >= 0.15 * diagonal;
  const [first, last] = [long(0, 1) ? fine[1] : 0, long(fine.length - 2, fine.length - 1) ? fine[fine.length - 2] : points.length - 1];
  if (first === 0 && last === points.length - 1) return null;
  for (const [from, to] of [
    [first, last],
    [first, points.length - 1],
    [0, last],
  ]) {
    const run = points.slice(from, to + 1);
    if (run.length < 10 || (from === 0 && to === points.length - 1)) continue;
    const fit = [fitZigzag(run, params), fitCoil(run, params)].filter((f): f is ZigzagPrimitive | CoilPrimitive => !!f && f.score >= 0.5).sort((x, y) => y.score - x.score)[0];
    if (fit) return { fit, before: points.slice(0, from + 1), after: points.slice(to) };
  }
  return null;
}

/**
 * A scribble drawn back and forth along one line, thin beside its length: the line's two ends, or
 * null. A fill, which covers an area, is wider.
 */
function heavyBar(points: readonly XY[], zoom: number, params: InkParams): [XY, XY] | null {
  const c = points.reduce((s, p) => add(s, scaled(p, 1 / points.length)), { x: 0, y: 0 });
  // The principal axis of the points.
  let [xx, xy, yy] = [0, 0, 0];
  for (const p of points) [xx, xy, yy] = [xx + (p.x - c.x) ** 2, xy + (p.x - c.x) * (p.y - c.y), yy + (p.y - c.y) ** 2];
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  const u = { x: Math.cos(angle), y: Math.sin(angle) };
  const along = points.map((p) => dot(sub(p, c), u));
  const across = points.map((p) => dot(sub(p, c), perp(u)));
  const [lo, hi] = [Math.min(...along), Math.max(...along)];
  const length = hi - lo;
  const thick = Math.max(...across) - Math.min(...across);
  if (length < params.symbolMinSize / zoom || thick > 0.25 * length) return null;
  return [add(c, scaled(u, lo)), add(c, scaled(u, hi))];
}

/** The strokes of a cluster cut into pieces (see `Piece`). */
export function piecesOf(strokes: readonly Stroke[], zoom = 1, params: InkParams = INK_PARAMS): Piece[] {
  const out: Piece[] = [];
  const prepped = strokes.map((s) => prepared(s, params));
  strokes.forEach((stroke, i) => {
    const points = prepped[i];
    const top = primitives(stroke, zoom, params)[0];
    const at = [i];
    switch (top?.kind) {
      case 'dot':
        out.push({ type: 'dot', strokes: at, at: top.at });
        return;
      case 'ellipse':
        out.push({ type: 'ellipse', strokes: at, ellipse: top.ellipse });
        return;
      case 'zigzag':
      case 'coil': {
        out.push(top.kind === 'zigzag' ? { type: 'zigzag', strokes: at, fit: top } : { type: 'coil', strokes: at, fit: top });
        // Its leads, drawn on in the same stroke.
        for (const [p, q] of [
          [top.a, top.from],
          [top.to, top.b],
        ])
          if (distance(p, q) >= params.joinGap / zoom) out.push({ type: 'segment', strokes: at, a: q, b: p });
        return;
      }
      case 'arrow':
        out.push({ type: 'arrow', strokes: at, tail: top.tail, tip: top.tip });
        return;
      case 'scribble': {
        // Drawn back and forth along a line: a heavy bar (a battery's short plate).
        const bar = heavyBar(points, zoom, params);
        out.push(bar ? { type: 'segment', strokes: at, a: bar[0], b: bar[1], heavy: true } : { type: 'mark', strokes: at, points, scribble: true });
        return;
      }
    }
    const inner = embedded(points, params);
    if (inner) {
      const { fit } = inner;
      out.push(fit.kind === 'zigzag' ? { type: 'zigzag', strokes: at, fit } : { type: 'coil', strokes: at, fit });
      for (const [p, q] of [
        [fit.a, fit.from],
        [fit.to, fit.b],
      ])
        if (distance(p, q) >= params.joinGap / zoom) out.push({ type: 'segment', strokes: at, a: q, b: p });
      for (const run of [inner.before, inner.after]) for (const [a, b] of (run.length > 1 && straightPieces(run, zoom, params)) || []) out.push({ type: 'segment', strokes: at, a, b });
      return;
    }
    const straight = straightPieces(points, zoom, params);
    if (straight) for (const [a, b] of straight) out.push({ type: 'segment', strokes: at, a, b });
    else out.push({ type: 'mark', strokes: at, points, scribble: false });
  });
  // A shaft and a head drawn apart: a stroke of one piece, and a V of two pieces (three with a tick at
  // its point) near one of its ends.
  const only = (i: number) => out.filter((p) => p.strokes.length === 1 && p.strokes[0] === i);
  for (let i = 0; i < strokes.length; i++) {
    const shaft = only(i);
    if (shaft.length !== 1 || shaft[0].type !== 'segment') continue;
    for (let j = 0; j < strokes.length; j++) {
      const head = only(j);
      if (j === i || head.length < 2 || head.length > 3 || head.some((p) => p.type !== 'segment')) continue;
      const line = { kind: 'line' as const, score: 1, a: shaft[0].a, b: shaft[0].b };
      const arrow = headedArrow(line, prepped[j], params);
      if (!arrow) continue;
      const gone = new Set([...shaft, ...head]);
      const kept = out.filter((p) => !gone.has(p));
      out.length = 0;
      out.push(...kept, { type: 'arrow', strokes: [i, j], tail: arrow.tail, tip: arrow.tip });
      break;
    }
  }
  return out;
}

/** Collinear straight pieces that meet or overlap, as one line from `a` to `b` along `u`. */
interface Line {
  pieces: number[];
  a: XY;
  b: XY;
  u: XY;
}

/** The segments of `pieces` joined into lines where they run on into each other (within `tol`). */
function linesOf(pieces: readonly Piece[], tol: number, params: InkParams): Line[] {
  let lines: Line[] = [];
  pieces.forEach((p, i) => {
    if (p.type === 'segment' && distance(p.a, p.b) > 0) lines.push({ pieces: [i], a: p.a, b: p.b, u: unit(sub(p.b, p.a)) });
  });
  const along = (l: Line, p: XY) => dot(sub(p, l.a), l.u);
  const off = (l: Line, p: XY) => Math.abs(dot(sub(p, l.a), perp(l.u)));
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < lines.length && !merged; i++) {
      for (let j = i + 1; j < lines.length && !merged; j++) {
        const [l, m] = distance(lines[i].a, lines[i].b) >= distance(lines[j].a, lines[j].b) ? [lines[i], lines[j]] : [lines[j], lines[i]];
        // Off the line by at most half the join gap, and a quarter of the shorter one's length: bars a few
        // px apart stay apart, and so does a wire leaving a thin box at mid-height.
        const most = Math.min(tol / 2, Math.max(0.25 * distance(m.a, m.b), tol / 4));
        if (lineAngle(l.u, m.u) > params.boxParallel / 2 || off(l, m.a) > most || off(l, m.b) > most) continue;
        const [s0, s1] = [along(l, l.a), along(l, l.b)];
        const [t0, t1] = [Math.min(along(l, m.a), along(l, m.b)), Math.max(along(l, m.a), along(l, m.b))];
        // A side drawn in two strokes may leave a gap between them.
        const gap = Math.max(tol, 0.3 * distance(m.a, m.b));
        if (t0 > s1 + gap || t1 < s0 - gap) continue;
        const [lo, hi] = [Math.min(s0, t0), Math.max(s1, t1)];
        const line = { pieces: [...l.pieces, ...m.pieces], a: add(l.a, scaled(l.u, lo)), b: add(l.a, scaled(l.u, hi)), u: l.u };
        lines = [...lines.filter((x) => x !== l && x !== m), line];
        merged = true;
      }
    }
  }
  return lines;
}

/** How much of [lo, hi] the intervals cover, as a fraction. */
function covered(intervals: [number, number][], lo: number, hi: number): number {
  const parts = intervals
    .map(([p, q]): [number, number] => [Math.max(lo, Math.min(p, q)), Math.min(hi, Math.max(p, q))])
    .filter(([p, q]) => q > p)
    .sort((x, y) => x[0] - y[0]);
  let [total, reach] = [0, lo];
  for (const [p, q] of parts) {
    if (q <= reach) continue;
    total += q - Math.max(p, reach);
    reach = q;
  }
  return hi > lo ? total / (hi - lo) : 0;
}

/** A part's body before its leads: where it lies, and what it is drawn with. */
interface Body {
  kind: SymbolKind;
  style: string;
  frame: Frame;
  /** Half its length along the axis, and its width across. */
  half: number;
  width: number;
  score: number;
  pieces: number[];
  /** Whether its axis may lie either way (a square, a circle): then the leads choose. */
  either?: boolean;
  /** Whether the axis points from pin a to pin b already (a polarity was drawn). */
  polar?: boolean;
  /** A potentiometer's wiper direction (local −y of the part), and where it is drawn to. */
  wiper?: XY;
  wiperEnd?: XY;
  /** A ground's direction from its pin to its bars. */
  down?: XY;
  /** Leads already found with the body (the line through a source). */
  leads?: [XY | null, XY | null];
}

/** Boxes: two parallel lines with both ends closed by pieces across (`boxCover`). */
function boxes(pieces: readonly Piece[], lines: readonly Line[], tol: number, zoom: number, params: InkParams): Body[] {
  const found: Body[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const [L, S] = distance(lines[i].a, lines[i].b) >= distance(lines[j].a, lines[j].b) ? [lines[i], lines[j]] : [lines[j], lines[i]];
      const parallel = lineAngle(L.u, S.u);
      if (parallel > params.boxParallel) continue;
      const f: Frame = { c: L.a, u: L.u };
      const [la, lb, sa, sb] = [L.a, L.b, S.a, S.b].map((p) => local(f, p));
      let lo = Math.max(Math.min(la.x, lb.x), Math.min(sa.x, sb.x));
      let hi = Math.min(Math.max(la.x, lb.x), Math.max(sa.x, sb.x));
      const overlap = hi - lo;
      if (overlap < params.symbolMinSize / zoom || overlap < 0.5 * distance(S.a, S.b)) continue;
      const [yL, yS] = [(la.y + lb.y) / 2, (sa.y + sb.y) / 2];
      const sep = Math.abs(yS - yL);
      if (sep < 0.15 * overlap || sep > 1.3 * overlap) continue;
      const [y0, y1] = [Math.min(yL, yS), Math.max(yL, yS)];
      const near = 0.2 * sep + tol;
      // One long side may stop short of the end or run past it: each end is where its closing
      // pieces are, looked for within 30 % of the overlap of where the overlap ends, the outermost.
      const reach = Math.max(near, 0.3 * overlap);
      // Where one side stops short by more, out to where the other reaches; but at most half the
      // overlap, as a long side may be a wire running on.
      const [outLo, outHi] = [Math.max(lo - 0.5 * overlap, Math.min(la.x, lb.x, sa.x, sb.x)), Math.min(hi + 0.5 * overlap, Math.max(la.x, lb.x, sa.x, sb.x))];
      const ends = [lo, hi].map((x0, end) => {
        // Short pieces at a corner come out slanted: a piece counts when it runs more across than along.
        const acrossIn = (w0: number, w1: number) =>
          lines.filter((k) => {
            if (k === L || k === S) return false;
            const [p, q] = [local(f, k.a), local(f, k.b)];
            const [ylo, yhi] = [Math.min(p.y, q.y), Math.max(p.y, q.y)];
            return Math.abs(q.y - p.y) > Math.abs(q.x - p.x) && yhi > y0 - near && ylo < y1 + near && [p, q].every((r) => r.x >= w0 && r.x <= w1);
          });
        const endIn = (across: Line[]) => {
          const xs = across.map((k) => (local(f, k.a).x + local(f, k.b).x) / 2).sort((a, b) => a - b);
          // The outermost: a letter inside the box stands across too.
          const at = xs.length ? (end ? xs[xs.length - 1] : xs[0]) : x0;
          const by = across.filter((k) => [k.a, k.b].every((p) => Math.abs(local(f, p).x - at) <= near));
          return { at, cover: covered(by.map((k): [number, number] => [local(f, k.a).y, local(f, k.b).y]), y0, y1), lines: by };
        };
        // Near where the overlap ends; or, where that end is poor (none, or a bar of a letter inside),
        // farther out where the other side reaches, if an end there covers better.
        const close = endIn(acrossIn(x0 - reach, x0 + reach));
        if (close.cover >= 0.85) return close;
        const far = endIn(end ? acrossIn(x0 - reach, outHi + reach) : acrossIn(outLo - reach, x0 + reach));
        return far.cover >= Math.max(close.cover, params.boxCover) ? far : close;
      });
      [lo, hi] = [ends[0].at, ends[1].at];
      if (hi - lo < params.symbolMinSize / zoom) continue;
      const coverage = Math.min(ends[0].cover, ends[1].cover);
      if (coverage < params.boxCover) continue;
      const score = (0.6 + 0.4 * clamp01((coverage - params.boxCover) / (0.9 - params.boxCover))) * (1 - (0.3 * parallel) / params.boxParallel);
      const centre = world(f, { x: (lo + hi) / 2, y: (yL + yS) / 2 });
      // Only the pieces of the two lines that lie along the box; a wire running on beyond is a lead.
      const along = (k: number) => {
        const p = pieces[k];
        if (p.type !== 'segment') return false;
        const [x0, x1] = [local(f, p.a).x, local(f, p.b).x];
        return Math.min(x0, x1) >= lo - near && Math.max(x0, x1) <= hi + near;
      };
      const used = [...L.pieces.filter(along), ...S.pieces.filter(along), ...ends.flatMap((e) => e.lines.flatMap((k) => k.pieces))];
      const length = hi - lo;
      const [half, width, u] = sep > length ? [sep / 2, length, perp(f.u)] : [length / 2, sep, f.u];
      const box: Body = { kind: 'resistor', style: 'box', frame: { c: centre, u }, half, width, score, pieces: [...new Set(used)], either: Math.max(sep, length) / Math.min(sep, length) < 1.5 };
      if (holdsOnlyAMark(box, pieces, tol)) found.push(box);
    }
  }
  // The same box is found from several pairs; keep the best of each. A box inside a larger one
  // about as good is made of that one's side and what is written in it.
  found.sort((x, y) => y.score - x.score);
  const within = (b: Body, o: Body) => {
    const p = local(o.frame, b.frame.c);
    return o.half * o.width > b.half * b.width && Math.abs(p.x) <= o.half && Math.abs(p.y) <= o.width / 2 && o.score >= b.score - 0.15;
  };
  const outer = found.filter((b) => !found.some((o) => o !== b && within(b, o)));
  return outer.filter((b, k) => !outer.slice(0, k).some((o) => distance(o.frame.c, b.frame.c) < 0.25 * o.half * 2 && Math.abs(o.half - b.half) < 0.3 * o.half));
}

/** What may be inside a box: a fill. */
const isFill = (p: Piece) => (p.type === 'mark' && p.scribble) || p.type === 'zigzag' || p.type === 'coil';

/** The ink of `within`, drawing px. */
const inkOf = (pieces: readonly Piece[], within: readonly number[]) =>
  within.reduce((s, k) => {
    const pts = pointsOf(pieces[k]);
    return s + pts.slice(1).reduce((t, p, i) => t + distance(pts[i], p), 0);
  }, 0);

/** Whether the pieces `within` a body fill it: a scribble or a zigzag, or more ink than once round its outline. */
const fills = (body: Body, pieces: readonly Piece[], within: readonly number[]) =>
  within.some((k) => isFill(pieces[k])) || inkOf(pieces, within) >= 1.2 * (2 * body.half + body.width);

/**
 * Whether a box holds nothing, a fill, or one small mark in its middle (a Z, a P): four wires
 * around a gap make a rectangle too, with labels or parts inside off its middle.
 */
function holdsOnlyAMark(box: Body, pieces: readonly Piece[], tol: number): boolean {
  const within = inside(box, pieces, new Set(box.pieces), 0.15 * box.width + tol / 2);
  if (!within.length || fills(box, pieces, within)) return true;
  if (within.length > 8) return false;
  const points = within.flatMap((k) => pointsOf(pieces[k])).map((p) => local(box.frame, p));
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const centred = Math.abs(x0 + x1) / 2 <= 0.3 * box.half + tol / 2 && Math.abs(y0 + y1) / 2 <= 0.25 * box.width + tol / 2;
  return centred && x1 - x0 <= 1.4 * box.half && y1 - y0 <= 0.85 * box.width;
}

/** The pieces wholly inside a body (local |x| ≤ half, |y| ≤ width / 2, plus `margin`), other than `skip`. */
function inside(body: Body, pieces: readonly Piece[], skip: ReadonlySet<number>, margin: number): number[] {
  const at = (p: XY) => local(body.frame, p);
  // A piece hugging the outline (a hook at a corner) is part of a side.
  const deep = (p: XY) => Math.abs(at(p).x) < body.half - 0.25 * body.width && Math.abs(at(p).y) < 0.25 * body.width;
  return pieces
    .map((_, k) => k)
    .filter((k) => {
      const points = pointsOf(pieces[k]);
      return !skip.has(k) && points.every((p) => Math.abs(at(p).x) <= body.half + margin && Math.abs(at(p).y) <= body.width / 2 + margin) && points.some(deep);
    });
}

/**
 * A potentiometer's wiper at a box or zigzag: a piece across the body that ends at the middle of
 * one long side and runs out from it, or an arrow drawn slantwise through the body.
 */
function wiperOf(body: Body, pieces: readonly Piece[], skip: ReadonlySet<number>, tol: number): { dir: XY; end: XY; pieces: number[] } | null {
  const f = body.frame;
  const n = perp(f.u);
  /** Whether a segment is a stroke of its own: a line, maybe with a hook or a head; not a letter's stroke. */
  const alone = (k: number) => pieces.filter((q) => q.strokes.join() === pieces[k].strokes.join()).length <= 2;
  /** The pieces of a head (another stroke, of two or three straight pieces) drawn at `at`, if there is one. */
  const headAt = (at: XY, not: number) => {
    const own = pieces[not].strokes.join();
    const strokes = new Set(pieces.filter((q, j) => q.strokes.join() !== own && !skip.has(j) && q.type === 'segment' && pointsOf(q).some((r) => distance(r, at) <= 0.6 * body.width + tol)).map((q) => q.strokes.join()));
    for (const stroke of strokes) {
      const own = pieces.map((_, j) => j).filter((j) => pieces[j].strokes.join() === stroke);
      // A V, or a cup drawn round (a few more pieces).
      if (own.length < 2 || own.length > 5 || !own.every((j) => pieces[j].type === 'segment' && !skip.has(j))) continue;
      // Wholly round the tip: a letter beside it reaches farther.
      const shaft = pieces[not] as Extract<Piece, { type: 'segment' }>;
      if (own.every((j) => pointsOf(pieces[j]).every((r) => distance(r, at) <= 0.4 * distance(shaft.a, shaft.b) + tol))) return own;
    }
    return null;
  };
  for (const [k, p] of pieces.entries()) {
    if (skip.has(k) || (p.type !== 'segment' && p.type !== 'arrow')) continue;
    const pairs: [XY, XY][] = p.type === 'arrow' ? [[p.tip, p.tail]] : [[p.a, p.b], [p.b, p.a]];
    for (const [nearEnd, farEnd] of pairs) {
      // A piece of a longer stroke (a letter's, or a wire's) is a wiper only with a head at the body.
      const head = p.type === 'segment' ? headAt(nearEnd, k) : null;
      if (p.type === 'segment' && !alone(k) && !head) continue;
      const b = local(f, farEnd);
      // With a head, from its point nearest the body.
      const a = [nearEnd, ...(head ?? []).flatMap((j) => pointsOf(pieces[j]))].map((q) => local(f, q)).reduce((x, y) => (Math.abs(y.y) < Math.abs(x.y) && Math.sign(y.y) === Math.sign(b.y) ? y : x));
      // With a head (drawn in between, or an arrow's), it may stop farther from the body.
      const gap = (head || p.type === 'arrow' ? 3 : 2) * tol;
      const atSide = Math.abs(a.x) <= 0.35 * 2 * body.half && Math.abs(a.y) >= body.width / 2 - tol && Math.abs(a.y) <= body.width / 2 + gap;
      // It runs out at least 1.5 widths: a stroke inside (a P's stem) or a letter's stem is no wiper.
      // With a head drawn on it, it is one at any length past half a width.
      const reach = p.type === 'arrow' || head ? 0.6 : 1.5;
      const out = Math.sign(b.y) === Math.sign(a.y) && Math.abs(b.y) >= Math.abs(a.y) + reach * body.width && lineAngle(sub(b, a), { x: 0, y: 1 }) <= Math.PI / 6;
      if (atSide && out) return { dir: scaled(n, Math.sign(b.y)), end: farEnd, pieces: [k, ...(head ?? [])] };
    }
    if (p.type === 'arrow') {
      const slant = lineAngle(sub(p.tip, p.tail), f.u);
      if (segmentDistance(p.tail, p.tip, f.c) <= 0.6 * body.width + tol && slant >= (25 * Math.PI) / 180 && slant <= (70 * Math.PI) / 180 && distance(p.tail, p.tip) >= 1.2 * body.width) {
        const tipSide = Math.sign(local(f, p.tip).y) || -1;
        return { dir: scaled(n, tipSide), end: local(f, p.tail).y * tipSide > 0 ? p.tail : p.tip, pieces: [k] };
      }
    }
  }
  return null;
}

/** What a box or a zigzag is, from what is inside it and beside it. */
function dressed(body: Body, pieces: readonly Piece[], taken: ReadonlySet<number>, tol: number): Body[] {
  const skip = new Set([...taken, ...body.pieces]);
  const zigzag = body.style === 'zigzag';
  // A potentiometer's body is long; in a square one the leads would look like a wiper.
  const wiper = body.either ? null : wiperOf(body, pieces, skip, tol);
  if (wiper) {
    return [{ ...body, kind: 'potentiometer', style: zigzag ? 'zigzag-arrow' : 'box-arrow', score: body.score * 0.95, wiper: wiper.dir, wiperEnd: wiper.end, pieces: [...body.pieces, ...wiper.pieces] }];
  }
  if (zigzag) return [body];
  const within = inside(body, pieces, skip, 0.15 * body.width + tol / 2);
  if (!within.length) return [{ ...body, score: body.score * (body.either ? 0.8 : 1) }];
  const all = [...body.pieces, ...within];
  if (fills(body, pieces, within)) return [{ ...body, kind: 'inductor', style: 'filled-box', score: body.score * 0.95, pieces: all }];
  // A mark inside: a Z (impedance) or a P or the editor's slash (power load); text decides in D.
  const square = body.either;
  const slash = square && within.some((k) => {
    const p = pieces[k];
    return p.type === 'segment' && distance(p.a, p.b) >= 0.8 * body.width && Math.abs(lineAngle(sub(p.b, p.a), body.frame.u) - Math.PI / 4) < Math.PI / 8;
  });
  const letter = letterIn(pieces, within);
  const p = slash || letter === 'P' || (square && letter !== 'Z');
  return [
    { ...body, kind: 'powerLoad', style: 'box-p', score: body.score * (slash ? 0.95 : p ? 0.85 : 0.45), pieces: all },
    { ...body, kind: 'impedance', style: 'box-z', score: body.score * (p ? 0.5 : 0.85), pieces: all },
  ];
}

/**
 * The letter inside a box, Z (impedance) or P (power load): read as a glyph (D6), on its own line
 * (its bottom the baseline, its height the em), where it reads as one of them; else guessed by its
 * shape (`shapeLetterIn`).
 */
function letterIn(pieces: readonly Piece[], within: readonly number[], params: InkParams = INK_PARAMS): 'Z' | 'P' | null {
  const byStroke = new Map<number, XY[]>();
  for (const k of within) byStroke.set(pieces[k].strokes[0], [...(byStroke.get(pieces[k].strokes[0]) ?? []), ...pointsOf(pieces[k])]);
  const strokes = [...byStroke.values()].filter((s) => s.length);
  if (strokes.length) {
    const box = boxOf(strokes.flat());
    const read = readGlyph(strokes, { baseline: box.y + box.h, em: Math.max(box.h, 1) }, builtInGlyphs(), Infinity, params);
    const nearest = (chars: string) => Math.min(...read.filter((r) => chars.includes(r.char)).map((r) => r.distance));
    const [z, p] = [nearest('Zz2'), nearest('Pp')];
    if (Math.min(z, p) <= params.glyphMarkDistance) return z < p ? 'Z' : 'P';
  }
  return shapeLetterIn(pieces, within);
}

/**
 * A rough guess at a Z or a P inside a box, null when neither shows: a Z is three long pieces in
 * one stroke, the first and last parallel; a P has a round bowl (an ellipse, a curved mark) or a
 * stem drawn down and back up.
 */
function shapeLetterIn(pieces: readonly Piece[], within: readonly number[]): 'Z' | 'P' | null {
  const strokes = new Map<string, number[]>();
  for (const k of within) strokes.set(pieces[k].strokes.join(), [...(strokes.get(pieces[k].strokes.join()) ?? []), k]);
  let [z, p] = [false, false];
  for (const ks of strokes.values()) {
    if (ks.some((k) => pieces[k].type === 'ellipse' || (pieces[k].type === 'mark' && !(pieces[k] as Extract<Piece, { type: 'mark' }>).scribble))) p = true;
    const segs = ks.map((k) => pieces[k]).filter((q): q is Extract<Piece, { type: 'segment' }> => q.type === 'segment');
    if (segs.some((q, i) => i > 0 && angleBetween(sub(segs[i - 1].b, segs[i - 1].a), sub(q.b, q.a)) > (150 * Math.PI) / 180)) p = true;
    const most = Math.max(0, ...segs.map((q) => distance(q.a, q.b)));
    const long = segs.filter((q) => distance(q.a, q.b) >= 0.35 * most);
    if (long.length === 3 && lineAngle(sub(long[0].b, long[0].a), sub(long[2].b, long[2].a)) < Math.PI / 6 && lineAngle(sub(long[0].b, long[0].a), sub(long[1].b, long[1].a)) > Math.PI / 6) z = true;
  }
  return z === p ? null : z ? 'Z' : 'P';
}

/** Zigzags and coils: resistors and inductors; no shorter than `symbolMinSize` (a letter's squiggle). */
function strokeBodies(pieces: readonly Piece[], zoom: number, params: InkParams): Body[] {
  const out: Body[] = [];
  pieces.forEach((p, k) => {
    if (p.type !== 'zigzag' && p.type !== 'coil') return;
    const { from, to } = p.fit;
    if (distance(from, to) < params.symbolMinSize / zoom) return;
    const frame = { c: mid(from, to), u: unit(sub(to, from)) };
    const width = p.type === 'zigzag' ? 2 * p.fit.amplitude : 4 * p.fit.radius;
    const kind = p.type === 'zigzag' ? 'resistor' : 'inductor';
    out.push({ kind, style: p.type, frame, half: distance(from, to) / 2, width, score: 0.5 + 0.45 * p.fit.score, pieces: [k] });
  });
  return out;
}

/** A '+': two short pieces crossing near their middles; returns where. */
function plusOf(pieces: readonly Piece[], ks: number[], r: number): { at: XY; pieces: number[] } | null {
  for (const i of ks) {
    for (const j of ks) {
      const [p, q] = [pieces[i], pieces[j]];
      if (i >= j || p.type !== 'segment' || q.type !== 'segment') continue;
      if (Math.abs(lineAngle(sub(p.b, p.a), sub(q.b, q.a)) - Math.PI / 2) > Math.PI / 6) continue;
      const [mp, mq] = [mid(p.a, p.b), mid(q.a, q.b)];
      const size = Math.max(distance(p.a, p.b), distance(q.a, q.b));
      if (size > 1.1 * r || distance(mp, mq) > 0.35 * size) continue;
      return { at: mid(mp, mq), pieces: [i, j] };
    }
  }
  return null;
}

/** The leads at a circle: straight pieces with one end on its outline that run out from it. */
function circleLeads(c: XY, r: number, pieces: readonly Piece[], skip: ReadonlySet<number>, tol: number, params: InkParams): { dir: XY; far: XY; piece: number }[] {
  const out: { dir: XY; far: XY; piece: number }[] = [];
  pieces.forEach((p, k) => {
    if (skip.has(k) || p.type !== 'segment') return;
    for (const [n, f] of [
      [p.a, p.b],
      [p.b, p.a],
    ]) {
      if (Math.abs(distance(n, c) - r) > 0.35 * r + tol || distance(f, c) < distance(n, c) + 0.3 * r) continue;
      if (angleBetween(sub(f, n), sub(n, c)) > params.leadAngle) continue;
      out.push({ dir: unit(sub(n, c)), far: f, piece: k });
      return;
    }
  });
  return out;
}

/**
 * An arrow drawn small inside a circle, its head no clean V: a straight shaft, and the rest of what
 * is inside (a U cupped round its end, a tick across it, a hook drawn on) bunched at one end of it.
 * Returns the shaft's tail and tip, and the pieces.
 */
function innerArrow(pieces: readonly Piece[], within: readonly number[], r: number): { tail: XY; tip: XY; pieces: number[] } | null {
  for (const k of within) {
    const shaft = pieces[k];
    if (shaft.type !== 'segment') continue;
    const length = distance(shaft.a, shaft.b);
    if (length < 0.35 * r) continue;
    for (const [tail, tip] of [
      [shaft.a, shaft.b],
      [shaft.b, shaft.a],
    ]) {
      const u = unit(sub(tip, tail));
      const along = (p: XY) => dot(sub(p, tail), u) / length;
      // A short piece at the tail is the pen setting down, not the head.
      const head = within.filter((j) => j !== k && !pointsOf(pieces[j]).every((p) => distance(p, tail) <= 0.3 * length));
      if (!head.length || head.some((j) => pieces[j].type === 'ellipse' || pieces[j].type === 'arrow')) continue;
      const points = head.flatMap((j) => pointsOf(pieces[j]));
      // The head near the tip, its middle in the front third (a '+' crosses at the middle); and it
      // stands out across the shaft.
      if (!points.every((p) => distance(p, tip) <= length && along(p) >= 0.3)) continue;
      if (points.reduce((t, p) => t + along(p), 0) / points.length < 0.7) continue;
      const across = points.map((p) => dot(sub(p, tip), perp(u)));
      if (Math.max(...across) - Math.min(...across) < 0.3 * length) continue;
      // A head drawn on in the shaft's stroke is a hook, short beside it; a tilde's pieces are not.
      const own = head.filter((j) => pieces[j].strokes.join() === shaft.strokes.join());
      if (inkOf(pieces, own) > 1.2 * length) continue;
      return { tail, tip, pieces: [k, ...within.filter((j) => j !== k)] };
    }
  }
  return null;
}

/**
 * An arrow beside a circle drawn loosely, its head a single barb, a hook or a tick: a straight
 * piece running round the circle (not out from it, as a lead does) at 1.05 to 2.8 radii, with more
 * ink at one of its ends, the tip. Only asked for when a sine is inside.
 */
function besideArrow(c: XY, r: number, pieces: readonly Piece[], skip: ReadonlySet<number>, axis: XY | null): { tail: XY; tip: XY; pieces: number[] } | null {
  const strokeSize = (j: number) => pieces.filter((q) => q.strokes.join() === pieces[j].strokes.join()).length;
  const band = (j: number) => !skip.has(j) && pointsOf(pieces[j]).every((p) => distance(p, c) >= 1.05 * r && distance(p, c) <= 2.8 * r);
  const candidates = pieces.map((_, j) => j).filter(band);
  const shafts = candidates
    .filter((j) => pieces[j].type === 'segment')
    .sort((x, y) => {
      const [p, q] = [pieces[x], pieces[y]] as Extract<Piece, { type: 'segment' }>[];
      return distance(q.a, q.b) - distance(p.a, p.b);
    });
  for (const k of shafts) {
    const shaft = pieces[k] as Extract<Piece, { type: 'segment' }>;
    const length = distance(shaft.a, shaft.b);
    if (length < 0.5 * r || lineAngle(sub(shaft.b, shaft.a), sub(mid(shaft.a, shaft.b), c)) < Math.PI / 3) continue;
    // Alongside the leads, and no letter (a label beside the source).
    if ((axis && lineAngle(sub(shaft.b, shaft.a), axis) > Math.PI / 6) || strokeSize(k) > 3) continue;
    // Its whole stroke beside the circle: not the stem of a letter reaching out of the band.
    if (pieces.some((q, j) => q.strokes.join() === shaft.strokes.join() && !candidates.includes(j))) continue;
    for (const [tail, tip] of [
      [shaft.a, shaft.b],
      [shaft.b, shaft.a],
    ]) {
      const u = unit(sub(tip, tail));
      // The rest of its stroke, and other strokes touching the tip; a barb reaches back along the
      // shaft less than a U's second stem does.
      const near = (j: number) => pointsOf(pieces[j]).every((p) => distance(p, tip) <= 0.8 * length && dot(sub(tip, p), u) <= 0.75 * length);
      const own = candidates.filter((j) => j !== k && pieces[j].strokes.join() === shaft.strokes.join());
      if (!own.every(near)) continue;
      const others = candidates.filter((j) => pieces[j].strokes.join() !== shaft.strokes.join() && pointsOf(pieces[j]).some((p) => distance(p, tip) <= 0.25 * length) && near(j));
      const head = [...own, ...others];
      const across = head.flatMap((j) => pointsOf(pieces[j])).map((p) => dot(sub(p, tip), perp(u)));
      if (head.length && Math.max(...across) - Math.min(...across) >= 0.1 * length) return { tail, tip, pieces: [k, ...head] };
    }
  }
  return null;
}

/** Circles: sources by what is inside them, and terminals. */
function circles(pieces: readonly Piece[], strokes: (k: number) => number[], tol: number, zoom: number, params: InkParams): Body[] {
  const out: Body[] = [];
  pieces.forEach((circle, k) => {
    if (circle.type !== 'ellipse') return;
    const { center: c, rx, ry } = circle.ellipse;
    if (ry / rx < 0.55 || 2 * rx < params.symbolMinSize / zoom) return;
    const r = (rx + ry) / 2;
    const skip = new Set([k]);
    const base = { half: r, width: 2 * r, pieces: [k] };
    const at = (u: XY): Frame => ({ c, u });
    const leads = circleLeads(c, r, pieces, skip, tol, params);
    /** The axis the leads give, if any. */
    const leadAxis = leads.length ? unit(leads.length > 1 ? sub(leads[1].dir, leads[0].dir) : leads[0].dir) : null;
    const within = pieces.map((_, i) => i).filter((i) => !skip.has(i) && pointsOf(pieces[i]).every((p) => distance(p, c) <= 1.3 * r));
    // A straight piece through the middle.
    const through = pieces.findIndex((p, i) => !skip.has(i) && p.type === 'segment' && distance(p.a, p.b) >= 1.25 * r && segmentDistance(p.a, p.b, c) <= 0.3 * r);
    // An arrow inside, or beside the circle (AC current source).
    const arrowIn = within.find((i) => pieces[i].type === 'arrow');
    const arrowBy = pieces.findIndex((p, i) => {
      if (skip.has(i) || p.type !== 'arrow' || within.includes(i)) return false;
      const m = mid(p.tail, p.tip);
      return distance(m, c) >= 1.05 * r && distance(m, c) <= 2.6 * r && lineAngle(sub(p.tip, p.tail), sub(m, c)) > Math.PI / 3;
    });
    // A sine: a stroke inside that is not one straight piece, nor a dot, nor a '+'.
    const curvy = within.filter((i) => {
      const p = pieces[i];
      if (p.type === 'mark' || p.type === 'zigzag' || p.type === 'coil') return true;
      if (p.type !== 'segment') return false;
      // A stroke of several straight pieces inside.
      return pieces.filter((q, j) => q.type === 'segment' && strokes(j).join() === strokes(i).join()).length > 1;
    });
    const sine = curvy.length && boxOf(curvy.flatMap((i) => pointsOf(pieces[i]))).w >= 0.6 * r ? curvy : null;

    const throughSeg = through >= 0 ? (pieces[through] as Extract<Piece, { type: 'segment' }>) : null;
    const beyond = !!throughSeg && Math.min(distance(throughSeg.a, c), distance(throughSeg.b, c)) >= 1.3 * r;
    // Inside the circle, with an arrow's head drawn on beside it, it is the arrow's shaft (below).
    if (throughSeg && (beyond || arrowIn === undefined)) {
      const p = throughSeg;
      const d = unit(sub(p.b, p.a));
      const across = leadAxis && lineAngle(leadAxis, d) > Math.PI / 4;
      const pieces2 = [k, through];
      // A head drawn apart at one end, inside: the shaft of a current source's arrow.
      const headed = beyond ? null : innerArrow(pieces, within, r);
      if (headed && headed.pieces[0] === through) {
        out.push({ kind: 'currentSource', style: 'circle-arrow', frame: at(unit(sub(headed.tip, headed.tail))), ...base, score: 0.85, polar: true, pieces: [k, ...headed.pieces] });
      } else if (beyond) {
        const [a, b] = local(at(d), p.a).x < 0 ? [p.a, p.b] : [p.b, p.a];
        out.push({ kind: 'voltageSource', style: 'circle-line', frame: at(d), ...base, score: 0.9, pieces: pieces2, leads: [a, b] });
      } else if (across) {
        out.push({ kind: 'currentSource', style: 'circle-line-across', frame: at(perp(d)), ...base, score: 0.85, pieces: pieces2 });
      } else if (leadAxis) {
        out.push({ kind: 'voltageSource', style: 'circle-line', frame: at(d), ...base, score: 0.85, pieces: pieces2 });
      } else {
        out.push({ kind: 'voltageSource', style: 'circle-line', frame: at(d), ...base, score: 0.5, pieces: pieces2 });
        out.push({ kind: 'currentSource', style: 'circle-line-across', frame: at(perp(d)), ...base, score: 0.45, pieces: pieces2 });
      }
      return;
    }
    if (sine && arrowBy >= 0) {
      const p = pieces[arrowBy] as Extract<Piece, { type: 'arrow' }>;
      out.push({ kind: 'acCurrentSource', style: 'circle-tilde-arrow', frame: at(unit(sub(p.tip, p.tail))), ...base, score: 0.9, polar: true, pieces: [k, ...sine, arrowBy] });
      return;
    }
    const beside = sine ? besideArrow(c, r, pieces, new Set([k, ...within, ...leads.map((l) => l.piece)]), leadAxis) : null;
    if (sine && beside) {
      out.push({ kind: 'acCurrentSource', style: 'circle-tilde-arrow', frame: at(unit(sub(beside.tip, beside.tail))), ...base, score: 0.85, polar: true, pieces: [k, ...sine, ...beside.pieces] });
      return;
    }
    if (arrowIn !== undefined) {
      const p = pieces[arrowIn] as Extract<Piece, { type: 'arrow' }>;
      // With a shaft drawn apart (a line through, the arrow piece only its head), along the shaft.
      const shaft = throughSeg && !beyond ? (distance(throughSeg.b, p.tip) <= distance(throughSeg.a, p.tip) ? [throughSeg.a, throughSeg.b] : [throughSeg.b, throughSeg.a]) : [p.tail, p.tip];
      out.push({ kind: 'currentSource', style: 'circle-arrow', frame: at(unit(sub(shaft[1], shaft[0]))), ...base, score: 0.9, polar: true, pieces: [k, arrowIn, ...(throughSeg && !beyond ? [through] : [])] });
      return;
    }
    const plus = plusOf(pieces, within, r);
    if (plus) {
      const rest = within.filter((i) => !plus.pieces.includes(i) && pieces[i].type === 'segment');
      const minus = rest.find((i) => {
        const p = pieces[i] as Extract<Piece, { type: 'segment' }>;
        return distance(p.a, p.b) <= 1.1 * r && distance(mid(p.a, p.b), plus.at) >= 0.5 * r;
      });
      if (minus !== undefined) {
        const m = pieces[minus] as Extract<Piece, { type: 'segment' }>;
        const u = unit(sub(mid(m.a, m.b), plus.at));
        out.push({ kind: 'voltageSource', style: 'circle-plus-minus', frame: at(u), ...base, score: 0.9, polar: true, pieces: [k, ...plus.pieces, minus] });
      } else {
        const axis = leadAxis ?? unit(sub(c, plus.at));
        // Pin a is on the side of the +.
        const u = dot(sub(plus.at, c), axis) <= 0 ? axis : scaled(axis, -1);
        out.push({ kind: 'voltageSource', style: 'circle-plus-minus', frame: at(u), ...base, score: 0.7, polar: true, pieces: [k, ...plus.pieces] });
      }
      return;
    }
    // A small arrow inside, its head drawn loosely; before the sine, which a U would pass for.
    const small = innerArrow(pieces, within, r);
    if (small) {
      out.push({ kind: 'currentSource', style: 'circle-arrow', frame: at(unit(sub(small.tip, small.tail))), ...base, score: 0.8, polar: true, pieces: [k, ...small.pieces] });
      return;
    }
    if (sine) {
      out.push({ kind: 'acVoltageSource', style: 'circle-tilde', frame: at(leadAxis ?? { x: 1, y: 0 }), ...base, score: 0.9, either: !leadAxis, pieces: [k, ...sine] });
      return;
    }
    if (!within.length && leads.length <= 1) out.push({ kind: 'terminal', style: 'circle', frame: at({ x: 1, y: 0 }), ...base, score: 0.8 });
    // Leads on both sides and nothing in it: a source, its kind drawn into it next (C4d).
    else if (!within.length && leadAxis && leads.length >= 2) out.push({ kind: 'source', style: 'circle', frame: at(leadAxis), ...base, score: 0.7 });
    // Leads on both sides and signs not read: a source all the same, its polarity unknown.
    else if (within.length && leadAxis && leads.length >= 2) out.push({ kind: 'voltageSource', style: 'circle-plus-minus', frame: at(leadAxis), ...base, score: 0.6, pieces: [k, ...within] });
  });
  return out;
}

/** Whether no line across meets an end of `bar`: plates and bars end free, a box's sides do not. */
const freeEnds = (bar: Line, lines: readonly Line[], tol: number) => {
  const near = Math.min(tol, 0.25 * distance(bar.a, bar.b));
  return !lines.some((k) => k !== bar && lineAngle(k.u, bar.u) > Math.PI / 4 && [bar.a, bar.b].some((e) => [k.a, k.b].some((p) => distance(p, e) <= near)));
};

/** Two parallel plates of about the same length, close together: a capacitor; a long and a short one: a battery. */
function plates(pieces: readonly Piece[], lines: readonly Line[], tol: number, zoom: number, params: InkParams): Body[] {
  const out: Body[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = 0; j < lines.length; j++) {
      if (i === j) continue;
      const [P, Q] = [lines[i], lines[j]];
      const [lp, lq] = [distance(P.a, P.b), distance(Q.a, Q.b)];
      // Each pair once, the longer plate first (pin a: a battery's +).
      if (lp < lq || (lp === lq && i > j)) continue;
      if (lineAngle(P.u, Q.u) > params.boxParallel || lp < params.symbolMinSize / zoom) continue;
      const [mp, mq] = [mid(P.a, P.b), mid(Q.a, Q.b)];
      const u = perp(P.u);
      const gap = dot(sub(mq, mp), u);
      const axis = gap >= 0 ? u : scaled(u, -1);
      const shift = Math.abs(dot(sub(mq, mp), P.u));
      if (Math.abs(gap) < 0.1 * lp || Math.abs(gap) > 0.75 * lp || shift > 0.25 * lp) continue;
      // Ends closed by pieces across are a box, not plates.
      const f: Frame = { c: mid(mp, mq), u: axis };
      const closing = lines.some(
        (k) => k !== P && k !== Q && lineAngle(k.u, axis) < params.boxParallel && [k.a, k.b].every((p) => Math.abs(Math.abs(local(f, p).y) - lq / 2) <= tol && Math.abs(local(f, p).x) <= Math.abs(gap) / 2 + tol),
      );
      if (closing || !freeEnds(P, lines, tol) || !freeEnds(Q, lines, tol)) continue;
      // A heavy short plate (drawn over and over) is a battery's −, whatever its length.
      const heavy = (l: Line) => l.pieces.some((k) => pieces[k].type === 'segment' && !!(pieces[k] as Extract<Piece, { type: 'segment' }>).heavy);
      const ratio = heavy(Q) && !heavy(P) ? Math.min(lq / lp, 0.6) : lq / lp;
      const used = [...P.pieces, ...Q.pieces];
      const body = { frame: f, half: Math.abs(gap) / 2, width: lp, pieces: used };
      if (ratio >= 0.65) out.push({ kind: 'capacitor', style: 'plates', ...body, score: 0.5 + 0.4 * clamp01((ratio - 0.65) / 0.2) });
      if (ratio <= 0.8) out.push({ kind: 'voltageSource', style: 'battery', ...body, polar: true, score: 0.5 + 0.4 * clamp01((0.8 - ratio) / 0.25) });
    }
  }
  return out;
}

/** Grounds: two or more bars below the longest, each shorter than it, with a stem to the longest. */
function grounds(pieces: readonly Piece[], lines: readonly Line[], tol: number, zoom: number, params: InkParams): Body[] {
  const out: Body[] = [];
  for (const L of lines) {
    const length = distance(L.a, L.b);
    if (length < params.symbolMinSize / zoom) continue;
    const m = mid(L.a, L.b);
    const n = perp(L.u);
    for (const side of [1, -1]) {
      const down = scaled(n, side);
      // The last bar may be so short it reads as a dot; one on another bar is where its pen landed.
      const dots: Line[] = pieces.flatMap((p, k) => (p.type === 'dot' && !lines.some((k) => k !== L && segmentDistance(k.a, k.b, p.at) <= Math.min(tol / 2, 0.1 * distance(k.a, k.b))) ? [{ pieces: [k], a: p.at, b: p.at, u: L.u }] : []));
      // A short bar's angle says little: it may lean as far as half the join gap over its length.
      const parallel = (k: Line) => lineAngle(k.u, L.u) <= Math.max(params.boxParallel, Math.atan2(tol / 2, distance(k.a, k.b)));
      const bars = [...lines.filter((k) => k !== L && parallel(k)), ...dots]
        .map((k) => ({ k, d: dot(sub(mid(k.a, k.b), m), down), len: distance(k.a, k.b), shift: Math.abs(dot(sub(mid(k.a, k.b), m), L.u)) }))
        .filter((b) => b.d > 0.05 * length && b.d < 1.5 * length && b.len < 0.9 * length && b.shift < 0.25 * length)
        .sort((x, y) => x.d - y.d);
      // Every bar shorter than the first; a hand does not keep the others in order.
      const row = bars;
      if (!row.length) continue;
      if (![L, ...row.map((b) => b.k)].every((bar) => freeEnds(bar, lines, tol))) continue;
      const stem = lines.find((k) => k !== L && lineAngle(k.u, n) <= params.boxParallel && [k.a, k.b].some((p) => distance(p, m) <= 0.2 * length + tol) && [k.a, k.b].some((p) => dot(sub(p, m), down) < -0.2 * length));
      // Two bars at least: one bar and a stem is a T, or an I with serifs.
      if (row.length < 2) continue;
      const pin = stem ? ([stem.a, stem.b].reduce((x, y) => (dot(sub(x, m), down) < dot(sub(y, m), down) ? x : y))) : sub(m, scaled(down, length / 3));
      const score = stem ? 0.95 : 0.85;
      out.push({ kind: 'ground', style: 'bars', frame: { c: pin, u: L.u }, half: length / 2, width: length, score, down, pieces: [...L.pieces, ...row.flatMap((b) => b.k.pieces), ...(stem?.pieces ?? [])] });
    }
  }
  return out;
}

/** Kinds whose two pins are alike: turned by a half turn they are the same part. */
const SYMMETRIC = new Set<SymbolKind>(['resistor', 'capacitor', 'inductor', 'impedance', 'powerLoad']);

/** The rotation (quarter turns, halves for a resistor) nearest to direction `d` at `offset`, and how far off it is (radians). */
function rotationOf(d: XY, offset: number, diagonal: boolean): { rotation: number; error: number } {
  const angle = Math.atan2(d.y, d.x) - offset;
  const step = diagonal ? Math.PI / 4 : Math.PI / 2;
  const k = Math.round(angle / step);
  const rotation = ((((k * step) / (Math.PI / 2)) % 4) + 4) % 4;
  return { rotation: Math.round(rotation * 2) / 2, error: Math.abs(angle - k * step) };
}

/** A body with its leads, its rotation and its final score. */
function finished(body: Body, pieces: readonly Piece[], taken: ReadonlySet<number>, tol: number, params: InkParams): SymbolReading {
  const skip = new Set([...taken, ...body.pieces]);
  /** The lead leaving the body's end at `end` outwards along `out`, if one is drawn. */
  const leadAt = (end: XY, out: XY) => {
    let best: { far: XY; piece: number; d: number } | null = null;
    pieces.forEach((p, k) => {
      if (skip.has(k) || p.type !== 'segment') return;
      for (const [n, f] of [
        [p.a, p.b],
        [p.b, p.a],
      ]) {
        const d = distance(n, end);
        if (d > Math.max(tol, 0.35 * body.width) || angleBetween(sub(f, n), out) > params.leadAngle || distance(n, f) < tol / 2) continue;
        if (!best || d < best.d) best = { far: f, piece: k, d };
      }
    });
    return best as { far: XY; piece: number; d: number } | null;
  };
  const leadsAlong = (u: XY) => {
    const [a, b] = [leadAt(world({ c: body.frame.c, u }, { x: -body.half, y: 0 }), scaled(u, -1)), leadAt(world({ c: body.frame.c, u }, { x: body.half, y: 0 }), u)];
    return { u, a, b, count: (a ? 1 : 0) + (b ? 1 : 0) };
  };
  let u = body.frame.u;
  let found = body.kind === 'ground' || body.kind === 'terminal' ? { u, a: null, b: null, count: 0 } : leadsAlong(u);
  if (body.either) {
    const other = leadsAlong(perp(u));
    if (other.count > found.count) [found, u] = [other, other.u];
  }
  let leads: [XY | null, XY | null] = body.leads ?? [found.a?.far ?? null, found.b?.far ?? null];
  let leadPieces: [number | null, number | null] = body.leads ? [null, null] : [found.a?.piece ?? null, found.b?.piece ?? null];

  let turned: { rotation: number; error: number };
  if (body.wiper) turned = rotationOf(body.wiper, -Math.PI / 2, false);
  else if (body.down) turned = rotationOf(body.down, Math.PI / 2, false);
  else if (body.kind === 'terminal') turned = { rotation: 0, error: 0 };
  else turned = rotationOf(u, 0, body.kind === 'resistor');
  let rotation = turned.rotation;
  const swap = () => {
    leads = [leads[1], leads[0]];
    leadPieces = [leadPieces[1], leadPieces[0]];
  };
  if (SYMMETRIC.has(body.kind) && rotation >= 2) {
    rotation -= 2;
    swap();
  }
  // A potentiometer's axis follows its wiper: pin a on the left of the wiper's way out.
  if (body.wiper && dot(perp(body.wiper), u) < 0) swap();
  // A resistor may be turned by 45° too, so it is at most 22.5° off; a hand draws 45° shallow or
  // steep, so it loses only half as fast (up to 20 %).
  const step = body.kind === 'resistor' ? Math.PI / 8 : Math.PI / 4;
  const upright = 1 - (0.4 * Math.min(turned.error, step)) / (Math.PI / 4);
  const leadBonus = body.kind === 'ground' || body.kind === 'terminal' ? 1 : 0.85 + 0.075 * (leads.filter(Boolean).length);
  return {
    kind: body.kind,
    style: body.style,
    centre: body.frame.c,
    rotation,
    score: body.score * upright * leadBonus,
    length: 2 * body.half,
    leads,
    ...(body.wiperEnd && { wiperEnd: body.wiperEnd }),
    pieces: [...new Set(body.pieces)],
    leadPieces,
  };
}

/** Every reading of the parts `pieces` draw, best first. */
export function symbols(pieces: readonly Piece[], zoom = 1, params: InkParams = INK_PARAMS): SymbolReading[] {
  const tol = params.joinGap / zoom;
  const lines = linesOf(pieces, tol, params);
  const strokes = (k: number) => pieces[k].strokes;
  const boxed = boxes(pieces, lines, tol, zoom, params).flatMap((b) => dressed(b, pieces, new Set(), tol));
  // A zigzag that fills a box is its fill, not a resistor.
  const fill = new Set(boxed.filter((b) => b.style === 'filled-box').flatMap((b) => b.pieces));
  const bodies: Body[] = [
    ...boxed,
    ...strokeBodies(pieces, zoom, params)
      .filter((b) => !b.pieces.some((k) => fill.has(k)))
      .flatMap((b) => dressed(b, pieces, new Set(), tol)),
    ...circles(pieces, strokes, tol, zoom, params),
    ...plates(pieces, lines, tol, zoom, params),
    ...grounds(pieces, lines, tol, zoom, params),
  ];
  return bodies.map((b) => finished(b, pieces, new Set(), tol, params)).sort((x, y) => y.score - x.score);
}

/** The best readings that share no piece of a body, each scoring at least `symbolMinScore`. */
export function chosenSymbols(readings: readonly SymbolReading[], params: InkParams = INK_PARAMS): SymbolReading[] {
  const taken = new Set<number>();
  const out: SymbolReading[] = [];
  for (const r of readings) {
    if (r.score < params.symbolMinScore || r.pieces.some((k) => taken.has(k))) continue;
    r.pieces.forEach((k) => taken.add(k));
    out.push(r);
  }
  return out;
}

type Symbols = { pieces: Piece[]; all: SymbolReading[]; chosen: SymbolReading[] };
/** The last reading of each list of strokes: the arbiter and the editor read the same cluster in turn. */
const READ = new WeakMap<readonly Stroke[], { zoom: number; params: InkParams; read: Symbols }>();

/** The parts drawn by the strokes of one cluster: its pieces, and the readings chosen among them. */
export function readSymbols(strokes: readonly Stroke[], zoom = 1, params: InkParams = INK_PARAMS): Symbols {
  const last = READ.get(strokes);
  if (last && last.zoom === zoom && last.params === params) return last.read;
  const pieces = piecesOf(strokes, zoom, params);
  const all = symbols(pieces, zoom, params);
  const read = { pieces, all, chosen: chosenSymbols(all, params) };
  READ.set(strokes, { zoom, params, read });
  return read;
}

/** A part already placed, as marks drawn into it see it: a box or a circle, its middle, its axis (pin a to pin b) and its size. */
export interface PlacedBody {
  shape: 'box' | 'circle';
  centre: XY;
  u: XY;
  /** Half its length along the axis (a circle's radius), and its width across. */
  half: number;
  width: number;
  /** How far out its pins lie from the middle. */
  reach: number;
  /** A mark it has already (a circle's ~), read with the new ones. */
  sine?: boolean;
}

/**
 * What `strokes` drawn into a part already placed make of it (C4d): a box with a fill, a wiper, a
 * Z or a P; a circle with +/−, a line, a ~ or an arrow. The body is the placed part's, so only the
 * marks are read, by the rules that read them drawn with a body; every stroke must be part of a
 * mark. Null where they make nothing more of it.
 */
export function marked(placed: PlacedBody, strokes: readonly Stroke[], zoom = 1, params: InkParams = INK_PARAMS): SymbolReading | null {
  const tol = params.joinGap / zoom;
  const pieces = piecesOf(strokes, zoom, params);
  if (!pieces.length) return null;
  const frame: Frame = { c: placed.centre, u: placed.u };
  let all: Piece[] = pieces;
  let bodies: Body[];
  if (placed.shape === 'box') {
    const body: Body = { kind: 'resistor', style: 'box', frame, half: placed.half, width: placed.width, score: 1, pieces: [] };
    // A P where one shows, a Z where a mark of some size is no P; a dot is no letter.
    const letter = letterIn(pieces, pieces.map((_, k) => k));
    const extent = boxOf(pieces.flatMap((p) => pointsOf(p)));
    const sized = Math.max(extent.w, extent.h) >= 0.4 * placed.width;
    bodies = dressed(body, pieces, new Set(), tol).filter((b) => (b.kind !== 'impedance' || (sized && letter !== 'P')) && (b.kind !== 'powerLoad' || letter === 'P'));
  } else {
    // The circle and its leads, as pieces of strokes not drawn: the marks read against them.
    const r = placed.half;
    const k = pieces.length;
    const lead = (side: number): Piece => ({ type: 'segment', strokes: [-2 - (side > 0 ? 1 : 0)], a: world(frame, { x: side * r, y: 0 }), b: world(frame, { x: side * placed.reach, y: 0 }) });
    all = [...pieces, { type: 'ellipse', strokes: [-1], ellipse: { center: placed.centre, rx: r, ry: r, angle: 0 } }, lead(-1), lead(1)];
    if (placed.sine) {
      const sine = Array.from({ length: 9 }, (_, i) => ({ x: placed.centre.x + r * (-0.6 + 0.15 * i), y: placed.centre.y - 0.4 * r * Math.sin((Math.PI * i) / 4) }));
      all.push({ type: 'mark', strokes: [-4], points: sine, scribble: false });
    }
    bodies = circles(all, (j) => all[j].strokes, tol, zoom, params).filter((b) => b.pieces.includes(k) && b.kind !== 'terminal');
  }
  // Every stroke drawn is the marks': a piece of a head beside the arrow's tip may be left over.
  const best = bodies
    .filter((b) => b.kind !== 'resistor' && strokes.every((_, i) => b.pieces.some((k) => all[k].strokes.includes(i))))
    .sort((x, y) => y.score - x.score)[0];
  return best ? finished(best, all, new Set(), tol, params) : null;
}
