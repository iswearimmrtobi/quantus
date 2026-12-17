import { useEffect, useRef, useState } from 'react';
import { newStats, record, recordLatency, report, summary, type Sample } from './spikeStats';
import { saveBytes } from '../shell';

/**
 * The pen spike (plans/hand-drawn-circuits.md B1): a page to draw on that logs what the pointer
 * events of this device and webview carry. Its numbers go into `design/ink.md` §1. A development
 * tool in English only; it is not part of the app's release build.
 */

/** The last events shown in the log. */
const LOG_LINES = 40;
const BUTTON_NAMES: Record<number, string> = { 1: 'tip/left', 2: 'barrel/right', 4: 'middle', 32: 'eraser' };

/** `buttons` as the bits it holds, named. */
const buttonsText = (buttons: number) =>
  buttons === 0
    ? '0'
    : [1, 2, 4, 8, 16, 32]
        .filter((bit) => buttons & bit)
        .map((bit) => `${bit}${BUTTON_NAMES[bit] ? ` ${BUTTON_NAMES[bit]}` : ''}`)
        .join(' + ');

/** What the page knows of the device, filled in by the first pointer event. */
function device(pointerType: string | null) {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } };
  return {
    pointerType,
    userAgent: nav.userAgent,
    platform: nav.userAgentData?.platform ?? nav.platform,
    maxTouchPoints: nav.maxTouchPoints,
    devicePixelRatio: window.devicePixelRatio,
    screen: `${screen.width}×${screen.height}`,
    tauri: '__TAURI_INTERNALS__' in window,
    pointerRawUpdate: 'onpointerrawupdate' in window,
  };
}

const sampleOf = (event: PointerEvent): Sample => {
  const altitude = (event as PointerEvent & { altitudeAngle?: number }).altitudeAngle;
  return {
    type: event.type as Sample['type'],
    pointerType: event.pointerType || '(empty)',
    pointerId: event.pointerId,
    time: event.timeStamp,
    buttons: event.buttons,
    button: event.button,
    pressure: event.pressure,
    tiltX: event.tiltX ?? 0,
    tiltY: event.tiltY ?? 0,
    twist: event.twist ?? 0,
    width: event.width ?? 1,
    height: event.height ?? 1,
    coalesced: typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents().length : null,
    predicted: typeof event.getPredictedEvents === 'function' ? event.getPredictedEvents().length : null,
    altitude,
  };
};

const logLine = (s: Sample) =>
  [
    s.type.replace('pointer', '').padEnd(6),
    `${s.pointerType}#${s.pointerId}`.padEnd(10),
    `b=${buttonsText(s.buttons)}`.padEnd(14),
    `btn=${s.button}`,
    `p=${s.pressure.toFixed(3)}`,
    `tilt=${s.tiltX},${s.tiltY}`,
    `tw=${s.twist}`,
    s.altitude !== undefined ? `alt=${s.altitude.toFixed(2)}` : '',
    `${s.width.toFixed(0)}×${s.height.toFixed(0)}`,
    `co=${s.coalesced ?? '–'}`,
    `pr=${s.predicted ?? '–'}`,
  ]
    .filter(Boolean)
    .join(' ');

const COLOURS: Record<string, string> = { pen: '#d8a9ff', touch: '#7fd1b9', mouse: '#f0c674' };

