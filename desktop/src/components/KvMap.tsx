import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactElement } from 'react';
import { api, type Kmap, type LogicNotation, type KvBlockResult, type LogicScene, type LogicTaskResult, type LogicValue } from '../api';
import { cycle, dragRect, editColumn, logicRequest, rectPieces, type Cell, type Grid, type KvRect, type KvSpot, type Shown, type TermHover } from '../logic';
import { useT } from '../i18n';
import { Steps } from './AnalysisView';
import { displayStyle, Katex } from './Katex';
import { CopyButton, Terms } from './LogicResults';

interface Props {
  scene: LogicScene;
  grid: Grid;
  shown: Shown;
  /** Whether 0s are written or left empty. */
  zeros: boolean;
  /** How the terms of the minimal form under the map are joined. */
  notation: LogicNotation;
  /** The term hovered here or in the results; its block stands out. */
  hover: TermHover | null;
  onHover(hover: TermHover | null): void;
  onChange(scene: LogicScene): void;
  /** The row the circuit's switches are set to, its cell highlighted; null without a circuit. */
  currentRow?: number | null;
  /** Sets the switches to a row, by Ctrl and a click on its cell. */
  onRow?(row: number): void;
}

/** The side of a cell, px. */
const CELL = 36;
/** The room around a map for its bars, px. */
const MARGIN = 30;
/** The room around the grid of maps for the bars of the map variables, px. */
const OUTER = 30;
/** Between two maps, px. */
const GAP = 14;
/** How far a bar lies from the edge it labels, and its label beyond it, px. */
const BAR = 8;
const LABEL = 20;

const NUMBERS_KEY = 'quantus.logic.kvNumbers';

