import { useEffect, useRef, useState } from 'react';
import type { CircuitValue, SweepMark, SweepResponse } from '../api';
import { useT } from '../i18n';
import { logTicks, prefixed, tickStep, ticks } from '../plot/axes';
import { Katex } from './Katex';

interface Props {
  sweep: SweepResponse;
}

/** Room for the tick labels: left of the panels, under the lower one. */
const LEFT = 48;
const RIGHT = 12;
const TOP = 8;
const BOTTOM = 20;
/** Between the two panels. */
const GAP = 14;
/** The lowest |H| drawn: this far under the maximum; a notch at the engine's floor (−400 dB) would flatten the rest. */
const DEPTH = 120;
/** The readout's width, kept inside the plot. */
const READOUT_WIDTH = 150;

/** The prefix of a frequency's unit as a factor: `kHz` → 1000. */
const FACTORS: Record<string, number> = { T: 1e12, G: 1e9, M: 1e6, k: 1e3, '': 1, m: 1e-3, µ: 1e-6, u: 1e-6, n: 1e-9, p: 1e-12 };

/** A frequency as the engine gives it (with a prefix, `1.59 kHz`) in Hz; null if it has none. */
export function hertz(value: CircuitValue): number | null {
  if (value.value === null || !value.unit?.endsWith('Hz')) return null;
  const factor = FACTORS[value.unit.slice(0, -2)];
  const number = Number(value.value);
  return factor === undefined || !Number.isFinite(number) ? null : number * factor;
}

/** A phase step: a multiple of 15°, 45° or 90° that suits a phase axis, so about `count` ticks fit. */
function phaseStep(span: number, count: number): number {
  return [5, 15, 30, 45, 90, 180, 360, 720].find((step) => span / step <= count) ?? tickStep(span, count);
}

/** [min, max] of the finite values, widened a little and never empty. */
function range(values: number[], floor: number): [number, number] {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return [-1, 1];
  const max = Math.max(...finite);
  const min = Math.max(Math.min(...finite), floor === -Infinity ? -Infinity : max - floor);
  const pad = Math.max((max - min) * 0.06, 0.5);
  return [min - pad, max + pad];
}

/** The value at frequency `f`, linear between the two neighbouring points in log f. */
function at(frequency: number[], values: number[], f: number): number {
  let k = frequency.findIndex((x) => x >= f);
  if (k <= 0) return values[Math.max(k, 0)];
  const a = Math.log10(frequency[k - 1]);
  const b = Math.log10(frequency[k]);
  const s = (Math.log10(f) - a) / (b - a);
  return values[k - 1] + s * (values[k] - values[k - 1]);
}

/**
 * A Bode plot as a hand-drawn SVG: |H| in dB above, φ in degrees below, over a shared logarithmic
 * frequency axis. Cutoffs and resonances are dashed lines with their values; hovering shows f, |H|
 * and φ under the pointer.
 */