export function Spike() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stats = useRef(newStats());
  const log = useRef<string[]>([]);
  const firstType = useRef<string | null>(null);
  /** Shown at a few frames a second, so that the page does not slow the events it measures. */
  const [, setTick] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const element = canvas.current!;
    const context = element.getContext('2d')!;
    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      const { width, height } = element.getBoundingClientRect();
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.lineCap = 'round';
    };
    resize();
    window.addEventListener('resize', resize);

    /** The last point of each pressed pointer, to draw on from. */
    const last = new Map<number, { x: number; y: number }>();
    /** Events waiting for the next frame, for the latency. */
    let waiting: { pointerType: string; time: number }[] = [];
    let frame = 0;
    const onFrame = () => {
      frame = 0;
      // `timeStamp` and the frame's time are both on the `performance.now()` clock.
      for (const { pointerType, time } of waiting) recordLatency(stats.current, pointerType, Math.max(0, performance.now() - time));
      waiting = [];
    };

    const at = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    const segment = (from: { x: number; y: number }, to: { x: number; y: number }, event: PointerEvent, faded = false) => {
      context.strokeStyle = COLOURS[event.pointerType] ?? '#ccc';
      context.globalAlpha = faded ? 0.3 : 1;
      const pressure = event.pressure > 0 ? event.pressure : 0.5;
      context.lineWidth = event.pointerType === 'mouse' ? 2 : 0.5 + pressure * 5;
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      context.stroke();
      context.globalAlpha = 1;
    };

    const onEvent = (event: PointerEvent) => {
      event.preventDefault();
      const sample = sampleOf(event);
      firstType.current ??= sample.pointerType;
      record(stats.current, sample);
      log.current.unshift(logLine(sample));
      if (log.current.length > LOG_LINES) log.current.length = LOG_LINES;
      waiting.push({ pointerType: sample.pointerType, time: event.timeStamp });
      if (!frame) frame = requestAnimationFrame(onFrame);

      if (event.type === 'pointerdown') {
        element.setPointerCapture(event.pointerId);
        last.set(event.pointerId, at(event));
      } else if (event.type === 'pointerup' || event.type === 'pointercancel') {
        last.delete(event.pointerId);
      } else if (event.type === 'pointermove' && last.has(event.pointerId)) {
        const points = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
        let from = last.get(event.pointerId)!;
        for (const point of points.length ? points : [event]) {
          const to = at(point);
          segment(from, to, point);
          from = to;
        }
        last.set(event.pointerId, from);
        // The predicted points, faded: how far ahead the platform guesses.
        const predicted = typeof event.getPredictedEvents === 'function' ? event.getPredictedEvents() : [];
        let ahead = from;
        for (const point of predicted) {
          const to = at(point);
          segment(ahead, to, point, true);
          ahead = to;
        }
      }
    };
    const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const;
    for (const type of types) element.addEventListener(type, onEvent, { passive: false });
    // Long presses must not open a menu or select text.
    const prevent = (event: Event) => event.preventDefault();
    element.addEventListener('contextmenu', prevent);
    element.addEventListener('touchstart', prevent, { passive: false });

    const timer = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => {
      window.removeEventListener('resize', resize);
      for (const type of types) element.removeEventListener(type, onEvent);
      element.removeEventListener('contextmenu', prevent);
      element.removeEventListener('touchstart', prevent);
      window.clearInterval(timer);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const clear = () => {
    stats.current = newStats();
    log.current = [];
    firstType.current = null;
    const element = canvas.current!;
    element.getContext('2d')!.clearRect(0, 0, element.width, element.height);
    setTick((n) => n + 1);
  };
  const json = () => JSON.stringify(report(stats.current, device(firstType.current)), null, 2);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      download();
    }
  };
  const download = () => {
    const name = `pen-spike-${new Date().toISOString().slice(0, 10)}.json`;
    saveBytes(new TextEncoder().encode(json()), name, { name: 'Report', extensions: ['json'] }).catch((error: unknown) => window.alert(`Not saved: ${String(error)}`));
  };

  const rows = Object.entries(stats.current.types).map(([name, type]) => [name, summary(type)] as const);
  const yes = (value: boolean) => (value ? 'yes' : 'no');
  const number = (value: number | null, unit = '') => (value === null ? '–' : `${value}${unit}`);
  const columns: [string, (s: ReturnType<typeof summary>) => string][] = [
    ['events', (s) => String(s.events)],
    ['downs', (s) => String(s.downs)],
    ['hover', (s) => String(s.hover)],
    ['pressure', (s) => s.pressure],
    ['levels', (s) => String(s.pressureLevels)],
    ['tilt', (s) => yes(s.tilt)],
    ['twist', (s) => yes(s.twist)],
    ['altitude', (s) => yes(s.altitude)],
    ['buttons', (s) => s.buttons.map(buttonsText).join(', ')],
    ['button on down', (s) => s.button.join(', ')],
    ['coalesced / event', (s) => number(s.coalescedPerEvent)],
    ['predicted / event', (s) => number(s.predictedPerEvent)],
    ['moves / s', (s) => number(s.eventRate)],
    ['samples / s', (s) => number(s.sampleRate)],
    ['to frame, median', (s) => number(s.latencyMedian, ' ms')],
    ['to frame, p95', (s) => number(s.latencyP95, ' ms')],
    ['contact size', (s) => s.size],
  ];
  const info = device(firstType.current);

  return (
    <div className="spike">
      <header className="spike-bar">
        <strong>Pen spike</strong>
        <a href="#">Corpus recorder</a>
        <a href="#recognise">Recognition</a>
        <a href="./">Back to Quantus</a>
        <button onClick={clear}>Clear</button>
        <button onClick={copy}>{copied ? 'Copied' : 'Copy report'}</button>
        <button onClick={download}>Download report</button>
        <span className="spike-device">
          {info.platform} · dpr {info.devicePixelRatio} · touch points {info.maxTouchPoints} · {info.tauri ? 'Tauri webview' : 'browser'}
        </span>
      </header>
      <p className="spike-hint">
        Draw with the pen, the finger and the mouse. Hover with the pen, press the barrel button, turn the pen over to the eraser, rest the palm while writing. The
        faded lines are the predicted points.
      </p>
      <div className="spike-main">
        <canvas ref={canvas} className="spike-canvas" />
        <div className="spike-side">
          <table className="spike-table">
            <thead>
              <tr>
                <th />
                {rows.map(([name]) => (
                  <th key={name}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {columns.map(([label, cell]) => (
                <tr key={label}>
                  <th>{label}</th>
                  {rows.map(([name, s]) => (
                    <td key={name}>{cell(s)}</td>
                  ))}
                </tr>
              ))}
              <tr>
                <th>touches near the pen</th>
                <td colSpan={Math.max(1, rows.length)}>{stats.current.touchesNearPen}</td>
              </tr>
            </tbody>
          </table>
          <pre className="spike-log">{log.current.join('\n')}</pre>
        </div>
      </div>
      <p className="spike-ua">{info.userAgent}</p>
    </div>
  );
}
