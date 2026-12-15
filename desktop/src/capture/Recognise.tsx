import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { circuitInk } from '../circuit/ink';
import { circuitKit } from '../circuit/kit';
import type { EditorElement, EditorKind } from '../circuit/model';
import { CircuitPicture } from '../circuit/picture';
import { clusters, continues, InkBatch } from '../ink/batch';
import { pointerTool } from '../ink/device';
import { boxOf, isBounce, type Box, type Stroke, type XY } from '../ink/strokes';
import { pointsOf, readSymbols, type Piece, type SymbolReading } from '../ink/symbols';
import { GRID, wirePoints } from '../schematic/geometry';
import { polylinePoints } from '../schematic/parts';

/**
 * The recognition page: draw freely on the editor's grid at zoom 1, and see what the circuit
 * editors' ink makes of it, layer by layer: the clusters of each batch, their pieces, every reading
 * with its score, the readings chosen, and the circuit placed. The parts and wires read are drawn
 * on the canvas in place of the ink, as the editor draws them, so what comes next (a wire, a mark
 * into a part) is drawn against them; batches are read as the editor reads them (again with the
 * last one where it placed no part). A development tool in English only, not part of the app's build.
 */

const MODES: Record<string, EditorKind[]> = {
  Electronics: ['voltageSource', 'currentSource', 'acVoltageSource', 'acCurrentSource', 'resistor', 'capacitor', 'inductor', 'impedance', 'potentiometer', 'powerLoad', 'wire', 'ground'],
  Kirchhoff: ['voltageSource', 'currentSource', 'resistor', 'wire', 'terminal'],
};

/** One cluster of a batch as the symbol layer read it. */
interface ClusterReport {
  box: Box;
  strokes: number;
  pieces: Piece[];
  all: SymbolReading[];
  chosen: SymbolReading[];
}

/** One batch read: its clusters, the editor's message, whether it was read again with the one before, and what it changed. */
interface BatchReport {
  n: number;
  clusters: ClusterReport[];
  flash?: string;
  again: boolean;
  added: string[];
  removed: string[];
}

/** The parts and wires of `elements` as `id kind`, ink notes left out. */
const named = (elements: readonly EditorElement[]) => elements.filter((e) => e.kind !== 'ink').map((e) => `${e.id} ${e.kind}`);

const PIECE_COLOURS: Record<Piece['type'], string> = {
  segment: '#7fd1b9',
  ellipse: '#f0c674',
  zigzag: '#ff8f8f',
  coil: '#ffb86c',
  dot: '#8be9fd',
  arrow: '#d8a9ff',
  mark: '#b0b0b0',
};

const round = (v: number) => Math.round(v * 10) / 10;
const sameReading = (a: SymbolReading, b: SymbolReading) => a.kind === b.kind && a.style === b.style && a.rotation === b.rotation && a.pieces.join() === b.pieces.join();
const isChosen = (cluster: ClusterReport, reading: SymbolReading) => cluster.chosen.some((c) => sameReading(c, reading));

let penSeen = false;

