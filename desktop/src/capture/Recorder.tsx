import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircuitPicture } from '../circuit/picture';
import { fromFile } from '../circuit/model';
import type { PenState } from '../ink/batch';
import { pointerTool } from '../ink/device';
import { isBounce, type Stroke } from '../ink/strokes';
import { saveBytes } from '../shell';
import { hasStyle, StyledSymbol } from './styles';
import type { LiveRead, Verdict } from './live';
import { LiveOverlay, useLiveCircuit } from './LiveCircuit';
import { answered, back, browserOf, current, fileName, fileOf, newSession, platformOf, pseudonym, restored, type Prompt, type SampleBox, type Script, type Session } from './corpus';

/**
 * The corpus recorder (plans/hand-drawn-circuits.md B6, `design/ink.md` §5): a writer picks a
 * script, and draws each of its prompts into a box; the session is autosaved and downloaded as one
 * JSON file for `test/ink/`. A development tool in English only, not part of the app's build.
 */

const ORDER = ['glyphs', 'symbols', 'labels', 'circuits', 'live'];
const SCRIPTS: Script[] = Object.entries(import.meta.glob<Omit<Script, 'name'> & { name?: string }>('../../../test/ink/scripts/*.json', { eager: true, import: 'default' }))
  .map(([path, script]) => ({ ...script, name: script.name ?? path.replace(/^.*\/|\.json$/g, '') }) as Script)
  .sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name));
const CIRCUITS: Record<string, unknown> = Object.fromEntries(
  Object.entries(import.meta.glob('../../../test/circuits/*.json', { eager: true, import: 'default' })).map(([path, file]) => [path.replace(/^.*\/|\.json$/g, ''), file]),
);

const SESSION_KEY = 'quantus-ink-capture.session';
const PENDING_KEY = 'quantus-ink-capture.pending';
/** The reads of a live drawing in progress, with the pending strokes. */
const LIVE_KEY = 'quantus-ink-capture.live';
const WRITER_KEY = 'quantus-ink-capture.writer';

const KIND_NAMES: Record<string, string> = {
  resistor: 'Resistor',
  capacitor: 'Capacitor',
  inductor: 'Inductor',
  impedance: 'Impedance',
  potentiometer: 'Potentiometer',
  voltageSource: 'Voltage source',
  acVoltageSource: 'AC voltage source',
  currentSource: 'Current source',
  acCurrentSource: 'AC current source',
  powerLoad: 'Power load',
  ground: 'Ground',
  terminal: 'Terminal',
};
const STYLE_NAMES: Record<string, string> = {
  box: 'a box (IEC)',
  zigzag: 'a zigzag (ANSI)',
  plates: 'two plates',
  'filled-box': 'a filled box (IEC)',
  coil: 'loops or arcs (ANSI)',
  'box-z': 'a box with a Z inside',
  'box-arrow': 'a box with an arrow to it',
  'zigzag-arrow': 'a zigzag with an arrow',
  'circle-line': 'a circle with a line through it',
  'circle-plus-minus': 'a circle with + and −',
  battery: 'a battery: a long and a short plate',
  'circle-tilde': 'a circle with a ~ inside',
  'circle-arrow': 'a circle with an arrow',
  'circle-line-across': 'a circle with a line across the leads',
  'circle-tilde-arrow': 'a circle with a ~ and an arrow',
  'box-p': 'a box with a P inside',
  bars: 'a lead and bars',
  circle: 'a small open circle',
};
const SHAPE_NAMES: Record<string, string> = {
  dot: 'A dot, as on a wire crossing',
  scribble: 'A scribble, as when crossing something out',
};
const GLYPH_NAMES: Record<string, string> = {
  ',': 'comma',
  '.': 'point',
  _: 'underscore',
  '−': 'minus',
  '+': 'plus',
  '=': 'equals',
  '°': 'degree',
  '∠': 'angle',
  φ: 'phi',
  Ω: 'ohm',
  µ: 'micro',
  '?': 'question mark',
  '%': 'percent',
  '0': 'zero',
  O: 'letter O',
  l: 'small L',
  I: 'capital i',
  i: 'small i',
};

/** What the page knows of the device; the pointer type comes with the first stroke. */
function deviceNow(pointerType: string | null = null) {
  const tauri = '__TAURI_INTERNALS__' in window;
  return { pointerType, platform: platformOf(navigator.userAgent, navigator.maxTouchPoints), browser: browserOf(navigator.userAgent, tauri) };
}

