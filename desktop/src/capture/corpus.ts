/**
 * The ink corpus (plans/hand-drawn-circuits.md B6, `design/ink.md` §5): the scripts a writer works
 * through, a recording session, and the file it is saved as. Pure, so that it can be tested without
 * a browser; `Recorder.tsx` is the page around it.
 */

import { random } from '../ink/synthetic';
import { debounced, type Stroke } from '../ink/strokes';
import type { LiveSample } from './live';

export const FORMAT = 'quantus-ink';
export const VERSION = 1;

/** What a writer is asked to draw. */
export interface Prompt {
  /** A character, a part symbol, a dot or scribble, a label, or a whole circuit from a picture. */
  type: 'glyph' | 'symbol' | 'shape' | 'label' | 'circuit';
  /** The glyph, the label (`_` starts a subscript), the shape's name, or the circuit file's name in `test/circuits/`. */
  text?: string;
  /** A symbol's part kind (an `EditorKind`). */
  kind?: string;
  /** How the symbol is drawn by hand: `box`, `zigzag`, `coil`, `battery`, … */
  style?: string;
  /** A symbol's rotation in degrees: 0, 45 or 90. */
  rotation?: number;
}

/** A file of `test/ink/scripts/`. */
export interface Script {
  /** The file's name without `.json`. */
  name: string;
  title: string;
  /** What the writer is told before starting. */
  description: string;
  /** A box with a baseline, for writing, or with a grid, for drawing. */
  box: 'line' | 'grid';
  /** How often each prompt is asked. */
  repeat: number;
  /** Whether the prompts are asked in a random order (seeded by the session). */
  shuffle: boolean;
  /** Circuits read as they are drawn and judged by the writer (B8, `live.ts`). */
  live?: boolean;
  prompts: Prompt[];
}

/** One point: x and y in box px, t in ms from the sample's first point, the pressure; rounded. */
export type FilePoint = [number, number, number, number];

/** The box a sample was drawn in, CSS px; `baseline` is the line's height from the top. */
export interface SampleBox {
  width: number;
  height: number;
  baseline?: number;
}

export interface Sample {
  prompt: Prompt;
  box: SampleBox;
  strokes: FilePoint[][];
  /** The writer skipped the prompt: no strokes. */
  skipped?: boolean;
  /** A live sample: its reads, the writer's verdict, the circuit read and its score then. */
  live?: LiveSample;
}

export interface Device {
  /** The pointer type of the first stroke: `pen`, `touch` or `mouse`. */
  pointerType: string | null;
  platform: string;
  browser: string;
}

/** A recording in progress, as the page keeps and autosaves it. */
export interface Session {
  writer: string;
  /** A random id, also the seed of the order. */
  session: string;
  /** yyyy-mm-dd, when it began. */
  date: string;
  script: string;
  device: Device;
  /** The script's prompts, expanded and ordered. */
  prompts: Prompt[];
  /** The answers so far, one per prompt up to the current one. */
  samples: Sample[];
}

/** The saved file. */
export interface CorpusFile {
  format: typeof FORMAT;
  version: typeof VERSION;
  writer: string;
  session: string;
  date: string;
  script: string;
  device: Device;
  samples: Sample[];
}

/** Each prompt `repeat` times, shuffled with `seed` when the script says so. */
export function expand(script: Pick<Script, 'prompts' | 'repeat' | 'shuffle'>, seed: number): Prompt[] {
  const list = script.prompts.flatMap((prompt) => Array.from({ length: Math.max(1, script.repeat) }, () => prompt));
  if (!script.shuffle) return list;
  const next = random(seed);
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** A number from a session id, for the order. */
export function seedOf(id: string): number {
  let hash = 0x811c9dc5;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return hash | 0;
}

/** A pseudonym as it goes into the file and its name: lower case letters, digits and `-`. */
export const pseudonym = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);

