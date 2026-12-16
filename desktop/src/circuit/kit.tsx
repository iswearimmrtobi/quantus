import { useState } from 'react';
import type { CircuitResponse, CircuitStandard, CircuitValue } from '../api';
import { Katex } from '../components/Katex';
import { PhasorDiagram } from '../components/PhasorDiagram';
import { useT } from '../i18n';
import { longestPiece, opposite, sidesAround, wireBetween, type Rect, type Side } from '../schematic/geometry';
import { InspectorHead, NameField, SelectField, TextField } from '../schematic/inspector';
import type { PartKit } from '../schematic/kit';
import type { PictureColors } from '../schematic/picture';
import { plainOf } from '../schematic/plain';
import { shownLatex } from '../schematic/symbols';
import type { LabelRequest } from '../schematic/labels';
import {
  body,
  ends,
  freshId,
  HALF,
  idealPaths,
  isDiagonal,
  isIdealWire,
  KIND_LABELS,
  MATERIALS,
  newElement,
  obstacles,
  terminals,
  reverseParameter,
  strokesBox,
  TARGET_QUANTITIES,
  turnedBy,
  type EditorElement,
  type EditorKind,
  type Field,
  type Found,
  type Point,
  type Target,
} from './model';
import { circuitInk } from './ink';
import { partPhasors } from './phasors';

/**
 * The parts of Electronics and Kirchhoff for the shared editor: sources, resistors, a
 * potentiometer, a load, wires, ground and the terminals A and B, their labels and inspector.
 */

export type ElementResult = CircuitResponse['elements'][number];

/** Where a part is grabbed, in its own coordinates: along its body, short of its terminals. */
const HIT: Rect = { x: -HALF + 8, y: -16, w: 2 * HALF - 16, h: 32 };

/** Where an ink note is grabbed: its strokes' box and a little around it, so a thin note can be hit. */
function noteHit(element: EditorElement): Rect {
  const { x, y, w, h } = strokesBox(element.strokes);
  return { x: x - 6, y: y - 6, w: w + 12, h: h + 12 };
}

/** An ink note's strokes as one SVG path: a stroke of one point is a dot. */
export function strokesPath(strokes: number[][] | undefined): string {
  return (strokes ?? [])
    .filter((stroke) => stroke.length >= 2)
    .map((stroke) => {
      const points: string[] = [];
      for (let k = 0; k + 1 < stroke.length; k += 2) points.push(`${stroke[k]} ${stroke[k + 1]}`);
      return points.length === 1 ? `M${points[0]}h0.01` : `M${points.join('L')}`;
    })
    .join('');
}

/** Electronics' own CSS of a picture, after the shared one (`schematic/picture.tsx`). */
const pictureStyle = ({ ink, faint, muted }: PictureColors) => `
.symbol .ink-note { stroke: ${muted}; stroke-width: 1.5; }
.terminal-name { fill: ${ink}; font-family: system-ui, sans-serif; font-size: 13px; font-weight: 600; }
.label { fill: ${ink}; font-family: system-ui, sans-serif; font-size: 11px; text-anchor: middle; dominant-baseline: central; }
.label .id { fill: ${faint}; font-family: ui-monospace, Menlo, Consolas, monospace; }
`;

/**
 * A computed value as plain text, for a picture: `U = 5 V`, `U = 162,6 V ∠ -45°`; `?` when not
 * known. An RMS total over several frequencies has its subscript after the label: `U_rms = 5 V`.
 */
export function plainValue(label: string, value: CircuitValue, rms?: string): string {
  const name = rms ? `${label}_${rms}` : label;
  const known = value.status !== 'unknown' && value.result !== null;
  if (!known) return `${name} = ?`;
  return `${name} = ${plainOf(value.result!)}${value.phase ? ` ∠ ${plainOf(value.phase)}` : ''}`;
}

