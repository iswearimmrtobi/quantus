/**
 * Seeded hand-drawn parts for tests, in the styles of the capture script (`src/capture/styles.tsx`):
 * each part in its own coordinates (the leads ending at (±40, 0), the wiper at (0, −40)), turned by
 * `rotation` quarter turns, scaled and moved. Letters and signs stay upright, as a hand writes them.
 * `split` draws a box as a hand does in the recorded circuits: the lead running on into the top
 * side, the rest as a U.
 */

import type { Stroke, XY } from './strokes';
import { arrow, box, circle, coil, handDrawn, head, line, polyline, random, zigzag, type Hand } from './synthetic';

export interface Drawn {
  centre: XY;
  /** Quarter turns; a half is 45°. */
  rotation: number;
  /** Drawing px per unit of the part's own coordinates. */
  scale: number;
  seed: number;
  /** A box drawn as the lead running on into its top side and a U. */
  split?: boolean;
}

/** The styles each kind is drawn in. */
export const SYNTHETIC_STYLES: Record<string, string[]> = {
  resistor: ['box', 'zigzag'],
  capacitor: ['plates'],
  inductor: ['filled-box', 'coil'],
  impedance: ['box-z'],
  potentiometer: ['box-arrow', 'zigzag-arrow'],
  voltageSource: ['circle-line', 'circle-plus-minus', 'battery'],
  acVoltageSource: ['circle-tilde'],
  currentSource: ['circle-arrow', 'circle-line-across'],
  acCurrentSource: ['circle-tilde-arrow'],
  powerLoad: ['box-p'],
  ground: ['bars'],
  terminal: ['circle'],
};

/** The strokes of a part of `kind` in `style`, drawn as `drawn` says. */
export function drawnSymbol(kind: string, style: string, drawn: Drawn): Stroke[] {
  const { centre, rotation, scale, seed } = drawn;
  const angle = (rotation * Math.PI) / 2;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  /** A point of the part's own coordinates on the canvas. */
  const T = (x: number, y: number): XY => ({ x: centre.x + scale * (x * cos - y * sin), y: centre.y + scale * (x * sin + y * cos) });
  /** A point offset from `at` without turning: letters stay upright. */
  const U = (at: XY, x: number, y: number): XY => ({ x: at.x + scale * x, y: at.y + scale * y });
  let n = 0;
  const hand = (): Hand => ({ seed: seed * 31 + n++, wobble: 0.6, jitter: 0.25 });
  const rnd = random(seed * 977 + 13);
  /** Strokes drawn one after another, each starting a little later. */
  const strokes: Stroke[] = [];
  let t0 = 0;
  const draw = (s: Stroke) => {
    strokes.push(s.map((p) => ({ ...p, t: p.t + t0 })));
    t0 += (s[s.length - 1]?.t ?? 0) + 150 + 100 * rnd();
  };
  const seg = (x0: number, y0: number, x1: number, y1: number) => draw(line(T(x0, y0), T(x1, y1), hand()));
  const leads = (inner: number) => {
    seg(-40, 0, -inner, 0);
    seg(inner, 0, 40, 0);
  };
  const boxed = (w: number, h: number) => {
    if (drawn.split) {
      draw(polyline([T(-40, 0), T(-w, 0), T(-w, -h), T(w, -h), T(w, 0), T(40, 0)], hand()));
      draw(polyline([T(-w, 0), T(-w, h), T(w, h), T(w, 0)], hand()));
    } else {
      leads(w);
      draw(box(T(0, 0), 2 * w * scale, 2 * h * scale, angle, hand(), { start: rnd() }));
    }
  };
  const zig = () => {
    leads(20);
    draw(zigzag(T(-20, 0), T(20, 0), 7, 7 * scale, hand()));
  };
  const ring = (r: number) => draw(circle(T(0, 0), r * scale, hand(), { start: rnd() }));
  const wiper = () => {
    seg(0, -40, 0, -9);
    draw(head(T(0, -40), T(0, -8), 6 * scale, hand()));
  };
  /** A sine, upright, about `at`. */
  const sine = (at: XY) =>
    draw(handDrawn((s) => ({ x: at.x + scale * (-9 + 18 * s), y: at.y - scale * 7 * Math.sin(2 * Math.PI * s) }), { ...hand(), wobble: 0.2 }));

  switch (`${kind} ${style}`) {
    case 'resistor box':
      boxed(20, 7);
      break;
    case 'resistor zigzag':
      zig();
      break;
    case 'capacitor plates':
      leads(6);
      seg(-6, -14, -6, 14);
      seg(6, -14, 6, 14);
      break;
    case 'inductor filled-box':
      boxed(20, 7);
      draw(zigzag(T(-18, 0), T(18, 0), 9, 5 * scale, hand()));
      break;
    case 'inductor coil':
      leads(20);
      draw(coil(T(-20, 0), T(20, 0), 4, 5 * scale, hand()));
      break;
    case 'impedance box-z': {
      boxed(20, 7);
      const c = T(0, 0);
      draw(polyline([U(c, -4, -4), U(c, 4, -4), U(c, -4, 4), U(c, 4, 4)], hand()));
      break;
    }
    case 'potentiometer box-arrow':
      boxed(20, 7);
      wiper();
      break;
    case 'potentiometer zigzag-arrow':
      zig();
      wiper();
      break;
    case 'voltageSource circle-line':
      seg(-40, 0, 40, 0);
      ring(14);
      break;
    case 'voltageSource circle-plus-minus': {
      leads(14);
      ring(14);
      const [p, m] = [T(-6.5, 0), T(6.5, 0)];
      draw(line(U(p, -3.5, 0), U(p, 3.5, 0), hand()));
      draw(line(U(p, 0, -3.5), U(p, 0, 3.5), hand()));
      draw(line(U(m, -3.5, 0), U(m, 3.5, 0), hand()));
      break;
    }
    case 'voltageSource battery':
      leads(4);
      seg(-4, -16, -4, 16);
      seg(4, -8, 4, 8);
      break;
    case 'acVoltageSource circle-tilde':
      leads(14);
      ring(14);
      sine(T(0, 0));
      break;
    case 'currentSource circle-arrow':
      leads(14);
      ring(14);
      draw(arrow(T(-8, 0), T(8, 0), 5 * scale, hand()));
      break;
    case 'currentSource circle-line-across':
      leads(14);
      ring(14);
      seg(0, -14, 0, 14);
      break;
    case 'acCurrentSource circle-tilde-arrow':
      leads(14);
      ring(14);
      sine(T(0, 0));
      draw(arrow(T(-9, -22), T(9, -22), 5 * scale, hand()));
      break;
    case 'powerLoad box-p': {
      leads(14);
      draw(box(T(0, 0), 28 * scale, 28 * scale, angle, hand(), { start: rnd() }));
      const c = T(0, 0);
      draw(polyline([U(c, -4, 8), U(c, -4, -8), U(c, 2, -8), U(c, 5, -5), U(c, 5, -3), U(c, 2, 0), U(c, -4, 0)], hand()));
      break;
    }
    case 'ground bars':
      seg(0, 0, 0, 8);
      seg(-12, 8, 12, 8);
      seg(-8, 13, 8, 13);
      seg(-4, 18, 4, 18);
      break;
    case 'terminal circle':
      ring(8);
      break;
    default:
      throw new Error(`no synthetic ${kind} ${style}`);
  }
  return strokes;
}
