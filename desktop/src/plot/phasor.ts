/**
 * The geometry of a phasor diagram: where each arrow starts and ends, and a scale per kind. No
 * drawing and no circuit here; `components/PhasorDiagram.tsx` draws it.
 */

export type PhasorKind = 'voltage' | 'current';

export interface Phasor {
  /** LaTeX, drawn at the tip: `U_{\text{R1}}`. */
  label: string;
  /** In the base unit of its kind (V or A), not below 0. */
  magnitude: number;
  degrees: number;
  kind: PhasorKind;
  /** Stays at the origin when the others are chained, as a source's voltage the chain ends on. */
  fixed?: boolean;
}

export interface Point {
  x: number;
  y: number;
}

/** An arrow from `from` to `to`, in its kind's unit, y up. */
export interface Placed {
  phasor: Phasor;
  from: Point;
  to: Point;
}

/** The phasor as a point, in its kind's unit: x the real part, y the imaginary part. */
export function tip({ magnitude, degrees }: Phasor): Point {
  const angle = (degrees * Math.PI) / 180;
  return { x: magnitude * Math.cos(angle), y: magnitude * Math.sin(angle) };
}

/**
 * Where each arrow goes. Without `chained` every one starts at the origin. With it, those of a
 * kind that are not `fixed` go head to tail in their order, so their sum ends where the last
 * one ends; the fixed ones stay at the origin.
 */
export function place(phasors: Phasor[], chained: boolean): Placed[] {
  const ends: Record<PhasorKind, Point> = { voltage: { x: 0, y: 0 }, current: { x: 0, y: 0 } };
  return phasors.map((phasor) => {
    const { x, y } = tip(phasor);
    if (!chained || phasor.fixed) return { phasor, from: { x: 0, y: 0 }, to: { x, y } };
    const from = ends[phasor.kind];
    const to = { x: from.x + x, y: from.y + y };
    ends[phasor.kind] = to;
    return { phasor, from, to };
  });
}

/** The farthest any arrow of `kind` reaches from the origin; 0 without one. */
export function reach(placed: Placed[], kind: PhasorKind): number {
  return placed
    .filter((p) => p.phasor.kind === kind)
    .reduce((far, { from, to }) => Math.max(far, Math.hypot(from.x, from.y), Math.hypot(to.x, to.y)), 0);
}

/**
 * The value of one grid division: the smallest 1, 2 or 5 times a power of ten with which `count`
 * divisions reach `far`. 1 when there is nothing to reach.
 */
export function division(far: number, count: number): number {
  if (!(far > 0) || !Number.isFinite(far)) return 1;
  const raw = far / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  // A little slack, so that 2.0000000001 V over 2 divisions is still 1 V each.
  const step = [1, 2, 5, 10].find((m) => m * magnitude >= raw * (1 - 1e-9))!;
  return Number((step * magnitude).toPrecision(12));
}
