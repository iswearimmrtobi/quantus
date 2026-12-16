/**
 * What the pen spike measures of the pointer events a device delivers (plans/hand-drawn-circuits.md
 * B1): per pointer type, pressure, tilt and twist, coalesced and predicted events, the buttons, hover,
 * touches while a pen is near, the time from an event to the next frame, and the event rate.
 * Pure, so that it can be tested without a browser.
 */

/** What one pointer event carried, as far as the spike looks at it. */
export interface Sample {
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'pointerrawupdate';
  pointerType: string;
  pointerId: number;
  /** The event's `timeStamp`, ms. */
  time: number;
  buttons: number;
  button: number;
  pressure: number;
  tiltX: number;
  tiltY: number;
  twist: number;
  width: number;
  height: number;
  /** `getCoalescedEvents().length`, or null without the function. */
  coalesced: number | null;
  /** `getPredictedEvents().length`, or null without the function. */
  predicted: number | null;
  /** Safari's `altitudeAngle`, when there is one. */
  altitude?: number;
}

export interface TypeStats {
  events: number;
  downs: number;
  /** Events while no button was down: hover (a pen or a mouse). */
  hover: number;
  pressure: { min: number; max: number };
  /** Pressures other than 0 and 0.5, the values of a device that has none. */
  pressureLevels: number;
  tilt: boolean;
  twist: boolean;
  altitude: boolean;
  /** Each `buttons` value seen, and each `button` of a down. */
  buttons: number[];
  button: number[];
  coalesced: { supported: boolean; events: number; samples: number };
  predicted: { supported: boolean; events: number; samples: number };
  /** Contact size, the largest seen. */
  size: { width: number; height: number };
  /** Event to the next animation frame, ms. */
  latencies: number[];
  /** Pressed strokes: their moves, coalesced samples and duration. */
  strokes: { moves: number; samples: number; ms: number };
}

export interface SpikeStats {
  types: Record<string, TypeStats>;
  /** Touches that went down while a pen was down or hovering, or within a second after. */
  touchesNearPen: number;
  /** Pens down now, by id, with the time they went down. */
  pensDown: Record<number, number>;
  /** When a pen was last seen, down or hovering, ms. */
  penSeen: number | null;
  /** Strokes being drawn, by pointer id: their start and their moves and samples so far. */
  open: Record<number, { start: number; last: number; moves: number; samples: number }>;
  /** Distinct pressure values per type, to count the levels. */
  pressures: Record<string, number[]>;
}

/** How long after a pen was last seen a touch still counts as near it, ms. */
export const PALM_WINDOW = 1000;
/** The most latencies kept per type. */
const LATENCIES = 2000;

export const newStats = (): SpikeStats => ({ types: {}, touchesNearPen: 0, pensDown: {}, penSeen: null, open: {}, pressures: {} });

const newType = (): TypeStats => ({
  events: 0,
  downs: 0,
  hover: 0,
  pressure: { min: Infinity, max: -Infinity },
  pressureLevels: 0,
  tilt: false,
  twist: false,
  altitude: false,
  buttons: [],
  button: [],
  coalesced: { supported: false, events: 0, samples: 0 },
  predicted: { supported: false, events: 0, samples: 0 },
  size: { width: 0, height: 0 },
  latencies: [],
  strokes: { moves: 0, samples: 0, ms: 0 },
});

const addOnce = (list: number[], value: number) => {
  if (!list.includes(value)) list.push(value);
};

