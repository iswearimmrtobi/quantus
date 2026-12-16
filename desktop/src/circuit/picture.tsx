import type { Frame } from '../schematic/frames';
import type { CanvasLabel } from '../schematic/labels';
import { guessedPicture, type Picture } from '../schematic/picture';
import { circuitKit, LabelText, partPlace } from './kit';
import type { EditorElement, EditorKind } from './model';

const KINDS: EditorKind[] = ['voltageSource', 'currentSource', 'acVoltageSource', 'acCurrentSource', 'resistor', 'capacitor', 'inductor', 'impedance', 'potentiometer', 'powerLoad', 'wire', 'ground', 'terminal', 'ink', 'source'];

export interface CircuitPictureOptions {
  /** Component frames around groups of parts. */
  frames?: Frame[];
  /** The text beside a part, its id by default; null for none. */
  label?(element: EditorElement): string | null;
  /** In the app's colours, or black on white for a file. */
  theme?: 'app' | 'export';
}

/**
 * A circuit, or a snippet of one, as a picture without an editor: for a choice between small
 * circuits or a figure beside a text. The labels' sizes are guessed from their text.
 */
export function circuitPicture(elements: EditorElement[], { frames = [], label = (e) => e.id, theme = 'app' }: CircuitPictureOptions = {}): Picture {
  const kit = circuitKit(KINDS);
  const labels: CanvasLabel[] = elements.flatMap((element) => {
    const place = partPlace(element);
    const text = place && label(element);
    if (!place || !text) return [];
    return [{ ...place, id: element.id, className: 'part-label', content: text, svg: <LabelText lines={[text]} />, guess: { w: 7 * text.length + 8, h: 16 } }];
  });
  return guessedPicture(kit, elements, labels, theme, undefined, frames);
}

/** A circuit picture in the page, scaled to its box. */
export function CircuitPicture({ elements, alt, className, ...options }: CircuitPictureOptions & { elements: EditorElement[]; alt: string; className?: string }) {
  const { svg, width, height } = circuitPicture(elements, options);
  return <img className={className} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} width={width} height={height} alt={alt} />;
}