export function BodePlot({ sweep }: Props) {
  const { t, language } = useT();
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { frequency, magnitude, phase, marks } = sweep;
  const height = 360;
  const panel = (height - TOP - BOTTOM - GAP) / 2;
  const fMin = frequency[0];
  const fMax = frequency[frequency.length - 1];
  const inner = Math.max(width - LEFT - RIGHT, 10);
  const sx = (f: number) => LEFT + ((Math.log10(f) - Math.log10(fMin)) / (Math.log10(fMax) - Math.log10(fMin))) * inner;
  const fAt = (x: number) => 10 ** (Math.log10(fMin) + ((x - LEFT) / inner) * (Math.log10(fMax) - Math.log10(fMin)));

  const [mMin, mMax] = range(magnitude, DEPTH);
  const [pMin, pMax] = range(phase, -Infinity);
  const top = { y: TOP, min: mMin, max: mMax };
  const bottom = { y: TOP + panel + GAP, min: pMin, max: pMax };
  const sy = (p: typeof top, v: number) => p.y + panel - ((Math.max(v, p.min) - p.min) / (p.max - p.min)) * panel;

  const decimal = language === 'de' ? ',' : '.';
  const number = (v: number, digits = 4) => String(Number(v.toPrecision(digits))).replace('.', decimal).replace('-', '−');
  const fTicks = logTicks(fMin, fMax, Math.max(3, Math.round(inner / 22)));
  const mTicks = ticks(mMin, mMax, Math.max(3, Math.round(panel / 36)));
  const pSpacing = phaseStep(pMax - pMin, Math.max(3, Math.round(panel / 36)));
  const pTicks: number[] = [];
  for (let v = Math.ceil(pMin / pSpacing) * pSpacing; v <= pMax; v += pSpacing) pTicks.push(v);

  const curve = (p: typeof top, values: number[]) =>
    frequency.map((f, k) => `${sx(f).toFixed(1)},${sy(p, values[k]).toFixed(1)}`).join(' ');

  const placed = marks.flatMap((mark) => {
    const f = hertz(mark.frequency);
    return f !== null && f >= fMin && f <= fMax ? [{ mark, x: sx(f) }] : [];
  });

  const onMove = (event: React.PointerEvent) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setHover(x >= LEFT && x <= LEFT + inner ? x : null);
  };
  const hovered = hover === null ? null : fAt(hover);

  const panelFrame = (p: typeof top, key: string) => <rect key={key} className="bode-frame" x={LEFT} y={p.y} width={inner} height={panel} />;

  return (
    <div className="plot bode-plot">
      <div className="bode-canvas" ref={host} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
          <defs>
            <clipPath id="bode-magnitude">
              <rect x={LEFT} y={top.y} width={inner} height={panel} />
            </clipPath>
            <clipPath id="bode-phase">
              <rect x={LEFT} y={bottom.y} width={inner} height={panel} />
            </clipPath>
          </defs>
          {[top, bottom].map((p, i) =>
            fTicks.map((tick) => (
              <line
                key={`gx${i}-${tick.value}`}
                className={tick.major ? 'plot-grid' : 'plot-grid minor'}
                x1={sx(tick.value)}
                y1={p.y}
                x2={sx(tick.value)}
                y2={p.y + panel}
              />
            )),
          )}
          {mTicks.map((v) => (
            <line key={`gm${v}`} className="plot-grid" x1={LEFT} y1={sy(top, v)} x2={LEFT + inner} y2={sy(top, v)} />
          ))}
          {pTicks.map((v) => (
            <line key={`gp${v}`} className="plot-grid" x1={LEFT} y1={sy(bottom, v)} x2={LEFT + inner} y2={sy(bottom, v)} />
          ))}
          {panelFrame(top, 'ft')}
          {panelFrame(bottom, 'fb')}
          {placed.map(({ mark, x }, i) => (
            <line key={`m${i}`} className={`bode-mark kind-${mark.kind}`} x1={x} y1={top.y} x2={x} y2={bottom.y + panel} />
          ))}
          <polyline className="plot-curve" clipPath="url(#bode-magnitude)" points={curve(top, magnitude)} />
          <polyline className="plot-curve" clipPath="url(#bode-phase)" points={curve(bottom, phase)} />
          {hover !== null && <line className="bode-cursor" x1={hover} y1={top.y} x2={hover} y2={bottom.y + panel} />}
          {mTicks.map((v) => (
            <text key={`tm${v}`} className="plot-tick" x={LEFT - 6} y={sy(top, v) + 3.5} textAnchor="end">
              {number(v)}
            </text>
          ))}
          {pTicks.map((v) => (
            <text key={`tp${v}`} className="plot-tick" x={LEFT - 6} y={sy(bottom, v) + 3.5} textAnchor="end">
              {`${number(v)}°`}
            </text>
          ))}
          {fTicks.map((tick) => (
            <text key={`tf${tick.value}`} className="plot-tick" x={sx(tick.value)} y={height - 6} textAnchor="middle">
              {prefixed(tick.value, 3, decimal)}
            </text>
          ))}
          <text className="bode-title" x={LEFT + inner - 6} y={top.y + 14} textAnchor="end">
            {`${t('bode.magnitude')} |H| (dB)`}
          </text>
          <text className="bode-title" x={LEFT + inner - 6} y={bottom.y + 14} textAnchor="end">
            {`${t('bode.phase')} φ (°)`}
          </text>
          <text className="plot-tick bode-unit" x={LEFT + inner} y={height - 6} textAnchor="end">
            Hz
          </text>
        </svg>
        {placed.map(({ mark, x }, i) => (
          <div key={`l${i}`} className="bode-mark-label" style={{ left: x + 4, top: top.y + 2 + (i % 2) * 22 }}>
            <Katex latex={markLatex(mark)} />
          </div>
        ))}
        {hover !== null && hovered !== null && (
          <div className="plot-tooltip bode-readout" style={{ left: Math.min(hover + 10, width - READOUT_WIDTH), top: bottom.y - GAP - 34 }}>
            <div>f = {prefixed(hovered, 4, decimal)}Hz</div>
            <div>
              |H| = {number(at(frequency, magnitude, hovered))} dB · φ = {number(at(frequency, phase, hovered))}°
            </div>
          </div>
        )}
      </div>
      <div className="plot-footer bode-footer">
        <div className="plot-legend">
          {marks.map((mark, i) => (
            <span key={i} className="legend-item" title={t(mark.kind === 'cutoff' ? 'bode.cutoff' : 'bode.resonance')}>
              <span className={`bode-swatch kind-${mark.kind}`} />
              <Katex latex={`${markLatex(mark)}:\\ ${mark.magnitude.result ?? '?'},\\ ${mark.phase.result ?? '?'}`} />
            </span>
          ))}
          {sweep.quality?.result && (
            <span className="legend-item" title={t('bode.quality')}>
              <Katex latex={`Q = ${sweep.quality.result}`} />
            </span>
          )}
          {sweep.bandwidth?.result && (
            <span className="legend-item" title={t('bode.bandwidth')}>
              <Katex latex={`B = ${sweep.bandwidth.result}`} />
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** `f_c = 1.59 kHz` or `f_0 = 5.03 kHz`. */
function markLatex(mark: SweepMark): string {
  return `f_{${mark.kind === 'cutoff' ? 'c' : '0'}} = ${mark.frequency.result ?? '?'}`;
}