/** Takes `sample` into `stats` (changed in place, as it is fed at the event rate). */
export function record(stats: SpikeStats, sample: Sample): void {
  const type = (stats.types[sample.pointerType] ??= newType());
  type.events++;
  addOnce(type.buttons, sample.buttons);
  const isPen = sample.pointerType === 'pen';
  if (isPen) stats.penSeen = sample.time;

  if (sample.type === 'pointerdown') {
    type.downs++;
    addOnce(type.button, sample.button);
    if (isPen) stats.pensDown[sample.pointerId] = sample.time;
    if (sample.pointerType === 'touch' && (Object.keys(stats.pensDown).length > 0 || (stats.penSeen !== null && sample.time - stats.penSeen <= PALM_WINDOW))) {
      stats.touchesNearPen++;
    }
    stats.open[sample.pointerId] = { start: sample.time, last: sample.time, moves: 0, samples: 0 };
  } else if (sample.type === 'pointerup' || sample.type === 'pointercancel') {
    if (isPen) delete stats.pensDown[sample.pointerId];
    const open = stats.open[sample.pointerId];
    if (open) {
      type.strokes.moves += open.moves;
      type.strokes.samples += open.samples;
      type.strokes.ms += open.last - open.start;
      delete stats.open[sample.pointerId];
    }
  } else if (sample.type === 'pointermove') {
    if (sample.buttons === 0) type.hover++;
    const open = stats.open[sample.pointerId];
    if (open) {
      open.moves++;
      open.samples += sample.coalesced ?? 1;
      open.last = sample.time;
    }
  }

  // A hovering pen reports pressure 0, a pressed one without pressure 0.5.
  if (sample.buttons !== 0) {
    type.pressure.min = Math.min(type.pressure.min, sample.pressure);
    type.pressure.max = Math.max(type.pressure.max, sample.pressure);
    const levels = (stats.pressures[sample.pointerType] ??= []);
    if (sample.pressure !== 0 && sample.pressure !== 0.5 && levels.length < 1024) addOnce(levels, Math.round(sample.pressure * 4096));
    type.pressureLevels = levels.length;
  }
  if (sample.tiltX !== 0 || sample.tiltY !== 0) type.tilt = true;
  if (sample.twist !== 0) type.twist = true;
  if (sample.altitude !== undefined && sample.altitude !== Math.PI / 2) type.altitude = true;
  type.size.width = Math.max(type.size.width, sample.width);
  type.size.height = Math.max(type.size.height, sample.height);
  if (sample.coalesced !== null) {
    type.coalesced.supported = true;
    type.coalesced.events++;
    type.coalesced.samples += sample.coalesced;
  }
  if (sample.predicted !== null) {
    type.predicted.supported = true;
    type.predicted.events++;
    type.predicted.samples += sample.predicted;
  }
}

/** Takes the time from an event of `pointerType` to the next frame. */
export function recordLatency(stats: SpikeStats, pointerType: string, ms: number): void {
  const type = (stats.types[pointerType] ??= newType());
  if (type.latencies.length >= LATENCIES) type.latencies.shift();
  type.latencies.push(ms);
}

/** The `q` quantile (0 to 1) of `values`, or null when there are none. */
export function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

/** What a type's numbers amount to, as the table and the report show them. */
export function summary(type: TypeStats) {
  const { strokes, coalesced, predicted, latencies } = type;
  const seconds = strokes.ms / 1000;
  const median = quantile(latencies, 0.5);
  const p95 = quantile(latencies, 0.95);
  return {
    events: type.events,
    downs: type.downs,
    hover: type.hover,
    pressure: type.pressure.max >= type.pressure.min ? `${round(type.pressure.min, 3)}–${round(type.pressure.max, 3)}` : '–',
    pressureLevels: type.pressureLevels,
    tilt: type.tilt,
    twist: type.twist,
    altitude: type.altitude,
    buttons: [...type.buttons].sort((a, b) => a - b),
    button: [...type.button].sort((a, b) => a - b),
    coalescedPerEvent: coalesced.supported && coalesced.events ? round(coalesced.samples / coalesced.events, 2) : null,
    predictedPerEvent: predicted.supported && predicted.events ? round(predicted.samples / predicted.events, 2) : null,
    /** Pointer moves per second while pressed. */
    eventRate: seconds > 0 ? round(strokes.moves / seconds, 0) : null,
    /** Samples per second while pressed, coalesced ones counted. */
    sampleRate: seconds > 0 ? round(strokes.samples / seconds, 0) : null,
    latencyMedian: median === null ? null : round(median),
    latencyP95: p95 === null ? null : round(p95),
    size: `${round(type.size.width)}×${round(type.size.height)}`,
  };
}

/** Everything measured, with the device, as JSON for `design/ink.md`. */
export function report(stats: SpikeStats, device: Record<string, unknown>) {
  return {
    format: 'quantus-pen-spike',
    version: 1,
    device,
    touchesNearPen: stats.touchesNearPen,
    types: Object.fromEntries(Object.entries(stats.types).map(([name, type]) => [name, summary(type)])),
  };
}
