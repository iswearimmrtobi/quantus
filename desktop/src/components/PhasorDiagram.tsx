import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { prefixed } from '../plot/axes';
import { division, place, reach, type Phasor, type PhasorKind, type Point } from '../plot/phasor';
import { Katex } from './Katex';

export type { Phasor } from '../plot/phasor';

interface Props {
  phasors: Phasor[];
  /** The free phasors of each kind head to tail (see `place`). */
  chained?: boolean;
  /** The diagram's height, px; it takes the width it is given. */
  height?: number;
}

/** Grid divisions from the origin to the edge of the circle the arrows stay in. */
const DIVISIONS = 4;
/** Room around that circle for the labels at the tips, px. */
const MARGIN = 26;
/** The arrowhead: its length and half its width, px. */
const HEAD = 9;
const HEAD_HALF = 4.5;
/** How far a label sits beyond its tip, px. */
const LABEL_GAP = 12;
/** An arrow shorter than this, px, is not drawn: it has no direction to show. */
const SHORTEST = 1;

const UNITS: Record<PhasorKind, string> = { voltage: 'V', current: 'A' };

/** `500 mV` for 0.5 and `V`. */
function withUnit(value: number, unit: string, decimal: string): string {
  const [, number, prefix] = prefixed(value, 3, decimal).match(/^(.*?)([^\d.,]?)$/)!;
  return `${number} ${prefix}${unit}`;
}

/**
 * Phasors on the complex plane as a hand-drawn SVG: voltages and currents each with their own
 * scale, colour and arrowhead (filled for U, open for I), labelled at their tips, with the scale
 * of each kind under it. Real part to the right, imaginary part up.
 */
export function PhasorDiagram({ phasors, chained = false, height = 300 }: Props) {
  const { t, language } = useT();
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(height);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const decimal = language === 'de' ? ',' : '.';
  const placed = place(phasors, chained);
  const kinds = (['voltage', 'current'] as const).filter((kind) => phasors.some((p) => p.kind === kind));
  const steps = { voltage: division(reach(placed, 'voltage'), DIVISIONS), current: division(reach(placed, 'current'), DIVISIONS) };

  const centre = { x: width / 2, y: height / 2 };
  const radius = Math.max(Math.min(width, height) / 2 - MARGIN, 10);
  const cell = radius / DIVISIONS;
  /** A point of `kind` in px, y down. */
  const px = (kind: PhasorKind, p: Point) => ({ x: centre.x + (p.x / steps[kind]) * cell, y: centre.y - (p.y / steps[kind]) * cell });

  // The grid fills the whole area, in steps of one division from the origin.
  const across = Math.ceil(width / 2 / cell);
  const down = Math.ceil(height / 2 / cell);
  const grid: number[] = [];
  for (let k = -Math.max(across, down); k <= Math.max(across, down); k++) if (k !== 0) grid.push(k);

  const arrows = placed.flatMap(({ phasor, from, to }, i) => {
    const a = px(phasor.kind, from);
    const b = px(phasor.kind, to);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(length >= SHORTEST)) return [];
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const head = Math.min(HEAD, length * 0.6);
    const base = { x: b.x - u.x * head, y: b.y - u.y * head };
    const side = { x: -u.y * HEAD_HALF * (head / HEAD), y: u.x * HEAD_HALF * (head / HEAD) };
    const wing = (s: number) => `${(base.x + s * side.x).toFixed(1)},${(base.y + s * side.y).toFixed(1)}`;
    const tipText = `${b.x.toFixed(1)},${b.y.toFixed(1)}`;
    // A filled head ends the shaft at its base; an open one lets the shaft run to the tip.
    const shaftEnd = phasor.kind === 'voltage' ? base : b;
    return [
      {
        key: i,
        phasor,
        label: { x: b.x + u.x * LABEL_GAP, y: b.y + u.y * LABEL_GAP },
        svg: (
          <g key={i} className={`phasor kind-${phasor.kind}`}>
            <line x1={a.x} y1={a.y} x2={shaftEnd.x} y2={shaftEnd.y} />
            {phasor.kind === 'voltage' ? (
              <polygon points={`${tipText} ${wing(1)} ${wing(-1)}`} />
            ) : (
              <polyline points={`${wing(1)} ${tipText} ${wing(-1)}`} />
            )}
          </g>
        ),
      },
    ];
  });

  return (
    <div className="plot phasor-diagram" role="img" aria-label={t('phasor.title')}>
      <div className="phasor-canvas" ref={host} style={{ height }}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
          {grid.map((k) => (
            <g key={k}>
              <line className="plot-grid" x1={centre.x + k * cell} y1={0} x2={centre.x + k * cell} y2={height} />
              <line className="plot-grid" x1={0} y1={centre.y + k * cell} x2={width} y2={centre.y + k * cell} />
            </g>
          ))}
          <line className="plot-axis" x1={0} y1={centre.y} x2={width} y2={centre.y} />
          <line className="plot-axis" x1={centre.x} y1={0} x2={centre.x} y2={height} />
          <text className="plot-tick" x={width - 4} y={centre.y - 4} textAnchor="end">
            Re
          </text>
          <text className="plot-tick" x={centre.x + 4} y={10}>
            Im
          </text>
          {arrows.map((arrow) => arrow.svg)}
        </svg>
        {arrows.map(({ key, phasor, label }) => (
          <div key={key} className={`phasor-label kind-${phasor.kind}`} style={{ left: label.x, top: label.y }}>
            <Katex latex={phasor.label} />
          </div>
        ))}
      </div>
      {kinds.length > 0 && (
        <div className="plot-footer phasor-footer">
          <div className="plot-legend">
            {kinds.map((kind) => (
              <span key={kind} className="legend-item">
                <span className={`phasor-swatch kind-${kind}`} />
                {t(kind === 'voltage' ? 'phasor.voltageScale' : 'phasor.currentScale', { value: withUnit(steps[kind], UNITS[kind], decimal) })}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