/** The operating system from the user agent; iPadOS reports itself as a Mac with touch points. */
export function platformOf(userAgent: string, maxTouchPoints = 0): string {
  if (/android/i.test(userAgent)) return 'android';
  if (/iphone|ipad|ipod/i.test(userAgent)) return 'ios';
  if (/mac os x|macintosh/i.test(userAgent)) return maxTouchPoints > 1 ? 'ipados' : 'macos';
  if (/windows/i.test(userAgent)) return 'windows';
  if (/cros/i.test(userAgent)) return 'chromeos';
  if (/linux/i.test(userAgent)) return 'linux';
  return 'other';
}

/** The browser or webview from the user agent; `tauri` when the page runs inside the app. */
export function browserOf(userAgent: string, tauri = false): string {
  if (tauri) return 'tauri';
  if (/edg\//i.test(userAgent)) return 'edge';
  if (/firefox|fxios/i.test(userAgent)) return 'firefox';
  if (/chrome|crios|chromium/i.test(userAgent)) return 'chrome';
  if (/safari/i.test(userAgent)) return 'safari';
  return 'other';
}

/** A new session of `script`, its prompts in the order the id seeds. */
export function newSession(script: Script, writer: string, device: Device, id: string, date: Date): Session {
  return {
    writer: pseudonym(writer),
    session: id,
    date: dateOf(date),
    script: script.name,
    device,
    prompts: expand(script, seedOf(id)),
    samples: [],
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** yyyy-mm-dd in local time. */
export const dateOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** The current prompt, or null when every prompt is answered. */
export const current = (session: Session): Prompt | null => session.prompts[session.samples.length] ?? null;

export const done = (session: Session) => session.samples.length >= session.prompts.length;

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/** Strokes as the file keeps them: box px to 0.1, ms from the first point to 0.1, pressure to 0.001. */
export function filePoints(strokes: Stroke[]): FilePoint[][] {
  const start = strokes[0]?.[0]?.t ?? 0;
  return strokes.map((stroke) => stroke.map((point) => [round(point.x, 1), round(point.y, 1), round(point.t - start, 1), round(point.p, 3)]));
}

/** The session with the current prompt answered by `strokes` (none: skipped), live with `live`. */
export function answered(session: Session, strokes: Stroke[], box: SampleBox, live?: LiveSample): Session {
  const prompt = current(session);
  if (!prompt) return session;
  const sample: Sample = strokes.length ? { prompt, box, strokes: filePoints(strokes), ...(live && { live }) } : { prompt, box, strokes: [], skipped: true };
  return { ...session, samples: [...session.samples, sample] };
}

/** The session with the last answer taken back, to draw it again. */
export const back = (session: Session): Session => ({ ...session, samples: session.samples.slice(0, -1) });

/** The file of a session: its answers so far. */
export function fileOf(session: Session): CorpusFile {
  const { writer, date, script, device, samples } = session;
  return { format: FORMAT, version: VERSION, writer, session: session.session, date, script, device, samples };
}

/** `<writer>-<yyyy-mm-dd>-<platform>-<script>.json`. */
export const fileName = (session: Session) => `${session.writer || 'anonymous'}-${session.date}-${session.device.platform}-${session.script}.json`;

/** A session read back from the autosave, or null when it is not one. */
export function restored(text: string | null): Session | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Session;
    const valid =
      typeof value.writer === 'string' &&
      typeof value.session === 'string' &&
      typeof value.script === 'string' &&
      Array.isArray(value.prompts) &&
      Array.isArray(value.samples) &&
      value.device !== null &&
      typeof value.device === 'object';
    return valid ? value : null;
  } catch {
    return null;
  }
}

/**
 * A sample's strokes as `Stroke`s again, for the recogniser's tests (y down, box px), with pen
 * bounces joined onto the stroke before them: the first Linux sessions were recorded with them.
 */
export const strokesOf = (sample: Sample): Stroke[] => debounced(sample.strokes.map((stroke) => stroke.map(([x, y, t, p]) => ({ x, y, t, p }))));

/** A corpus file's samples, checked: null when it is not a corpus file of this version. */
export function readCorpus(value: unknown): CorpusFile | null {
  const file = value as CorpusFile;
  if (!file || file.format !== FORMAT || file.version !== VERSION || !Array.isArray(file.samples)) return null;
  return file;
}
