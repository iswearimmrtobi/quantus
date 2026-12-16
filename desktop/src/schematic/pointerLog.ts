import { saveBytes } from '../shell';

/**
 * A recorder of what the canvas is told by pointers and touches, to find out what goes wrong on a
 * device we do not have: Ctrl+Shift+F12 starts it, and again saves what it recorded as JSON. Off,
 * it costs a test of one flag per event.
 */

/** One event as the canvas saw it, and the editor's state when it came. */
export interface PointerLogEntry {
  /** The event's time stamp, ms. */
  t: number;
  type: string;
  /** Pointer events: the pointer's id, kind, whether it is the primary one, its buttons. */
  id?: number;
  kind?: string;
  primary?: boolean;
  buttons?: number;
  /** Client px. */
  x?: number;
  y?: number;
  /** Wheel events: how far, and in what unit (`deltaMode`). */
  wheel?: { dx: number; dy: number; mode: number; ctrl: boolean };
  /** Touch events: each changed touch, by its identifier, in client px. */
  touches?: { id: number; x: number; y: number }[];
  /** The editor: its drag, the pointers it holds, the one the drag follows, and the view. */
  state: Record<string, unknown>;
}

/** The most entries kept; older ones go. */
const LIMIT = 50_000;

let recording = false;
let entries: PointerLogEntry[] = [];

/** The events recorded, on the canvas, in the capture phase. */
export const LOGGED_EVENTS = [
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'lostpointercapture',
  'pointerleave',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
  'wheel',
] as const;

/** Notes `event`, with the editor's `state`, while recording. */
export function logEvent(event: Event, state: () => Record<string, unknown>): void {
  if (!recording) return;
  const entry: PointerLogEntry = { t: event.timeStamp, type: event.type, state: state() };
  if (typeof PointerEvent !== 'undefined' && event instanceof PointerEvent) {
    Object.assign(entry, { id: event.pointerId, kind: event.pointerType, primary: event.isPrimary, buttons: event.buttons, x: event.clientX, y: event.clientY });
  } else if (event instanceof WheelEvent) {
    entry.wheel = { dx: event.deltaX, dy: event.deltaY, mode: event.deltaMode, ctrl: event.ctrlKey };
  } else if (typeof TouchEvent !== 'undefined' && event instanceof TouchEvent) {
    entry.touches = [...event.changedTouches].map((t) => ({ id: t.identifier, x: t.clientX, y: t.clientY }));
  }
  entries.push(entry);
  if (entries.length > LIMIT) entries = entries.slice(-LIMIT);
}

/** Whether a key event is the recorder's chord. */
export const isPointerLogKey = (event: KeyboardEvent) => event.ctrlKey && event.shiftKey && !event.altKey && event.key === 'F12';

/**
 * Starts recording, or stops it and offers what was recorded as a file. Returns what it did:
 * `started`, `saved`, or `empty` when nothing was recorded or the dialog was cancelled.
 */
export async function togglePointerLog(): Promise<'started' | 'saved' | 'empty'> {
  if (!recording) {
    recording = true;
    entries = [];
    return 'started';
  }
  recording = false;
  const recorded = entries;
  entries = [];
  if (!recorded.length) return 'empty';
  const meta = { userAgent: navigator.userAgent, devicePixelRatio: window.devicePixelRatio, recorded: new Date().toISOString() };
  const bytes = new TextEncoder().encode(JSON.stringify({ meta, entries: recorded }));
  const saved = await saveBytes(bytes, 'quantus-pointer-log.json', { name: 'JSON', extensions: ['json'] });
  return saved ? 'saved' : 'empty';
}