export function Recognise() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState('Electronics');
  const kit = useMemo(() => circuitKit(MODES[mode]), [mode]);
  const ink = useMemo(() => circuitInk(kit), [kit]);

  const [elements, setElements] = useState<EditorElement[]>([]);
  const [pending, setPending] = useState<readonly Stroke[]>([]);
  /** Strokes read: as a part or wire (ghosts), or kept as a note. */
  const [ghosts, setGhosts] = useState<Stroke[]>([]);
  const [noted, setNoted] = useState<Stroke[]>([]);
  const [reports, setReports] = useState<BatchReport[]>([]);
  const [hover, setHover] = useState<SymbolReading | null>(null);
  const [auto, setAuto] = useState(true);
  const [show, setShow] = useState({ parts: true, strokes: false, pieces: true, clusters: true, readings: true });
  /** The drawing before each batch read, to take a batch back. */
  const [history, setHistory] = useState<EditorElement[][]>([]);
  /** The last batch read, the drawing before and after it, and whether it placed a part (as `SchematicEditor` keeps it). */
  const lastRead = useRef<{ strokes: Stroke[]; before: EditorElement[]; after: EditorElement[]; settled?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const live = useRef<{ id: number; stroke: Stroke } | null>(null);
  const state = useRef({ elements, ink, auto });
  state.current = { elements, ink, auto };

  const onFlush = useCallback((fresh: Stroke[]) => {
    const { elements: current, ink: adapter } = state.current;
    const last = lastRead.current;
    const again = !!last && !last.settled && last.after === current && continues(last.strokes, fresh, 1);
    const batch = again ? [...last.strokes, ...fresh] : fresh;
    const before = again ? last.before : current;
    const reading = adapter.read(batch, before, { zoom: 1 });
    lastRead.current = { strokes: batch, before, after: reading.elements, settled: reading.settled };
    const parts = clusters(batch.filter((s) => s.length), 1).map((cluster): ClusterReport => {
      const { pieces, all, chosen } = readSymbols(cluster, 1);
      return { box: boxOf(cluster.flat()), strokes: cluster.length, pieces, all, chosen };
    });
    const [was, now] = [named(current), named(reading.elements)];
    setElements(reading.elements);
    // Read again: the batch's strokes and the last one's are sorted anew.
    const read = reading.ghosts.flatMap((g) => g.strokes);
    setGhosts((list) => [...list.filter((s) => !batch.includes(s)), ...read]);
    setNoted((list) => [...list.filter((s) => !batch.includes(s)), ...batch.filter((s) => !read.includes(s))]);
    if (!again) setHistory((list) => [...list, current]);
    setReports((list) => [
      { n: (list[0]?.n ?? 0) + 1, clusters: parts, again, added: now.filter((e) => !was.includes(e)), removed: was.filter((e) => !now.includes(e)), ...(reading.flash && { flash: reading.flashKind ? `${reading.flash} (${reading.flashKind})` : reading.flash }) },
      ...list,
    ]);
  }, []);

  // A batch that waits for "Read now" while not on auto: a long pause.
  const batch = useMemo(() => new InkBatch({ flush: (s) => onFlush(s), change: (p) => setPending([...p]) }, auto ? undefined : 1e9), [auto, onFlush]);
  // Unread strokes go on into the next batch when the pause is switched.
  const carried = useRef<Stroke[]>([]);
  useEffect(() => {
    for (const stroke of carried.current) batch.add(stroke);
    carried.current = [];
    return () => {
      carried.current = [...batch.pending];
      batch.clear();
    };
  }, [batch]);

  const draw = useCallback(() => {
    const element = canvas.current;
    if (!element) return;
    const context = element.getContext('2d')!;
    const ratio = window.devicePixelRatio || 1;
    const { width, height } = element.getBoundingClientRect();
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.setLineDash([]);

    context.lineWidth = 1;
    context.strokeStyle = '#2c2a3a';
    context.beginPath();
    for (let x = GRID; x < width; x += GRID) context.rect(x, 0, 0, height);
    for (let y = GRID; y < height; y += GRID) context.rect(0, y, width, 0);
    context.stroke();

    const strokes = (list: readonly Stroke[], colour: string, alpha: number) => {
      context.globalAlpha = alpha;
      context.strokeStyle = colour;
      for (const stroke of list) {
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
      context.globalAlpha = 1;
    };
    // The ink read is under the parts it became; shown faint where asked for, or where the parts are hidden.
    if (show.strokes || !show.parts) strokes(ghosts, '#7fd1b9', 0.35);
    strokes(noted, '#ff9f6c', 0.6);
    strokes([...pending, ...(live.current ? [live.current.stroke] : [])], '#e8e6f0', 1);

    const polyline = (points: readonly XY[], close = false) => {
      context.beginPath();
      points.forEach((p, i) => (i ? context.lineTo(p.x, p.y) : context.moveTo(p.x, p.y)));
      if (close) context.closePath();
      context.stroke();
    };
    const label = (text: string, at: XY, colour: string) => {
      context.font = '11px system-ui, sans-serif';
      context.fillStyle = colour;
      context.fillText(text, at.x, at.y);
    };

    reports.forEach((report, r) => {
      const latest = r === 0;
      context.globalAlpha = latest ? 1 : 0.4;
      report.clusters.forEach((cluster, c) => {
        if (show.clusters) {
          context.setLineDash([4, 4]);
          context.lineWidth = 1;
          context.strokeStyle = '#6a6488';
          const { x, y, w, h } = cluster.box;
          context.strokeRect(x - 6, y - 6, w + 12, h + 12);
          context.setLineDash([]);
          label(`${report.n}.${c + 1}`, { x: x - 6, y: y - 9 }, '#8b87a3');
        }
        if (show.pieces) {
          cluster.pieces.forEach((piece, k) => {
            const colour = PIECE_COLOURS[piece.type];
            context.strokeStyle = colour;
            context.fillStyle = colour;
            context.lineWidth = 2;
            const points = pointsOf(piece);
            if (piece.type === 'dot') {
              context.beginPath();
              context.arc(piece.at.x, piece.at.y, 4, 0, 2 * Math.PI);
              context.fill();
            } else if (piece.type === 'ellipse') polyline(points, true);
            else if (piece.type === 'zigzag' || piece.type === 'coil') {
              context.setLineDash([2, 3]);
              polyline([piece.fit.from, piece.fit.to]);
              context.setLineDash([]);
            } else polyline(piece.type === 'segment' ? [piece.a, piece.b] : piece.type === 'arrow' ? [piece.tail, piece.tip] : points);
            if (piece.type === 'arrow') {
              context.beginPath();
              context.arc(piece.tip.x, piece.tip.y, 3, 0, 2 * Math.PI);
              context.fill();
            }
            const at = points[Math.floor(points.length / 2)];
            if (latest) label(`${k}${piece.type === 'segment' ? '' : ` ${piece.type}`}`, { x: at.x + 4, y: at.y - 4 }, colour);
          });
        }
        if (show.readings) for (const reading of cluster.chosen) drawReading(context, reading, '#ffd866', label);
      });
    });
    context.globalAlpha = 1;
    if (hover) drawReading(context, hover, '#ff5cc8', label);
  }, [ghosts, noted, pending, reports, show, hover]);

  useEffect(draw, [draw]);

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
    return () => observer.disconnect();
  }, [draw]);

  useEffect(() => {
    const element = canvas.current!;
    const point = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      const pressure = event.pointerType === 'pen' ? event.pressure : 0.5;
      return { x: event.clientX - box.left, y: event.clientY - box.top, t: event.timeStamp, p: pressure };
    };
    const onDown = (event: PointerEvent) => {
      event.preventDefault();
      const tool = pointerTool(event);
      if (tool === 'pen') penSeen = true;
      if ((tool === 'touch' && penSeen) || tool === 'eraser') return;
      if (live.current || event.button > 0) return;
      element.setPointerCapture(event.pointerId);
      live.current = { id: event.pointerId, stroke: [point(event)] };
      draw();
    };
    const onMove = (event: PointerEvent) => {
      if (live.current?.id !== event.pointerId) return;
      event.preventDefault();
      const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
      for (const each of events.length ? events : [event]) live.current.stroke.push(point(each));
      draw();
    };
    const onUp = (event: PointerEvent) => {
      if (live.current?.id !== event.pointerId) return;
      const { stroke } = live.current;
      live.current = null;
      if (event.type !== 'pointerup') return draw();
      // A pen bounce belongs to the stroke before it.
      const last = batch.pending[batch.pending.length - 1];
      if (last && isBounce(last, stroke)) {
        batch.dropLast();
        batch.add([...last, ...stroke]);
      } else batch.add(stroke);
    };
    const prevent = (event: Event) => event.preventDefault();
    element.addEventListener('pointerdown', onDown, { passive: false });
    element.addEventListener('pointermove', onMove, { passive: false });
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onUp);
    element.addEventListener('contextmenu', prevent);
    element.addEventListener('touchstart', prevent, { passive: false });
    return () => {
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
      element.removeEventListener('contextmenu', prevent);
      element.removeEventListener('touchstart', prevent);
    };
  }, [draw, batch]);

  const clear = () => {
    batch.clear();
    lastRead.current = null;
    setHistory([]);
    setElements([]);
    setGhosts([]);
    setNoted([]);
    setReports([]);
    setHover(null);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        batch.flush();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        batch.dropLast();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [batch]);

  const allStrokes = () => [...ghosts, ...noted, ...pending];
  const copy = async () => {
    const json = JSON.stringify(allStrokes().map((s) => s.map((p) => ({ x: round(p.x), y: round(p.y), t: Math.round(p.t), p: Math.round(p.p * 1000) / 1000 }))));
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Strokes', json);
    }
  };

  /** Takes the last batch read back: the drawing before it, its ink kept as a note-coloured trace. */
  const undoBatch = () => {
    const before = history[history.length - 1];
    if (!before) return;
    lastRead.current = null;
    setHistory((list) => list.slice(0, -1));
    setElements(before);
    setReports((list) => list.slice(1));
  };

  const counts = elements.reduce<Record<string, number>>((all, e) => ({ ...all, [e.kind]: (all[e.kind] ?? 0) + 1 }), {});
  const toggle = (key: keyof typeof show) => setShow((s) => ({ ...s, [key]: !s[key] }));

  return (
    <div className="spike">
      <header className="spike-bar">
        <strong>Recognition</strong>
        <a href="#">Corpus recorder</a>
        <a href="#spike">Pen spike</a>
        <a href="./">Back to Quantus</a>
        <select value={mode} onChange={(event) => setMode(event.target.value)}>
          {Object.keys(MODES).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={auto} onChange={() => setAuto(!auto)} /> read after a pause
        </label>
        <button onClick={() => batch.flush()} disabled={!pending.length}>
          Read now
        </button>
        <button onClick={() => batch.dropLast()} disabled={!pending.length}>
          Undo stroke
        </button>
        <button onClick={undoBatch} disabled={!history.length}>
          Undo batch
        </button>
        <button onClick={clear}>Clear</button>
        <button onClick={copy} disabled={!allStrokes().length}>
          {copied ? 'Copied' : 'Copy strokes'}
        </button>
        {(['parts', 'strokes', 'clusters', 'pieces', 'readings'] as const).map((key) => (
          <label key={key}>
            <input type="checkbox" checked={show[key]} onChange={() => toggle(key)} /> {key}
          </label>
        ))}
      </header>
      <p className="spike-hint">
        Draw at zoom 1 on the editor's grid ({GRID} px). Enter reads now, Ctrl+Z drops the last unread stroke. Blue: the parts and wires read, drawn in place of the ink;
        draw on from them, or into a part to change it (a fill, an arrow, Z, P; +/−, ~ or an arrow into a bare circle). Green: ink read (with "strokes"); orange: kept as a
        note. Yellow: the readings chosen; hover a row to see another.
      </p>
      <div className="spike-main">
        <div className="rg-stage">
          <canvas ref={canvas} className="spike-canvas" />
          {show.parts && <PartsOverlay elements={elements} kit={kit} />}
        </div>
        <div className="spike-side rg-side">
          <section className="rg-result">
            {elements.length ? (
              <CircuitPicture className="rg-picture" elements={elements} theme="export" alt="The circuit read" />
            ) : (
              <span className="spike-hint">Nothing read yet.</span>
            )}
            <div className="spike-hint">
              {Object.entries(counts)
                .map(([kind, n]) => `${n} ${kind}`)
                .join(' · ')}
            </div>
          </section>
          {reports.map((report) => (
            <section key={report.n} className="rg-batch">
              <strong>Batch {report.n}</strong>
              {report.again && <span className="spike-hint"> read again with the one before</span>}
              {report.flash && <span className="rg-flash"> {report.flash}</span>}
              {(report.added.length > 0 || report.removed.length > 0) && (
                <div className="spike-hint">
                  {report.added.length > 0 && <>made: {report.added.join(', ')}</>}
                  {report.added.length > 0 && report.removed.length > 0 && ' · '}
                  {report.removed.length > 0 && <>gone: {report.removed.join(', ')}</>}
                </div>
              )}
              {report.clusters.map((cluster, c) => (
                <div key={c}>
                  <div className="spike-hint">
                    {report.n}.{c + 1}: {cluster.strokes} stroke{cluster.strokes === 1 ? '' : 's'}, {cluster.pieces.length} pieces (
                    {cluster.pieces.map((p, k) => `${k} ${p.type}`).join(', ')})
                  </div>
                  {cluster.all.length ? (
                    <table className="spike-table rg-table">
                      <thead>
                        <tr>
                          <th>kind</th>
                          <th>style</th>
                          <th>rot</th>
                          <th>score</th>
                          <th>pieces</th>
                          <th>leads</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cluster.all.map((reading, i) => (
                          <tr key={i} className={isChosen(cluster, reading) ? 'rg-chosen' : undefined} onPointerEnter={() => setHover(reading)} onPointerLeave={() => setHover(null)}>
                            <td>{reading.kind}</td>
                            <td>{reading.style}</td>
                            <td>{reading.rotation}</td>
                            <td>{reading.score.toFixed(2)}</td>
                            <td>{reading.pieces.join(' ')}</td>
                            <td>{reading.leadPieces.map((k) => k ?? '–').join(' ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="spike-hint">No part: wires, or a note.</div>
                  )}
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A reading: its axis over its length, its middle, its lead ends and wiper, its name. */
function drawReading(context: CanvasRenderingContext2D, reading: SymbolReading, colour: string, label: (text: string, at: XY, colour: string) => void) {
  const angle = (reading.rotation * Math.PI) / 2;
  const u = { x: Math.cos(angle), y: Math.sin(angle) };
  const half = reading.length / 2;
  const { centre } = reading;
  const a = { x: centre.x - u.x * half, y: centre.y - u.y * half };
  const b = { x: centre.x + u.x * half, y: centre.y + u.y * half };
  context.strokeStyle = colour;
  context.fillStyle = colour;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(a.x, a.y);
  context.lineTo(b.x, b.y);
  // The head at pin b's end.
  const n = { x: -u.y, y: u.x };
  context.moveTo(b.x - u.x * 6 + n.x * 4, b.y - u.y * 6 + n.y * 4);
  context.lineTo(b.x, b.y);
  context.lineTo(b.x - u.x * 6 - n.x * 4, b.y - u.y * 6 - n.y * 4);
  context.stroke();
  context.beginPath();
  context.arc(centre.x, centre.y, 3, 0, 2 * Math.PI);
  context.fill();
  context.setLineDash([3, 3]);
  context.lineWidth = 1;
  for (const end of [...reading.leads, reading.wiperEnd]) {
    if (!end) continue;
    context.beginPath();
    context.moveTo(centre.x, centre.y);
    context.lineTo(end.x, end.y);
    context.stroke();
    context.beginPath();
    context.arc(end.x, end.y, 3, 0, 2 * Math.PI);
    context.fill();
  }
  context.setLineDash([]);
  label(`${reading.kind} · ${reading.style} · ${reading.score.toFixed(2)}`, { x: centre.x + 6, y: centre.y + 16 }, colour);
}

/** The parts and wires read, drawn over the canvas at their places as the editor draws them; the pen goes through to the canvas. */
function PartsOverlay({ elements, kit }: { elements: EditorElement[]; kit: ReturnType<typeof circuitKit> }) {
  return (
    <svg className="rg-overlay" fill="none" stroke="#9ecbff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      {elements.map((element) =>
        element.kind === 'ink' ? null : element.kind === 'wire' ? (
          <polyline key={element.id} points={polylinePoints(wirePoints(element))} />
        ) : (
          <g key={element.id} transform={`translate(${element.x} ${element.y}) rotate(${element.rotation * 90})`}>
            {kit.symbol(element)}
          </g>
        ),
      )}
      {elements
        .filter((e) => e.kind !== 'ink' && e.kind !== 'wire')
        .map((e) => (
          <text key={`${e.id}-name`} x={e.x + 18} y={e.y - 18} fill="#9ecbff" stroke="none" fontSize={11}>
            {e.id}
          </text>
        ))}
    </svg>
  );
}