/** A label's lines as SVG text centred on (0, 0), the first one, an id, set apart. */
export function LabelText({ id, lines }: { id?: string; lines: string[] }) {
  const all = id === undefined ? lines : [id, ...lines];
  const step = 14;
  return (
    <text className="label">
      {all.map((line, k) => (
        <tspan key={k} x="0" y={(k - (all.length - 1) / 2) * step} className={id !== undefined && k === 0 ? 'id' : undefined}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

/** The kit of a mode offering `palette`; its ink sets targets and the unknown where `targets` (Electronics). */
export function circuitKit(palette: EditorKind[], { targets = true }: { targets?: boolean } = {}): PartKit<EditorElement, EditorKind> {
  const kit: PartKit<EditorElement, EditorKind> = {
    id: 'circuit',
    palette,
    paletteLabel: (kind, t) => t(KIND_LABELS[kind]),
    paletteIcon: (kind) => (
      <svg viewBox="-48 -24 96 48" width="48" height="24">
        <Symbol kind={kind} />
      </svg>
    ),
    spacing: 3,
    // There are two terminals, A and B, and no third.
    canAdd: (elements, kind) => kind !== 'terminal' || elements.filter((e) => e.kind === 'terminal').length < 2,
    newPart: newElement,
    newWire: (elements, from, to) => wireBetween(freshId(elements, 'wire'), from, to),
    // Only what the mode offers, and a third terminal not at all; an ink note goes anywhere.
    pasted: (element, into) => {
      if (element.kind !== 'ink' && !palette.includes(element.kind)) return null;
      if (element.kind === 'terminal' && into.filter((e) => e.kind === 'terminal').length >= 2) return null;
      // A circuit has one target and one unknown, so a copy has neither.
      const { target: _target, unknown: _unknown, ...copy } = element;
      return { ...copy, id: freshId(into, element.kind) };
    },
    pins: ends,
    // A ground and a terminal are moved by their one point; no wire starts there.
    pinMoves: (element) => element.kind === 'ground' || element.kind === 'terminal',
    joining: idealPaths,
    // Two ideal wires end to end are one; a wire with a resistance stays as it is.
    mergeable: isIdealWire,
    wireJoins: isIdealWire,
    // The terminals A and B are marks, not lines, and make no junction.
    dotEnds: (elements) => elements.filter((e) => e.kind !== 'terminal').flatMap(ends),
    turned: (rotation) => turnedBy(rotation, 2),
    body,
    hit: (element) => (element.kind === 'ink' ? noteHit(element) : HIT),
    obstacles: (element) => obstacles([element]),
    symbol: (element) =>
      element.kind === 'ink' ? (
        <path className="ink-note" d={strokesPath(element.strokes)} />
      ) : (
        <>
          <Symbol kind={element.kind} />
          {/* At 45° the terminals are √2 times as far out, so the leads run on to them. */}
          {isDiagonal(element.rotation) && <path d={`M${-HALF * Math.SQRT2} 0H${-HALF}M${HALF} 0H${HALF * Math.SQRT2}`} />}
        </>
      ),
    decoration: (element) =>
      element.kind === 'terminal' && (
        <text className="terminal-name" x={element.x + 12} y={element.y - 10}>
          {element.id}
        </text>
      ),
    pictureStyle,
    keys: ({ elements, selection, onChange }) => [
      {
        // Shift+R turns each selected resistor by 45° about its middle; other parts stay as they are.
        keys: ['key.shiftR'],
        hint: 'circuit.tilts',
        matches: (event) => event.key.toLowerCase() === 'r' && event.shiftKey && !event.ctrlKey && !event.metaKey,
        run: () => {
          if (!elements.some((e) => selection.includes(e.id) && e.kind === 'resistor')) return;
          onChange(elements.map((e) => (selection.includes(e.id) && e.kind === 'resistor' ? { ...e, rotation: turnedBy(e.rotation, 1) } : e)));
        },
      },
    ],
  };
  return { ...kit, ink: circuitInk(kit, undefined, { targets }) };
}

/** One period of a sine across the circle of an AC source. */
const SINE = 'M-9 0C-7 -9 -2.5 -9 0 0S7 9 9 0';

/** The symbol of a kind in its own coordinates: terminals at (±HALF, 0), the wiper at (0, −HALF). */
function Symbol({ kind }: { kind: EditorKind }) {
  switch (kind) {
    case 'resistor':
      return (
        <>
          <path d={`M${-HALF} 0H-20M20 0H${HALF}`} />
          <rect x="-20" y="-7" width="40" height="14" />
        </>
      );
    case 'capacitor':
      return <path d={`M${-HALF} 0H-6M6 0H${HALF}M-6 -14V14M6 -14V14`} />;
    case 'inductor':
      // Four half turns of radius 5, bulging to one side.
      return <path d={`M${-HALF} 0H-20a5 5 0 0 1 10 0a5 5 0 0 1 10 0a5 5 0 0 1 10 0a5 5 0 0 1 10 0H${HALF}`} />;
    case 'impedance':
      return (
        <>
          <path d={`M${-HALF} 0H-20M20 0H${HALF}`} />
          <rect x="-20" y="-7" width="40" height="14" />
          <path d="M-4 -3.5H4L-4 3.5H4" />
        </>
      );
    case 'potentiometer':
      return (
        <>
          <path d={`M${-HALF} 0H-20M20 0H${HALF}M0 ${-HALF}V-14`} />
          <rect x="-20" y="-7" width="40" height="14" />
          <path d="M-4 -14L0 -7L4 -14Z" />
        </>
      );
    case 'voltageSource':
      return (
        <>
          <path d={`M${-HALF} 0H-14M14 0H${HALF}`} />
          <circle r="14" />
          <path d="M-9 -3v-5M-11.5 -5.5h5M5 -5.5h5" />
        </>
      );
    case 'currentSource':
      return (
        <>
          <path d={`M${-HALF} 0H-14M14 0H${HALF}`} />
          <circle r="14" />
          <path d="M-8 0H8M3 -4L8 0L3 4" />
        </>
      );
    case 'acVoltageSource':
      return (
        <>
          <path d={`M${-HALF} 0H-14M14 0H${HALF}`} />
          <circle r="14" />
          <path d={SINE} />
        </>
      );
    case 'acCurrentSource':
      // The arrow beside the circle, since the sine takes its inside.
      return (
        <>
          <path d={`M${-HALF} 0H-14M14 0H${HALF}`} />
          <circle r="14" />
          <path d={SINE} />
          <path d="M-8 -21H8M3 -25L8 -21L3 -17" />
        </>
      );
    case 'powerLoad':
      return (
        <>
          <path d={`M${-HALF} 0H-14M14 0H${HALF}`} />
          <rect x="-14" y="-14" width="28" height="28" />
          <path d="M-8 -8L8 8" />
        </>
      );
    case 'source':
      // Drawn with the pen and nothing in it yet: what is drawn into it says which source.
      return (
        <>
          <path d={`M${-HALF} 0H-14M14 0H${HALF}`} />
          <circle r="14" />
        </>
      );
    case 'ground':
      return <path d="M0 0V8M-12 8H12M-8 13H8M-4 18H4" />;
    case 'terminal':
      return <circle r="8" />;
    case 'wire':
      return <path d={`M${-HALF} 0H${HALF}`} />;
    case 'ink':
      // A note in the palette, which never offers one: a squiggle.
      return <path className="ink-note" d="M-14 4C-10 -8 -6 -8 -4 2S4 10 6 -2S12 -6 14 0" />;
  }
}

export type Place = Pick<LabelRequest, 'anchor' | 'sides' | 'gap' | 'corner'>;

/**
 * Where a part's label would like to sit: under a horizontal part, right of a vertical one, on the
 * other side if a potentiometer's wiper is there; the layout takes the next free spot if that one
 * is not. An ideal wire has no drop, so it only gets a label once it has a material or a
 * resistance; the inspector shows the rest.
 */
export function partPlace(element: EditorElement): Place | null {
  if (element.kind === 'ground' || element.kind === 'terminal' || element.kind === 'ink') return null;
  if (element.kind === 'wire') {
    if (!element.material && !element.rOverride?.trim()) return null;
    // In the middle of its longest piece, so that it is beside the wire also when it has corners.
    const [a, b] = longestPiece(element);
    const anchor = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const across = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    return { anchor, gap: 8, sides: across ? sidesAround('above', 'right') : sidesAround('right', 'above') };
  }
  // A part at 45° counts with the direction it leans more towards: 45° as across, 135° as down.
  const vertical = Math.floor(element.rotation) % 2 === 1;
  const wiper = terminals(element).wiper;
  const flipped = wiper !== undefined && (vertical ? wiper.x > element.x : wiper.y > element.y);
  const [first, second]: Side[] = vertical ? ['right', 'below'] : ['below', 'right'];
  const sides = sidesAround(flipped ? opposite(first) : first, second);
  return { anchor: { x: element.x, y: element.y }, gap: 18, sides };
}

/** A node's voltage sits above and right of its point, clear of the wires that meet there. */
export const nodePlace = (point: Point): Place => ({
  anchor: point,
  gap: 8,
  corner: true,
  sides: ['above', 'below', 'right', 'left'],
});


/**
 * A value typed into a part, on the canvas: its symbol (a subscript after `_`) and its LaTeX as
 * typed. A target and a found value are marked as such (`mark`).
 */
export function GivenValue({ symbol, latex, mark }: { symbol: string; latex: string; mark?: { kind: 'target' | 'found'; text: string } }) {
  const [base, sub] = symbol.split('_');
  return (
    <div className={mark ? `canvas-value ${mark.kind}` : 'canvas-value given'}>
      <span className="value-label">
        {base}
        {sub && <sub>{sub}</sub>} =
      </span>{' '}
      <Katex latex={shownLatex(latex)} />
      {mark && <span className="value-mark">{mark.text}</span>}
    </div>
  );
}

/** A typed value as plain text, for a picture: `R_i = 0,5 Ω`, with its mark: `U = 5 V (target)`. */
export const plainGiven = (symbol: string, latex: string, mark?: string) => `${symbol} = ${plainOf(shownLatex(latex))}${mark ? ` (${mark})` : ''}`;

/** A known value's LaTeX, a phasor's as magnitude ∠ phase. */
const phasorLatex = (value: CircuitValue) => (value.phase ? `${value.result}\\angle ${value.phase}` : value.result!);

/**
 * A computed value on the canvas: set in KaTeX when known, amber when relative, greyed out when
 * not. An RMS total over several frequencies has no phase and its subscript `rms` after the label.
 */
export function Value({ label, value, rms }: { label: string; value: CircuitValue; rms?: string }) {
  const shown = value.status !== 'unknown' && value.result !== null;
  return (
    <div className="canvas-value" title={value.text ?? undefined}>
      <span className="value-label">
        {label}
        {rms && <sub>{rms}</sub>} =
      </span>{' '}
      {shown ? (
        <Katex latex={phasorLatex(value)} className={value.status === 'relative' ? 'value-relative' : undefined} />
      ) : (
        <span className="value-unknown">?</span>
      )}
    </div>
  );
}

/** An E series of standard values. */
export type Series = keyof CircuitStandard;

const SERIES: Series[] = ['e12', 'e24', 'e96'];

/** What a Bode plot of a part shows: its voltage or its current over the frequency. */
export type BodeOutput = 'voltage' | 'current';

export function CircuitInspector({
  element,
  fields,
  result,
  onChange,
  onRename,
  onRemove,
  onClose,
  onBode,
  phasors,
  series,
  onSeriesChange,
  targets,
  found,
  onTarget,
  onUnknown,
  onUseFound,
}: {
  element: EditorElement;
  fields: Field[];
  result: ElementResult | undefined;
  onChange(change: Partial<EditorElement>): void;
  /** Renames the part; without it the name stays as it is. */
  onRename?(name: string): boolean;
  onRemove(): void;
  onClose(): void;
  /** Opens the Bode plot of this part's voltage or current; without it there is no button. */
  onBode?(output: BodeOutput): void;
  /** The circuit has one AC frequency: its U and I are phasors, drawn under the results. */
  phasors?: boolean;
  /** The E series whose nearest standard value is shown for a given R, C or L. */
  series: Series;
  onSeriesChange(series: Series): void;
  /** Reverse solving: a target on the part, its blank values to solve for; Kirchhoff has none. */
  targets?: boolean;
  /** The value reverse solving found, when it is one of this part's. */
  found?: Found | null;
  /** Sets the part's target, or clears it; any other target is cleared with it. */
  onTarget?(target: Target | undefined): void;
  /** Marks a field to solve for, or clears the mark; any other mark is cleared with it. */
  onUnknown?(key: string | undefined): void;
  /** Writes the found value into its field and clears the target and the unknown. */
  onUseFound?(): void;
}) {
  const { t, language } = useT();
  const [bodeOutput, setBodeOutput] = useState<BodeOutput>('voltage');
  const parameters = element as unknown as Record<string, string | undefined>;
  const several = (result?.harmonics?.length ?? 0) > 0;
  const own = phasors && result ? partPhasors(result) : [];
  return (
    <div className="inspector">
      <InspectorHead id={element.id} kind={t(KIND_LABELS[element.kind])} onRemove={onRemove} onClose={onClose} />
      {onRename && element.kind !== 'wire' && <NameField key={element.id} id={element.id} onRename={onRename} />}

      {/* A mode with ideal wires only still offers the material when one is set, to take it off. */}
      {element.kind === 'wire' && (fields.length > 0 || element.material) && (
        <SelectField
          label={t('field.material')}
          value={element.material ?? ''}
          options={[{ value: '', label: t('circuit.ideal') }, ...MATERIALS.map((material) => ({ value: material.id, label: t(material.label) }))]}
          onChange={(material) => onChange({ material: material || undefined })}
        />
      )}

      {fields.map((field) => {
        const marked = element.unknown === field.key;
        // A blank value that reverse solving could find may be marked as the one to find.
        const solvable = targets && onUnknown && reverseParameter(element, field.key) && (marked || !parameters[field.key]?.trim());
        return (
          <div key={field.key} className={marked ? 'inspector-field unknown' : 'inspector-field'}>
            <TextField
              label={t(field.label)}
              value={parameters[field.key] ?? ''}
              placeholder={marked ? '?' : field.placeholder.replace('{,}', language === 'de' ? '{,}' : '.')}
              symbols
              onChange={(text) => onChange({ [field.key]: text })}
            />
            {solvable && (
              <label className="field field-check solve-for" title={t('target.solveFor.hint')}>
                <input type="checkbox" checked={marked} onChange={(event) => onUnknown(event.target.checked ? field.key : undefined)} />
                <span>{t('target.solveFor')}</span>
              </label>
            )}
          </div>
        );
      })}

      {targets && onTarget && TARGET_QUANTITIES[element.kind] && (
        <TargetRow quantities={TARGET_QUANTITIES[element.kind]!} target={element.target} onTarget={onTarget} />
      )}

      {found && found.element === element.id && found.value.result && (
        <div className="result-line result-found">
          <span className="result-line-label">
            {t(fields.find((f) => f.key === found.key)?.label ?? 'target.found')} ({t('target.found')})
          </span>
          <Katex latex={found.value.result} />
          {onUseFound && (
            <button className="form-chip" title={t('target.use.hint')} onClick={onUseFound}>
              {t('target.use')}
            </button>
          )}
        </div>
      )}

      {onBode && (
        <div className="inspector-bode">
          <SelectField<BodeOutput>
            label={t('bode.output')}
            value={bodeOutput}
            options={[
              { value: 'voltage', label: t('result.voltage') },
              { value: 'current', label: t('result.current') },
            ]}
            onChange={setBodeOutput}
          />
          <button className="copy-btn" onClick={() => onBode(bodeOutput)}>
            {t('bode.title')}
          </button>
        </div>
      )}

      {result && (
        <div className="inspector-results">
          {/* Over several frequencies, the rows below are the totals and each frequency follows. */}
          {several && <div className="result-heading">{t('result.total')}</div>}
          <ResultRow label={t('result.voltage')} value={result.voltage} />
          <ResultRow label={t('result.current')} value={result.current} />
          <ResultRow label={t('result.power')} value={result.power} />
          {result.reactive && <ResultRow label={t('result.reactive')} value={result.reactive} />}
          {result.apparent && <ResultRow label={t('result.apparent')} value={result.apparent} />}
          {result.impedance && <ResultRow label={t('result.impedance')} value={result.impedance} />}
          {result.resistance && <ResultRow label={t('result.resistance')} value={result.resistance} />}
          {result.standard && <StandardRow standard={result.standard} series={series} onSeriesChange={onSeriesChange} />}
          {result.harmonics?.map((harmonic, k) => (
            <div className="result-harmonic" key={k}>
              <div className="result-heading">
                {isDc(harmonic.frequency) ? (
                  t('result.dc')
                ) : (
                  <>
                    {t('result.frequency')} <Katex latex={`f = ${harmonic.frequency.result ?? '?'}`} />
                  </>
                )}
              </div>
              <ResultRow label={t('result.voltage')} value={harmonic.voltage} />
              <ResultRow label={t('result.current')} value={harmonic.current} />
              <ResultRow label={t('result.power')} value={harmonic.power} />
              {harmonic.reactive && <ResultRow label={t('result.reactive')} value={harmonic.reactive} />}
            </div>
          ))}
          {own.length > 0 && (
            <div className="inspector-phasors">
              <div className="result-heading">{t('phasor.title')}</div>
              <PhasorDiagram phasors={own} height={180} />
            </div>
          )}
          {result.notes.map((note) => (
            <div className="inspector-note" key={note}>
              {note}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** What a target's value looks like, per quantity. */
const TARGET_PLACEHOLDER: Record<Target['quantity'], string> = { voltage: '5V', current: '10mA', power: '1W' };

/** A part's target: which of its U, I and P, and the value it is to reach. */
function TargetRow({ quantities, target, onTarget }: { quantities: Target['quantity'][]; target: Target | undefined; onTarget(target: Target | undefined): void }) {
  const { t } = useT();
  return (
    <div className="inspector-target">
      <SelectField<Target['quantity'] | ''>
        label={t('target.title')}
        value={target?.quantity ?? ''}
        options={[{ value: '', label: t('target.none') }, ...quantities.map((q) => ({ value: q, label: t(`result.${q}`) }))]}
        onChange={(quantity) => onTarget(quantity ? { quantity, value: target?.value ?? '' } : undefined)}
      />
      {target && (
        <TextField
          label={t('target.value')}
          value={target.value}
          placeholder={TARGET_PLACEHOLDER[target.quantity]}
          symbols
          onChange={(value) => onTarget({ ...target, value })}
        />
      )}
    </div>
  );
}

/** Whether a harmonic's frequency is 0 Hz, the DC part. */
const isDc = (frequency: CircuitValue) => frequency.value !== null && Number(frequency.value) === 0;

/** The nearest standard value of the chosen series and its deviation: "E24 4,7 kΩ (−2,1 %)". */
function StandardRow({ standard, series, onSeriesChange }: { standard: CircuitStandard; series: Series; onSeriesChange(series: Series): void }) {
  const { t } = useT();
  const { value, deviation } = standard[series];
  const sign = deviation.value !== null && Number(deviation.value) > 0 ? '+' : '';
  return (
    <div className="result-line result-standard">
      <span className="result-line-label">
        {t('result.standard')}{' '}
        <select aria-label={t('result.series')} title={t('result.series')} value={series} onChange={(event) => onSeriesChange(event.target.value as Series)}>
          {SERIES.map((s) => (
            <option key={s} value={s}>
              {s.toUpperCase()}
            </option>
          ))}
        </select>
      </span>
      <Katex latex={`${value.result}\\;(${sign}${deviation.result})`} />
    </div>
  );
}

function ResultRow({ label, value }: { label: string; value: CircuitValue }) {
  const { t } = useT();
  return (
    <div className="result-line">
      <span className="result-line-label">{label}</span>
      {value.status === 'known' && value.result !== null ? (
        <Katex latex={phasorLatex(value)} />
      ) : (
        <span className={value.status === 'relative' ? 'value-relative' : 'value-unknown'}>
          {value.text ?? t('result.unknown')}
        </span>
      )}
    </div>
  );
}

