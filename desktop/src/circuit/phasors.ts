import type { CircuitResponse, CircuitValue } from '../api';
import { unprefixed } from '../plot/axes';
import type { Phasor, PhasorKind } from '../plot/phasor';
import type { EditorElement, EditorKind } from './model';

/**
 * The phasors of a solved circuit for `components/PhasorDiagram.tsx`, from the magnitude
 * (`value`) and phase (`phaseValue`) the engine gives each U and I.
 */

type ElementResult = CircuitResponse['elements'][number];

const SOURCES = new Set<EditorKind>(['voltageSource', 'currentSource', 'acVoltageSource', 'acCurrentSource']);
const BASE: Record<PhasorKind, string> = { voltage: 'V', current: 'A' };

/** `U_{\text{R1}}`; ids are letters and digits, so they need no escaping. */
export const phasorLabel = (kind: PhasorKind, id: string) => `${kind === 'voltage' ? 'U' : 'I'}_{\\text{${id}}}`;

/**
 * A known value with a phase as a phasor in V or A; null for anything else: unknown, relative
 * (a percentage, on no common scale), or 0, which has no phase.
 */
export function phasorOf(value: CircuitValue | undefined, kind: PhasorKind, label: string): Phasor | null {
  if (!value || value.status !== 'known' || value.phaseValue == null) return null;
  const magnitude = unprefixed(value.value, value.unit, BASE[kind]);
  const degrees = Number(value.phaseValue);
  if (magnitude === null || !(magnitude > 0) || value.phaseValue.trim() === '' || !Number.isFinite(degrees)) return null;
  return { label, magnitude, degrees, kind };
}

/** Whether the circuit has exactly one frequency and it is not 0 Hz: then its results keep their phase. */
export function oneHarmonic(response: CircuitResponse | null | undefined): boolean {
  const frequencies = response?.frequencies ?? [];
  return frequencies.length === 1 && frequencies[0].value !== null && Number(frequencies[0].value) !== 0;
}

/** U and I of one part. */
export function partPhasors(result: ElementResult): Phasor[] {
  return [phasorOf(result.voltage, 'voltage', phasorLabel('voltage', result.id)), phasorOf(result.current, 'current', phasorLabel('current', result.id))].filter(
    (p): p is Phasor => p !== null,
  );
}

/**
 * U of every part in drawing order, or of those in `only` when it is not empty. A source's
 * voltage is `fixed`: chained, the voltages of the other parts of a mesh run up to it.
 */
export function circuitPhasors(elements: EditorElement[], results: ElementResult[], only: string[] = []): Phasor[] {
  const byId = new Map(results.map((r) => [r.id, r]));
  return elements.flatMap((element) => {
    if (only.length > 0 && !only.includes(element.id)) return [];
    const phasor = phasorOf(byId.get(element.id)?.voltage, 'voltage', phasorLabel('voltage', element.id));
    return phasor ? [{ ...phasor, fixed: SOURCES.has(element.kind) }] : [];
  });
}
