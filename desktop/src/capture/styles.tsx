import { createContext, useContext, type ReactNode } from 'react';
import { HALF } from '../circuit/model';

/**
 * Each hand-drawn style of a symbol prompt (`test/ink/scripts/symbols.json`, plans/hand-drawn-circuits.md
 * Decisions → Symbols), drawn as the writer is to draw it. The editor draws one style per kind, so its
 * picture would show a box where a zigzag is asked for. Own coordinates as the editor's: the leads end
 * at (±HALF, 0), the wiper at (0, −HALF).
 */

/** Leads from the terminals to ±`inner`. */
const leads = (inner: number) => <path d={`M${-HALF} 0H${-inner}M${inner} 0H${HALF}`} />;
const box = <rect x="-20" y="-7" width="40" height="14" />;
const zigzag = <path d="M-20 0L-17.5 -7L-12.5 7L-7.5 -7L-2.5 7L2.5 -7L7.5 7L12.5 -7L17.5 7L20 0" />;
const circle = <circle r="14" />;
/**
 * Letters and signs stay upright when the part is turned, as a hand writes them: `<Upright>` turns
 * its content back about (`x`, `y`) by the rotation `StyledSymbol` gives it.
 */
const Rotation = createContext(0);
function Upright({ x = 0, y = 0, children }: { x?: number; y?: number; children: ReactNode }) {
  const rotation = useContext(Rotation);
  return <g transform={`rotate(${-rotation} ${x} ${y})`}>{children}</g>;
}
/** One period of a sine, as the editor draws it in an AC source. */
const sine = (
  <Upright>
    <path d="M-9 0C-7 -9 -2.5 -9 0 0S7 9 9 0" />
  </Upright>
);
/** A potentiometer's wiper: from its terminal down to the body, with an arrow head. */
const wiper = (
  <>
    <path d={`M0 ${-HALF}V-14`} />
    <path className="filled" d="M-4 -14L0 -7L4 -14Z" />
  </>
);

const STYLES: Record<string, Record<string, ReactNode>> = {
  resistor: {
    box: [leads(20), box],
    zigzag: [leads(20), zigzag],
  },
  capacitor: {
    plates: <path d={`M${-HALF} 0H-6M6 0H${HALF}M-6 -14V14M6 -14V14`} />,
  },
  inductor: {
    'filled-box': [leads(20), <rect className="filled" x="-20" y="-7" width="40" height="14" />],
    coil: <path d={`M${-HALF} 0H-20a5 5 0 0 1 10 0a5 5 0 0 1 10 0a5 5 0 0 1 10 0a5 5 0 0 1 10 0H${HALF}`} />,
  },
  impedance: {
    'box-z': [
      leads(20),
      box,
      <Upright>
        <path d="M-4 -3.5H4L-4 3.5H4" />
      </Upright>,
    ],
  },
  potentiometer: {
    'box-arrow': [leads(20), box, wiper],
    'zigzag-arrow': [leads(20), zigzag, wiper],
  },
  voltageSource: {
    'circle-line': [<path d={`M${-HALF} 0H${HALF}`} />, circle],
    'circle-plus-minus': [
      leads(14),
      circle,
      <Upright x={-6.5}>
        <path d="M-10 0h7M-6.5 -3.5v7" />
      </Upright>,
      <Upright x={6.5}>
        <path d="M3 0h7" />
      </Upright>,
    ],
    // The long plate is plus, on the left as the editor's +.
    battery: [leads(4), <path d="M-4 -16V16" />, <path className="thick" d="M4 -8V8" />],
  },
  acVoltageSource: {
    'circle-tilde': [leads(14), circle, sine],
  },
  currentSource: {
    'circle-arrow': [leads(14), circle, <path d="M-8 0H8M3 -4L8 0L3 4" />],
    'circle-line-across': [leads(14), circle, <path d="M0 -14V14" />],
  },
  acCurrentSource: {
    'circle-tilde-arrow': [leads(14), circle, sine, <path d="M-8 -21H8M3 -25L8 -21L3 -17" />],
  },
  powerLoad: {
    'box-p': [
      leads(14),
      <rect x="-14" y="-14" width="28" height="28" />,
      <Upright>
        <path d="M-4 8V-8H1.5a4 4 0 0 1 0 8H-4" />
      </Upright>,
    ],
  },
  ground: {
    bars: <path d="M0 0V8M-12 8H12M-8 13H8M-4 18H4" />,
  },
  terminal: {
    circle: <circle r="8" />,
  },
};

/** Whether a symbol prompt's kind and style has its own picture. */
export const hasStyle = (kind: string | undefined, style: string | undefined) => !!STYLES[kind ?? '']?.[style ?? ''];

/** The picture's frame for a rotation: the part with its leads and a margin. */
function viewBox(rotation: number): string {
  if (rotation === 90) return '-30 -48 60 96';
  if (rotation === 45) return '-38 -38 76 76';
  return '-48 -30 96 60';
}

/** A symbol prompt's part in the style asked for, turned by `rotation` degrees (0, 45 or 90). */
export function StyledSymbol({ kind, style, rotation, className, title }: { kind: string; style: string; rotation: number; className?: string; title: string }) {
  const shape = STYLES[kind]?.[style];
  return (
    <svg className={className} viewBox={viewBox(rotation)} role="img" aria-label={title}>
      <g className="styled-symbol" transform={`rotate(${rotation})`}>
        <Rotation.Provider value={rotation}>{Array.isArray(shape) ? shape.map((part, i) => <g key={i}>{part}</g>) : shape}</Rotation.Provider>
      </g>
    </svg>
  );
}