/** Whether the row numbers show in the cells' corners, remembered per browser. */
function useNumbers(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(NUMBERS_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const set = (value: boolean) => {
    setOn(value);
    try {
      localStorage.setItem(NUMBERS_KEY, value ? 'on' : 'off');
    } catch {
      // Not remembered; the view still switches.
    }
  };
  return [on, set];
}

/** Where the maps and their cells lie, px. */
export interface Geometry {
  width: number;
  height: number;
  mapWidth: number;
  mapHeight: number;
  /** The top left corner of cell (0, 0) of map `map`. */
  origin(map: number): { x: number; y: number };
}

export function geometry(kmap: Kmap): Geometry {
  const columns = Math.max(...kmap.maps.map((m) => m.x)) + 1;
  const rows = Math.max(...kmap.maps.map((m) => m.y)) + 1;
  const left = kmap.mapVars.length > 1 ? OUTER : 0;
  const top = kmap.mapVars.length > 0 ? OUTER : 0;
  const mapWidth = kmap.columns * CELL + 2 * MARGIN;
  const mapHeight = kmap.rows * CELL + 2 * MARGIN;
  const place = new Map(kmap.maps.map((m) => [m.map, m]));
  return {
    width: left + columns * mapWidth + (columns - 1) * GAP,
    height: top + rows * mapHeight + (rows - 1) * GAP,
    mapWidth,
    mapHeight,
    origin(map) {
      const m = place.get(map) ?? { x: 0, y: 0 };
      return { x: left + m.x * (mapWidth + GAP) + MARGIN, y: top + m.y * (mapHeight + GAP) + MARGIN };
    },
  };
}

/** How far the blocks' edges lie inside their cells, the first block's and each further one's, px. */
const INSET = 3;
const INSET_STEP = 3;
/** How far an open side reaches past the map's edge, px. */
const OVERHANG = 7;

/** A block as drawn: its pieces, its colour and how it stands out. */
export interface DrawnBlock {
  key: string;
  pieces: KvBlockResult['pieces'];
  /** A CSS colour. */
  colour: string;
  /** Nested blocks lie further inside their cells. */
  depth: number;
  className?: string;
  /** A label in the first piece's corner. */
  label?: string;
}

/** The corner radius of a block, px. */
const RADIUS = 9;

/**
 * A piece's outline as SVG paths: `fill` closed, `stroke` without the open sides; the corners next
 * to an open side are square.
 */
export function piecePaths(x: number, y: number, w: number, h: number, open: { left: boolean; right: boolean; top: boolean; bottom: boolean }) {
  // The sides in order, each from its corner to the next: top, right, bottom, left.
  const sides = [open.top, open.right, open.bottom, open.left];
  const corners = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
  const r = Math.min(RADIUS, w / 2, h / 2);
  // A corner is round when neither side at it is open; corner k joins side k - 1 and side k.
  const radius = corners.map((_, k) => (sides[(k + 3) % 4] || sides[k] ? 0 : r));
  // The unit direction of side k.
  const dir = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  const at = (k: number, along: number) => [corners[k][0] + dir[k][0] * along, corners[k][1] + dir[k][1] * along];
  const len = (k: number) => (k % 2 === 0 ? w : h);
  const p = (point: number[]) => `${point[0].toFixed(1)} ${point[1].toFixed(1)}`;
  const side = (k: number) => {
    const next = (k + 1) % 4;
    const from = at(k, radius[k]);
    const to = at(k, len(k) - radius[next]);
    const arc = radius[next] ? ` A ${radius[next]} ${radius[next]} 0 0 1 ${p(at(next, radius[next]))}` : '';
    return { from, line: `L ${p(to)}${arc}` };
  };
  const fill = `M ${p(side(0).from)} ${[0, 1, 2, 3].map((k) => side(k).line).join(' ')} Z`;
  const closed = sides.every((o) => !o);
  const stroke = closed
    ? fill
    : [0, 1, 2, 3]
        .filter((k) => !sides[k])
        .map((k) => `M ${p(side(k).from)} ${side(k).line}`)
        .join(' ');
  return { fill, stroke };
}

/** The blocks over the cells (§6.3), in one SVG: rounded rectangles, a piece open towards each edge it wraps over. */
function Blocks({ blocks, at }: { blocks: DrawnBlock[]; at: Geometry }) {
  return (
    <svg className="kv-blocks" width={at.width} height={at.height} aria-hidden>
      {blocks.map((block) => (
        <g key={block.key} className={['kv-block', block.className ?? ''].join(' ')} style={{ ['--block' as string]: block.colour }}>
          {block.pieces.map((piece, p) => {
            const { x, y } = at.origin(piece.map);
            const inset = INSET + block.depth * INSET_STEP;
            const left = x + piece.col * CELL + (piece.open.left ? -OVERHANG : inset);
            const top = y + piece.row * CELL + (piece.open.top ? -OVERHANG : inset);
            const right = x + (piece.col + piece.width) * CELL + (piece.open.right ? OVERHANG : -inset);
            const bottom = y + (piece.row + piece.height) * CELL + (piece.open.bottom ? OVERHANG : -inset);
            const { fill, stroke } = piecePaths(left, top, right - left, bottom - top, piece.open);
            return (
              <g key={p}>
                <path className="kv-block-fill" d={fill} />
                <path className="kv-block-line" d={stroke} />
                {p === 0 && block.label && (
                  <g className="kv-block-label">
                    <circle cx={left + block.depth * 17} cy={top} r={8} />
                    <text x={left + block.depth * 17} y={top} dy="0.35em">
                      {block.label}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}

/** The bars of the variables (§6.3): a line over the rows or columns where it is 1, its name beside it. */
function Bars({ kmap, at }: { kmap: Kmap; at: Geometry }) {
  const parts: ReactElement[] = [];
  const line = (key: string, x: number, y: number, w: number, h: number) => <div key={key} className="kv-bar" style={{ left: x, top: y, width: w, height: h }} />;
  const label = (key: string, latex: string, x: number, y: number) => (
    <span key={key} className="kv-bar-label" style={{ left: x, top: y }}>
      <Katex latex={latex} />
    </span>
  );
  kmap.bars.forEach((bar, b) => {
    if (bar.maps) {
      // Along the grid of maps: the first map variable over the right column, the second left of the bottom row.
      const left = kmap.mapVars.length > 1 ? OUTER : 0;
      const top = OUTER;
      if (bar.edge === 'top') {
        const x = left + bar.start * (at.mapWidth + GAP) + MARGIN;
        const w = at.mapWidth - 2 * MARGIN;
        parts.push(line(`${b}`, x, top - BAR, w, 0), label(`${b}l`, bar.latex, x + w / 2, top - LABEL));
      } else {
        const y = top + bar.start * (at.mapHeight + GAP) + MARGIN;
        const h = at.mapHeight - 2 * MARGIN;
        parts.push(line(`${b}`, left - BAR, y, 0, h), label(`${b}l`, bar.latex, left - LABEL, y + h / 2));
      }
      return;
    }
    for (const { map } of kmap.maps) {
      const { x, y } = at.origin(map);
      const from = bar.start * CELL;
      const len = bar.len * CELL;
      const key = `${b}-${map}`;
      const [w, h] = [kmap.columns * CELL, kmap.rows * CELL];
      if (bar.edge === 'top') parts.push(line(key, x + from, y - BAR, len, 0), label(`${key}l`, bar.latex, x + from + len / 2, y - LABEL));
      else if (bar.edge === 'bottom') parts.push(line(key, x + from, y + h + BAR, len, 0), label(`${key}l`, bar.latex, x + from + len / 2, y + h + LABEL));
      else if (bar.edge === 'left') parts.push(line(key, x - BAR, y + from, 0, len), label(`${key}l`, bar.latex, x - LABEL, y + from + len / 2));
      else parts.push(line(key, x + w + BAR, y + from, 0, len), label(`${key}l`, bar.latex, x + w + LABEL, y + from + len / 2));
    }
  });
  return <>{parts}</>;
}

/**
 * How deep each block lies: one more than the deepest earlier block it shares a cell with, so
 * that blocks over the same cells show inside each other.
 */
export function depths(blocks: { cells: number[] }[]): number[] {
  const found: number[] = [];
  blocks.forEach((block, b) => {
    const below = found.filter((_, o) => blocks[o].cells.some((cell) => block.cells.includes(cell)));
    found[b] = below.length ? Math.max(...below) + 1 : 0;
  });
  return found.map((d) => d % 4);
}

/** The colour of a drawn block by its check: right, could be better, wrong; grey while unchecked. */
function tone(check: LogicTaskResult['blocks'][number] | undefined): string {
  if (!check) return 'var(--text-muted)';
  if (!check.valid) return 'var(--danger)';
  return check.faults.length ? 'var(--point-saddle)' : 'var(--point-zero)';
}

/**
 * The user's blocks checked by the core (§6.8), asked again whenever they or the scene change; an
 * answer to an older request is dropped.
 */
function useBlockCheck(scene: LogicScene, output: string, form: 'dnf' | 'knf', rects: KvRect[]): LogicTaskResult | null {
  const [answer, setAnswer] = useState<LogicTaskResult | null>(null);
  const request = useRef(0);
  useEffect(() => {
    const id = ++request.current;
    const sent = logicRequest(scene).request;
    if (!rects.length || !sent) {
      setAnswer(null);
      return;
    }
    api
      .logic({ ...sent, task: { kind: 'checkBlocks', output, form, blocks: rects } })
      .then((response) => id === request.current && setAnswer(response.task))
      .catch(() => id === request.current && setAnswer(null));
  }, [scene, output, form, rects]);
  return answer;
}

/**
 * The KV diagram of one output (§6.3): its maps with the variables' bars, each cell with its value
 * and the row number in its corner, and the blocks of the chosen minimal DNF over the 1s (or of
 * the KNF over the 0s) in colour. Clicking a cell cycles it like the table's and makes the table
 * the output's source; hovering it, or a term in the legend or the results, singles out a block.
 *
 * **Draw my blocks** (§6.8) turns the cells into a canvas: dragging draws a rectangle, wrapping
 * round when dragged past an edge and spanning maps when dragged into another; the core checks
 * the blocks, each shown in the colour of its answer with its number, the faults listed below.
 */
export function KvMap({ scene, grid, shown, zeros, notation, hover, onHover, onChange, currentRow = null, onRow }: Props) {
  const { t } = useT();
  const [numbers, setNumbers] = useNumbers();
  /** The blocks shown: over the 1s for the minimal DNF, over the 0s for the minimal KNF. */
  const [form, setForm] = useState<'dnf' | 'knf'>('dnf');
  /** Whether the user draws their own blocks, and those drawn, per output and form. */
  const [drawing, setDrawing] = useState(false);
  const [mine, setMine] = useState<Record<string, KvRect[]>>({});
  /** The drawn block hovered in the list below. */
  const [picked, setPicked] = useState<number | null>(null);
  const [steps, setSteps] = useState(false);
  const { result, index } = shown;
  // Drawn blocks belong to one output, form and number of inputs.
  const key = `${result.name}|${form}|${result.table.length}`;
  const rects = mine[key] ?? NONE;
  const check = useBlockCheck(scene, result.name, form, drawing ? rects : NONE);
  const kmap = result.kmap;
  if (!kmap) {
    return (
      <section className="section-card kv-card">
        <span className="section-title">{t('logic.kv.title')}</span>
        <p className="analysis-empty">{result.table.length ? t('logic.kv.none') : t('logic.result.none')}</p>
      </section>
    );
  }
  const column = grid.columns.find((c) => (index === null ? c.index === null && c.name === result.name : c.index === index));
  const value = (row: number, fallback: LogicValue): Cell => column?.values[row] ?? (column ? null : fallback);
  const vars = kvVars(kmap);
  const set = (row: number, next: LogicValue) => {
    if (index !== null) onChange(editColumn(scene, grid, index, (values) => values.map((v, r) => (r === row ? next : v))));
  };
  const onKey = (event: KeyboardEvent, row: number) => {
    if (event.key === '0' || event.key === '1' || event.key === '-') {
      event.preventDefault();
      set(row, event.key);
    }
  };

  const blocks = form === 'dnf' ? kmap.blocks : kmap.knfBlocks;
  const hovered = hover && hover.output === result.name && hover.form === form ? hover.term : null;
  const nested = depths(blocks);
  // The user's blocks nested by the cells the check found for them, so that overlapping ones show inside each other.
  const mineDepths = depths(check?.blocks.length === rects.length ? check.blocks : rects.map(() => ({ cells: [] })));
  const drawnMine: DrawnBlock[] = rects.map((rect, b) => ({
    key: `mine-${b}`,
    pieces: rectPieces(kmap, rect),
    colour: tone(check?.blocks[b]),
    depth: mineDepths[b],
    label: String(b + 1),
    className: picked === null ? undefined : picked === b ? 'active' : 'faded',
  }));
  const minimal: DrawnBlock[] = blocks.map((block, b) => ({
    key: `${form}-${block.term}`,
    pieces: block.pieces,
    colour: `var(--geometry-${block.term % 8})`,
    depth: nested[b],
    className: hovered === null ? undefined : hovered === block.term ? 'active' : 'faded',
  }));
  /** The chosen minimal form of the blocks shown, written out under the map. */
  const chosenForm = result.minimal ? (form === 'dnf' ? result.minimal.dnf[result.minimal.chosen] : result.minimal.knf[result.minimal.chosenKnf]) : undefined;
  const drawn = drawing ? drawnMine : minimal;
  const uncovered = new Set(drawing ? (check?.uncovered ?? []) : []);

  /** Hovering a cell picks the smallest of the blocks over it. */
  const hoverCell = (row: number) => {
    if (drawing) return;
    const over = blocks.filter((block) => block.cells.includes(row)).sort((a, b) => a.cells.length - b.cells.length)[0];
    onHover(over ? { output: result.name, form, term: over.term } : null);
  };

  const setRects = (next: KvRect[]) => setMine((all) => ({ ...all, [key]: next }));

  return (
    <section className="section-card kv-card">
      <div className="kv-head">
        <span className="section-title">{t('logic.kv.title')}</span>
        <button className={form === 'dnf' ? 'form-chip active' : 'form-chip'} title={t('logic.kv.dnf.hint')} onClick={() => setForm('dnf')}>
          {t('logic.kv.dnf')}
        </button>
        <button className={form === 'knf' ? 'form-chip active' : 'form-chip'} title={t('logic.kv.knf.hint')} onClick={() => setForm('knf')}>
          {t('logic.kv.knf')}
        </button>
        <button className={drawing ? 'form-chip active' : 'form-chip'} title={t(form === 'dnf' ? 'logic.kv.draw.hint' : 'logic.kv.draw.hintKnf')} onClick={() => setDrawing(!drawing)}>
          {t('logic.kv.draw')}
        </button>
        <button className={numbers ? 'form-chip active' : 'form-chip'} title={t('logic.kv.numbers.hint')} onClick={() => setNumbers(!numbers)}>
          i
        </button>
        <CopyButton text={kmap.tabular} hint={t('logic.copy.kv')} />
      </div>
      <div className="kv-scroll">
        <KvDiagram
          kmap={kmap}
          value={(row) => value(row, kmap.cells.find((c) => c.index === row)!.value)}
          zeros={zeros}
          numbers={numbers}
          blocks={drawn}
          onRect={drawing ? (rect) => setRects([...rects, rect]) : undefined}
          onLeave={() => onHover(null)}
          cellClass={(row) => [uncovered.has(row) ? 'uncovered' : '', row === currentRow ? 'current' : ''].filter(Boolean).join(' ')}
          cellTitle={(cell) => t('logic.kv.cell', { index: cell.index, vars, code: cell.code }) + (onRow ? `\n${t('logic.sim.setCell')}` : '')}
          cellDisabled={() => index === null && !drawing && !onRow}
          onCell={(row, event) => {
            if (drawing) return;
            const shownValue = value(row, kmap.cells.find((c) => c.index === row)!.value);
            if (onRow && (event.ctrlKey || event.metaKey || index === null)) onRow(row);
            else set(row, cycle(shownValue));
          }}
          onCellKey={(row, event) => !drawing && onKey(event, row)}
          onCellHover={hoverCell}
        />
      </div>
      {!drawing && chosenForm && (
        <div className="kv-form">
          <Terms output={result.name} form={chosenForm} which={form} notation={notation} hover={hover} onHover={onHover} />
        </div>
      )}
      {drawing && (
        <div className="kv-mine">
          {!rects.length ? (
            <p className="analysis-empty">{t(form === 'dnf' ? 'logic.kv.mine.empty' : 'logic.kv.mine.emptyKnf')}</p>
          ) : (
            <>
              {check?.error && <p className="section-message error">{check.error}</p>}
              {check && check.equal !== null && (
                <div className={check.minimal ? 'kv-verdict right' : check.equal ? 'kv-verdict better' : 'kv-verdict wrong'}>
                  <span>{t(check.minimal ? 'logic.kv.mine.minimal' : check.equal ? 'logic.kv.mine.notMinimal' : 'logic.kv.mine.wrong')}</span>
                  {check.equal && check.result[0] && <Katex latex={displayStyle(check.result[0])} />}
                </div>
              )}
              {check && check.uncovered.length > 0 && (
                <span className="kv-uncovered">{t(form === 'dnf' ? 'logic.kv.mine.uncovered' : 'logic.kv.mine.uncoveredKnf', { rows: check.uncovered.join(', ') })}</span>
              )}
              <ol className="kv-mine-list">
                {rects.map((_, b) => {
                  const block = check?.blocks[b];
                  return (
                    <li key={b} style={{ ['--block' as string]: tone(block) }} onMouseEnter={() => setPicked(b)} onMouseLeave={() => setPicked(null)}>
                      <span className="kv-mine-number">{b + 1}</span>
                      <span className="kv-mine-body">
                        {block?.term && <Katex latex={block.term} />}
                        {block && !block.faults.length && <span className="kv-mine-right">{t('logic.kv.mine.right')}</span>}
                        {block?.faults.map((fault, f) => (
                          <span key={f} className="kv-mine-fault">
                            {fault.text} {fault.latex && <Katex latex={fault.latex} />}
                          </span>
                        ))}
                      </span>
                      <button
                        className="logic-head-remove"
                        title={t('logic.kv.mine.remove')}
                        onClick={() => {
                          setPicked(null);
                          setRects(rects.filter((_, o) => o !== b));
                        }}
                      >
                        ✕
                      </button>
                    </li>
                  );
                })}
              </ol>
              <div className="form-row kv-mine-actions">
                <button className="form-chip" onClick={() => setRects([])}>
                  {t('logic.kv.mine.clear')}
                </button>
                {check && check.worked.steps.length > 0 && (
                  <button className={steps ? 'form-chip active' : 'form-chip'} onClick={() => setSteps(!steps)}>
                    {t('steps')}
                  </button>
                )}
              </div>
              {steps && check && <Steps steps={check.worked.steps} hidden={false} display />}
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** No blocks; one array, so that it does not count as a change. */
const NONE: KvRect[] = [];

/**
 * The variables of a map, in the order a cell's code names them: the map variables, then the
 * columns' and the rows' in turn, so that the last variable is the columns' last.
 */
export const kvVars = (kmap: Kmap) => {
  const { colVars: cols, rowVars: rows } = kmap;
  // Bit `b` from the lowest: even ones are the columns' (the lowest last), odd ones the rows'.
  const order = Array.from({ length: cols.length + rows.length }, (_, k) => cols.length + rows.length - 1 - k).map((b) =>
    b % 2 === 0 ? cols[cols.length - 1 - b / 2] : rows[rows.length - 1 - (b - 1) / 2],
  );
  return [...kmap.mapVars, ...order].join('');
};

export interface KvDiagramProps {
  kmap: Kmap;
  /** The value each cell shows, by its row of the table; null for a cell not filled. */
  value(row: number): Cell;
  /** Whether 0s are written or left empty. */
  zeros: boolean;
  /** Whether each cell shows its row number. */
  numbers: boolean;
  /** The blocks drawn over the cells. */
  blocks: DrawnBlock[];
  /** Drawing: a rectangle dragged over the cells (wrapping at the edges), on release. */
  onRect?(rect: KvRect): void;
  onLeave?(): void;
  cellClass?(row: number): string;
  cellTitle?(cell: Kmap['cells'][number]): string;
  cellDisabled?(row: number): boolean;
  onCell?(row: number, event: MouseEvent): void;
  onCellKey?(row: number, event: KeyboardEvent): void;
  onCellHover?(row: number): void;
}

/**
 * The KV diagram itself: the bars, the cells with their values and the blocks; with `onRect`,
 * a rectangle is drawn by dragging over the cells. The Logic mode's KV card (`KvMap`) is built on
 * it, and so is any other view of a map that keeps its own state.
 */
export function KvDiagram({ kmap, value, zeros, numbers, blocks, onRect, onLeave, cellClass, cellTitle, cellDisabled, onCell, onCellKey, onCellHover }: KvDiagramProps) {
  /** The drag under way: where it started and the rectangle so far. */
  const [drag, setDrag] = useState<{ from: KvSpot; rect: KvRect } | null>(null);
  const dragFrom = useRef<KvSpot | null>(null);
  const at = geometry(kmap);
  const drawing = !!onRect;
  const text = (cell: Cell) => (cell === null ? '' : cell === '-' ? '–' : cell === '0' && !zeros ? '' : cell);
  /**
   * The cell under the pointer. With `inside`, only a cell of a map; otherwise the map whose
   * column and row of the grid of maps the pointer is in (margins included), and the cell
   * relative to it, past its edges when the pointer is.
   */
  const spot = (event: PointerEvent, inside: boolean): KvSpot | null => {
    const box = event.currentTarget.getBoundingClientRect();
    const [px, py] = [event.clientX - box.left, event.clientY - box.top];
    const first = at.origin(kmap.maps[0].map);
    const grid = (p: number, origin: number, size: number, count: number) => Math.max(0, Math.min(count - 1, Math.floor((p - origin + MARGIN + GAP / 2) / (size + GAP))));
    const [gx, gy] = [grid(px, first.x, at.mapWidth, Math.max(...kmap.maps.map((m) => m.x)) + 1), grid(py, first.y, at.mapHeight, Math.max(...kmap.maps.map((m) => m.y)) + 1)];
    const map = kmap.maps.find((m) => m.x === gx && m.y === gy)?.map ?? kmap.maps[0].map;
    const { x, y } = at.origin(map);
    const [col, row] = [Math.floor((px - x) / CELL), Math.floor((py - y) / CELL)];
    if (inside && !(col >= 0 && col < kmap.columns && row >= 0 && row < kmap.rows)) return null;
    return { map, col, row };
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!drawing || event.button !== 0) return;
    const from = spot(event, true);
    if (!from) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragFrom.current = from;
    setDrag({ from, rect: dragRect(kmap, from, from) });
  };
  const onPointerMove = (event: PointerEvent) => {
    const from = dragFrom.current;
    const to = from && spot(event, false);
    if (from && to) setDrag({ from, rect: dragRect(kmap, from, to) });
  };
  // The rectangle from the release itself: the last move may not have been drawn yet.
  const onPointerUp = (event: PointerEvent) => {
    const from = dragFrom.current;
    const to = from && spot(event, false);
    dragFrom.current = null;
    setDrag(null);
    if (from && to) onRect?.(dragRect(kmap, from, to));
  };

  const preview: DrawnBlock[] = drag ? [{ key: 'drag', pieces: rectPieces(kmap, drag.rect), colour: 'var(--primary)', depth: 0, className: 'dragging' }] : [];
  return (
    <div
      className={drawing ? 'kv-diagram drawing' : 'kv-diagram'}
      style={{ width: at.width, height: at.height }}
      onMouseLeave={() => onLeave?.()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragFrom.current = null;
        setDrag(null);
      }}
    >
      <Bars kmap={kmap} at={at} />
      {kmap.cells.map((cell) => {
        const { x, y } = at.origin(cell.map);
        const shownValue = value(cell.index);
        const classes = ['kv-cell', shownValue === null ? 'empty' : '', cellClass?.(cell.index) ?? ''].filter(Boolean).join(' ');
        return (
          <button
            key={cell.index}
            type="button"
            className={classes}
            style={{ left: x + cell.col * CELL, top: y + cell.row * CELL, width: CELL + 1, height: CELL + 1 }}
            title={cellTitle?.(cell)}
            disabled={cellDisabled?.(cell.index)}
            onClick={(event) => onCell?.(cell.index, event)}
            onKeyDown={(event) => onCellKey?.(cell.index, event)}
            onMouseEnter={() => onCellHover?.(cell.index)}
            onFocus={() => onCellHover?.(cell.index)}
          >
            {numbers && <span className="kv-number">{cell.index}</span>}
            {text(shownValue)}
          </button>
        );
      })}
      <Blocks blocks={[...blocks, ...preview]} at={at} />
    </div>
  );
}
