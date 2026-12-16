/**
 * Tick positions for the hand-drawn plots: linear ticks at 1, 2 or 5 times a power of ten, and
 * logarithmic ones at 1, 2 and 5 in every decade.
 */

/** 1, 2 or 5 times a power of ten, so that about `count` ticks fit into `span`. */
export function tickStep(span: number, count: number): number {
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / magnitude;
  return (unit < 1.5 ? 1 : unit < 3.5 ? 2 : unit < 7.5 ? 5 : 10) * magnitude;
}

/** About `count` linear ticks in [min, max], each a multiple of the step; a tick near 0 is 0. */
export function ticks(min: number, max: number, count: number): number[] {
  const step = tickStep(max - min, count);
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/** A tick on a logarithmic axis; `major` at a power of ten. */
export interface LogTick {
  value: number;
  major: boolean;
}

/**
 * Ticks at 1, 2 and 5 times each power of ten in [min, max] (both > 0). With more decades than
 * `count` ticks would fit, only the powers of ten, and with still more every second or fifth one.
 */
export function logTicks(min: number, max: number, count: number): LogTick[] {
  if (!(min > 0) || !(max > min)) return [];
  const first = Math.floor(Math.log10(min));
  const last = Math.ceil(Math.log10(max));
  const decades = Math.log10(max) - Math.log10(min);
  const out: LogTick[] = [];
  const inside = (v: number) => v >= min * (1 - 1e-9) && v <= max * (1 + 1e-9);
  if (decades * 3 <= count) {
    for (let e = first; e <= last; e++) {
      for (const m of [1, 2, 5]) {
        const value = power(m, e);
        if (inside(value)) out.push({ value, major: m === 1 });
      }
    }
    return out;
  }
  const every = [1, 2, 5, 10, 20, 50].find((k) => decades / k <= count) ?? 100;
  for (let e = Math.ceil(first / every) * every; e <= last; e += every) {
    const value = power(1, e);
    if (inside(value)) out.push({ value, major: true });
  }
  return out;
}

/** m·10^e, exact in floating point for negative e too (`0.001`, not `0.0010000000000000002`). */
function power(m: number, e: number): number {
  return e >= 0 ? m * 10 ** e : m / 10 ** -e;
}

const PREFIXES: [number, string][] = [
  [1e12, 'T'],
  [1e9, 'G'],
  [1e6, 'M'],
  [1e3, 'k'],
  [1, ''],
  [1e-3, 'm'],
  [1e-6, 'µ'],
  [1e-9, 'n'],
  [1e-12, 'p'],
];

/**
 * A number with a metric prefix and at most `digits` significant digits, for a tick or a readout:
 * `2k`, `1.5M`, `100m`; `decimal` is the decimal separator.
 */
export function prefixed(value: number, digits = 3, decimal = '.'): string {
  if (value === 0 || !Number.isFinite(value)) return String(value);
  const size = Math.abs(value);
  const [factor, prefix] = PREFIXES.find(([f]) => size >= f * (1 - 1e-12)) ?? PREFIXES[PREFIXES.length - 1];
  const text = String(Number((value / factor).toPrecision(digits)));
  return `${decimal === '.' ? text : text.replace('.', decimal)}${prefix}`;
}

/**
 * A number given in a prefixed unit (`1.59` in `kHz`) in the base unit `base` (Hz); null if the
 * unit is not `base` with a metric prefix, or the number is not one. `u` counts as `µ`.
 */
export function unprefixed(value: string | null, unit: string | null, base: string): number | null {
  if (value === null || !unit?.endsWith(base)) return null;
  const prefix = unit.slice(0, -base.length).replace('u', 'µ');
  const factor = PREFIXES.find(([, p]) => p === prefix)?.[0];
  const number = Number(value);
  return factor === undefined || value.trim() === '' || !Number.isFinite(number) ? null : number * factor;
}