const newId = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`).slice(0, 13);

function load<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return text === null ? fallback : (JSON.parse(text) as T);
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or off: the download still works.
  }
}

/** A save dialog in the app's webview, which ignores a download link; a download in a browser. */
function download(session: Session) {
  const bytes = new TextEncoder().encode(JSON.stringify(fileOf(session)));
  saveBytes(bytes, fileName(session), { name: 'Ink corpus', extensions: ['json'] }).catch((error: unknown) => window.alert(`Not saved: ${String(error)}`));
}

/** A label with its subscripts set low: `R_3 = 4,7kΩ` → R₃ = 4,7kΩ. */
function labelText(text: string): ReactNode {
  return text.split(/(_[^\s=]+)/).map((part, i) => (part.startsWith('_') ? <sub key={i}>{part.slice(1)}</sub> : <Fragment key={i}>{part}</Fragment>));
}


function PromptView({ prompt }: { prompt: Prompt }) {
  switch (prompt.type) {
    case 'glyph':
      return (
        <div className="rec-prompt">
          <span className="rec-glyph">{prompt.text}</span>
          {GLYPH_NAMES[prompt.text ?? ''] && <span className="rec-note">{GLYPH_NAMES[prompt.text ?? '']}</span>}
        </div>
      );
    case 'label':
      return (
        <div className="rec-prompt">
          <span className="rec-label">{labelText(prompt.text ?? '')}</span>
        </div>
      );
    case 'shape':
      return (
        <div className="rec-prompt">
          <span className="rec-text">{SHAPE_NAMES[prompt.text ?? ''] ?? prompt.text}</span>
        </div>
      );
    case 'symbol':
      return (
        <div className="rec-prompt">
          {hasStyle(prompt.kind, prompt.style) ? (
            <StyledSymbol className="rec-picture rec-symbol" kind={prompt.kind!} style={prompt.style!} rotation={prompt.rotation ?? 0} title={KIND_NAMES[prompt.kind ?? ''] ?? ''} />
          ) : (
            <span className="rec-text">Missing picture of {prompt.kind} {prompt.style}</span>
          )}
          <span className="rec-text">
            {KIND_NAMES[prompt.kind ?? ''] ?? prompt.kind}, drawn as {STYLE_NAMES[prompt.style ?? ''] ?? prompt.style}
            {prompt.rotation ? `, turned by ${prompt.rotation}°` : ', lying'}
          </span>
        </div>
      );
    case 'circuit': {
      const file = CIRCUITS[prompt.text ?? ''];
      return (
        <div className="rec-prompt">
          {file ? <CircuitPicture className="rec-picture rec-circuit" elements={fromFile(file)} theme="export" alt={prompt.text ?? ''} /> : <span className="rec-text">Missing circuit {prompt.text}</span>}
        </div>
      );
    }
  }
}

/** Whether a pen has drawn on this page: from then on, touches are the palm. */
let penSeen = false;

/** The box a prompt is drawn into: a line to write on, or a grid to draw on. */
function DrawingBox({ kind, strokes, onStroke, onPen, children }: { kind: 'glyph' | 'line' | 'grid'; strokes: Stroke[]; onStroke(stroke: Stroke, pointerType: string): void; onPen?(state: PenState): void; children?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<{ id: number; tool: string; stroke: Stroke } | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const onStrokeRef = useRef(onStroke);
  onStrokeRef.current = onStroke;
  /** Where the pen is, for a live drawing's batch: down, hovering over the box, or away. */
  const onPenRef = useRef(onPen);
  onPenRef.current = onPen;

  const draw = useCallback(() => {
    const element = canvas.current;
    if (!element) return;
    const context = element.getContext('2d')!;
    const ratio = window.devicePixelRatio || 1;
    const { width, height } = element.getBoundingClientRect();
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.lineWidth = 1;
    context.strokeStyle = '#3a3850';
    if (kind === 'grid') {
      context.beginPath();
      for (let x = 20; x < width; x += 20) context.rect(x, 0, 0, height);
      for (let y = 20; y < height; y += 20) context.rect(0, y, width, 0);
      context.stroke();
    } else {
      context.strokeStyle = '#6a6488';
      context.beginPath();
      context.moveTo(0, baselineOf(height));
      context.lineTo(width, baselineOf(height));
      context.stroke();
    }
    context.strokeStyle = '#e8e6f0';
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const stroke of [...strokesRef.current, ...(live.current ? [live.current.stroke] : [])]) {
      for (let i = 0; i < stroke.length; i++) {
        const from = stroke[Math.max(0, i - 1)];
        const to = stroke[i];
        context.lineWidth = 1 + 3 * to.p;
        context.beginPath();
        context.moveTo(from.x, from.y);
        context.lineTo(to.x + (i === 0 ? 0.01 : 0), to.y);
        context.stroke();
      }
    }
  }, [kind]);

  useEffect(draw, [draw, strokes]);

  useEffect(() => {
    const element = canvas.current!;
    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      const { width, height } = element.getBoundingClientRect();
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      draw();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);

    const point = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      // GTK's stand-in mouse for the pen on Linux has no pressure.
      const pressure = event.pointerType === 'pen' ? event.pressure : 0.5;
      return { x: event.clientX - box.left, y: event.clientY - box.top, t: event.timeStamp, p: pressure };
    };
    const onDown = (event: PointerEvent) => {
      event.preventDefault();
      // `pointerTool`: WebKitGTK passes the pen on as a mouse; the Linux shell names it (§1.3).
      const tool = pointerTool(event);
      if (tool === 'pen') penSeen = true;
      if (tool === 'pen' || tool === 'eraser') onPenRef.current?.('down');
      // The palm: once a pen has drawn here, touches do not. The eraser end draws nothing.
      if ((tool === 'touch' && penSeen) || tool === 'eraser') return;
      if (live.current || event.button > 0) return;
      element.setPointerCapture(event.pointerId);
      live.current = { id: event.pointerId, tool, stroke: [point(event)] };
      draw();
    };
    const onMove = (event: PointerEvent) => {
      if (!live.current && event.buttons === 0 && pointerTool(event) === 'pen') onPenRef.current?.('hovering');
      if (live.current?.id !== event.pointerId) return;
      event.preventDefault();
      const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
      for (const each of events.length ? events : [event]) live.current.stroke.push(point(each));
      draw();
    };
    const onUp = (event: PointerEvent) => {
      if (pointerTool(event) === 'pen' || pointerTool(event) === 'eraser') onPenRef.current?.('away');
      if (live.current?.id !== event.pointerId) return;
      const { stroke, tool } = live.current;
      live.current = null;
      if (event.type === 'pointerup') onStrokeRef.current(stroke, tool);
      else draw();
    };
    const onLeave = (event: PointerEvent) => {
      if (pointerTool(event) === 'pen') onPenRef.current?.('away');
    };
    // On Linux the page sees no event when the pen leaves its range; the shell says so instead.
    const onTool = () => {
      if (window.__quantusPointerTool === 'mouse') onPenRef.current?.('away');
    };
    const prevent = (event: Event) => event.preventDefault();
    element.addEventListener('pointerdown', onDown, { passive: false });
    element.addEventListener('pointermove', onMove, { passive: false });
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onUp);
    element.addEventListener('pointerleave', onLeave);
    window.addEventListener('quantus-pointer-tool', onTool);
    element.addEventListener('contextmenu', prevent);
    element.addEventListener('touchstart', prevent, { passive: false });
    return () => {
      observer.disconnect();
      element.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('quantus-pointer-tool', onTool);
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
      element.removeEventListener('contextmenu', prevent);
      element.removeEventListener('touchstart', prevent);
    };
  }, [draw]);

  const box = <canvas ref={canvas} className={`rec-box rec-box-${kind}`} />;
  // What is drawn over the strokes (a live drawing's circuit) shares the canvas' coordinates.
  return children ? (
    <div className="rec-live">
      {box}
      {children}
    </div>
  ) : (
    box
  );
}

/** The baseline of a line box, from its top. */
const baselineOf = (height: number) => Math.round(height * 0.7);

const boxKind = (prompt: Prompt): 'glyph' | 'line' | 'grid' => (prompt.type === 'glyph' ? 'glyph' : prompt.type === 'label' ? 'line' : 'grid');

function Setup({ onStart, saved, onResume, onDiscard }: { onStart(script: Script, writer: string): void; saved: Session | null; onResume(): void; onDiscard(): void }) {
  const [writer, setWriter] = useState(() => load(WRITER_KEY, ''));
  const [consent, setConsent] = useState(false);
  const [script, setScript] = useState(SCRIPTS[0]?.name ?? '');
  const chosen = SCRIPTS.find((s) => s.name === script);
  const ready = pseudonym(writer) !== '' && consent && chosen;
  const savedScript = saved && SCRIPTS.find((s) => s.name === saved.script);

  return (
    <div className="rec-setup">
      <header className="rec-bar">
        <strong>Ink corpus recorder</strong>
        <a href="#spike">Pen spike</a>
        <a href="#recognise">Recognition</a>
        <a href="./">Back to Quantus</a>
      </header>
      {saved && (
        <section className="rec-card">
          <p>
            An unfinished session: <strong>{saved.writer}</strong>, {savedScript?.title ?? saved.script}, {saved.samples.length} of {saved.prompts.length} done.
          </p>
          <div className="rec-buttons">
            <button className="rec-primary" onClick={onResume}>
              Resume
            </button>
            <button onClick={() => download(saved)}>Download it</button>
            <button onClick={onDiscard}>Discard it</button>
          </div>
        </section>
      )}
      <section className="rec-card">
        <label className="rec-field">
          Pseudonym
          <input value={writer} onChange={(event) => setWriter(event.target.value)} placeholder="e.g. writer-a" autoComplete="off" spellCheck={false} />
        </label>
        <p className="rec-note">Not your real name: it is published. Letters, digits and dashes; saved as “{pseudonym(writer) || '…'}”.</p>
        <fieldset className="rec-scripts">
          <legend>Script</legend>
          {SCRIPTS.map((s) => (
            <label key={s.name}>
              <input type="radio" name="script" checked={script === s.name} onChange={() => setScript(s.name)} />
              <strong>{s.title}</strong> · {s.prompts.length * s.repeat} prompts · {s.description}
            </label>
          ))}
        </fieldset>
        <label className="rec-consent">
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          <span>
            I agree that what I record here (my strokes with their timing and pressure, the pseudonym, the date, and the kind of device and browser) goes into the Quantus ink
            corpus, which is published with the Quantus source code under the MIT licence, so that anyone may use it.
          </span>
        </label>
        <div className="rec-buttons">
          <button className="rec-primary" disabled={!ready} onClick={() => chosen && onStart(chosen, writer)}>
            Start
          </button>
        </div>
      </section>
    </div>
  );
}

function Recording({ session, setSession, onLeave }: { session: Session; setSession(session: Session): void; onLeave(): void }) {
  const [strokes, setStrokes] = useState<Stroke[]>(() => load(PENDING_KEY, [] as Stroke[]));
  const boxRef = useRef<HTMLDivElement>(null);
  const prompt = current(session);
  const script = SCRIPTS.find((s) => s.name === session.script);
  // A live script's circuit is read as it is drawn (B8), against its file.
  const target = useMemo(() => (script?.live && prompt?.type === 'circuit' && CIRCUITS[prompt.text ?? ''] ? fromFile(CIRCUITS[prompt.text ?? '']) : null), [script, prompt]);
  const live = useLiveCircuit(
    target,
    strokes,
    setStrokes,
    session.samples.length,
    () => load(LIVE_KEY, [] as LiveRead[]),
    (reads) => save(LIVE_KEY, reads),
  );

  useEffect(() => save(PENDING_KEY, strokes), [strokes]);

  const boxOf = (): SampleBox => {
    const canvas = boxRef.current?.querySelector('canvas');
    const { width, height } = canvas?.getBoundingClientRect() ?? { width: 0, height: 0 };
    const box: SampleBox = { width: Math.round(width), height: Math.round(height) };
    return prompt && boxKind(prompt) !== 'grid' ? { ...box, baseline: baselineOf(box.height) } : box;
  };
  const next = (skip = false) => {
    if (!prompt || (!skip && !strokes.length)) return;
    // A live drawing is answered by its verdict, not by Next.
    if (target && !skip) return;
    setSession(answered(session, skip ? [] : strokes, boxOf()));
    if (target) live.clear();
    setStrokes([]);
  };
  /** A live drawing answered: its pending strokes read, the verdict kept with the reads. */
  const judge = (verdict: Verdict) => {
    if (!prompt || !strokes.length) return;
    const sample = live.finish(verdict);
    setSession(answered(session, strokes, boxOf(), sample));
    live.clear();
  };
  const redo = () => (target ? live.clear() : setStrokes([]));
  const undo = () => (target ? live.undo() : setStrokes((list) => list.slice(0, -1)));
  const takeBack = () => {
    if (!session.samples.length) return;
    setSession(back(session));
    if (target) live.clear();
    setStrokes([]);
  };
  const onStroke = (stroke: Stroke, pointerType: string) => {
    if (target) live.onStroke(stroke);
    // A pen bounce (the pen touching down again as it lifts) belongs to the stroke before it.
    else
      setStrokes((list) => {
        const last = list[list.length - 1];
        return last && isBounce(last, stroke) ? [...list.slice(0, -1), [...last, ...stroke]] : [...list, stroke];
      });
    if (!session.device.pointerType) setSession({ ...session, device: { ...session.device, pointerType } });
  };

  // Enter: Next, or in a live drawing, read now. Ctrl+Z: the last stroke (in a live drawing, one not read yet).
  const keys = useRef({ next, undo, readNow: live.readNow, live: !!target });
  keys.current = { next, undo, readNow: live.readNow, live: !!target };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        if (keys.current.live) keys.current.readNow();
        else keys.current.next();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        keys.current.undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const count = session.samples.length;
  const total = session.prompts.length;
  const skipped = session.samples.filter((s) => s.skipped).length;

  return (
    <div className="rec">
      <header className="rec-bar">
        <strong>{script?.title ?? session.script}</strong>
        <span className="rec-note">{session.writer}</span>
        <progress max={total} value={count} />
        <span>
          {Math.min(count + 1, total)} / {total}
          {skipped ? ` · ${skipped} skipped` : ''}
        </span>
        <span className="rec-grow" />
        <button onClick={() => download(session)}>Download so far</button>
        <button onClick={onLeave}>Pause</button>
      </header>
      {prompt ? (
        <>
          <PromptView prompt={prompt} />
          <div className="rec-stage" ref={boxRef}>
            {target ? (
              <DrawingBox key={count} kind="grid" strokes={strokes} onStroke={onStroke} onPen={live.onPen}>
                <LiveOverlay elements={live.state.elements} />
              </DrawingBox>
            ) : (
              <DrawingBox key={count} kind={boxKind(prompt)} strokes={strokes} onStroke={onStroke} />
            )}
          </div>
          {target && (
            <p className="rec-note rec-live-note">
              Draw as in the editor: it is read after a pause. Then say whether the circuit read is the one shown.
              {live.pending ? ` ${live.pending} stroke${live.pending === 1 ? '' : 's'} waiting (Enter reads now).` : ''}
              {live.flash ? ` Message: ${live.flash}.` : ''}
            </p>
          )}
          <div className="rec-buttons rec-actions">
            <button onClick={takeBack} disabled={!count}>
              Back
            </button>
            <button onClick={redo} disabled={!strokes.length}>
              Redo
            </button>
            <button onClick={undo} disabled={target ? !live.pending : !strokes.length}>
              Undo stroke
            </button>
            <button onClick={() => next(true)}>Skip</button>
            {target ? (
              <>
                <button className="rec-primary rec-next" onClick={() => judge('right')} disabled={!strokes.length}>
                  Read right
                </button>
                <button className="rec-next" onClick={() => judge('wrong')} disabled={!strokes.length}>
                  Read wrong
                </button>
                <button onClick={() => judge('drawn-badly')} disabled={!strokes.length}>
                  I drew it badly
                </button>
              </>
            ) : (
              <button className="rec-primary rec-next" onClick={() => next()} disabled={!strokes.length}>
                Next
              </button>
            )}
          </div>
        </>
      ) : (
        <section className="rec-card rec-done">
          <p>
            Done: {count - skipped} samples{skipped ? `, ${skipped} skipped` : ''}. Download the file and add it to <code>test/ink/sessions/</code> (see{' '}
            <code>test/ink/README.md</code>).
          </p>
          <div className="rec-buttons">
            <button className="rec-primary" onClick={() => download(session)}>
              Download {fileName(session)}
            </button>
            <button onClick={takeBack}>Back</button>
          </div>
        </section>
      )}
    </div>
  );
}

export function Recorder() {
  const [session, setSessionState] = useState<Session | null>(null);
  const saved = session ? null : restored(localStorage.getItem(SESSION_KEY));
  const [, setTick] = useState(0);

  const setSession = (next: Session | null) => {
    setSessionState(next);
    if (next) save(SESSION_KEY, next);
  };

  if (session) return <Recording session={session} setSession={setSession} onLeave={() => setSessionState(null)} />;
  return (
    <Setup
      saved={saved}
      onResume={() => saved && setSessionState(saved)}
      onDiscard={() => {
        if (!window.confirm('Discard the unfinished session? Download it first to keep it.')) return;
        save(SESSION_KEY, null);
        save(PENDING_KEY, null);
        save(LIVE_KEY, null);
        setTick((n) => n + 1);
      }}
      onStart={(script, writer) => {
        if (saved && !window.confirm('Start a new session? The unfinished one is discarded; download it first to keep it.')) return;
        save(WRITER_KEY, writer);
        save(PENDING_KEY, null);
        save(LIVE_KEY, null);
        setSession(newSession(script, writer, deviceNow(), newId(), new Date()));
      }}
    />
  );
}
