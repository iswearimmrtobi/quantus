import { useMemo, useState, type ReactNode } from 'react';
import type { CircuitValue } from '../api';
import { Katex } from '../components/Katex';
import { useT } from '../i18n';
import { SchematicEditor, type EditorChrome } from '../schematic/Editor';
import { pointKey, type Rect } from '../schematic/geometry';
import type { CanvasLabel } from '../schematic/labels';
import type { Frame } from '../schematic/frames';
import { plainOf } from '../schematic/plain';
import type { Face } from '../schematic/taps';
import { CircuitInspector, circuitKit, GivenValue, type BodeOutput, type Series, LabelText, nodePlace, partPlace, plainGiven, plainValue, Value, type ElementResult, type Place } from './kit';
import { body, FIELDS, givenValues, QUANTITIES, TARGET_SYMBOL, withFound, withTarget, withUnknown, type EditorElement, type EditorKind, type Field, type Found, type Point, type Shown } from './model';

/** A label a mode adds to the canvas; it is laid out with the part labels and kept clear of them. */
export interface ExtraLabel extends Place {
  id: string;
  className?: string;
  content: ReactNode;
}

/**
 * The schematic editor of Electronics and Kirchhoff. It draws and edits the parts; what is
 * computed from them comes in from the mode that uses it, as do the parts it offers and anything
 * it draws on top.
 */
interface Props {
  elements: EditorElement[];
  onChange(next: EditorElement[]): void;
  /** The kinds of part the palette offers, in order. */
  palette?: EditorKind[];
  /** The inspector's fields per kind; a wire without fields is ideal and has no material choice either. */
  fields?: Record<EditorKind, Field[]>;
  /** U, I, P and R per part, shown on the canvas and in the inspector. */
  results?: ElementResult[];
  /** The potentials, each at one point of its node; `several` when it is an RMS total over several frequencies. */
  voltages?: { point: Point; voltage: CircuitValue; several?: boolean }[];
  /** Why there are no results; shown as an error under the canvas. */
  failure?: string | null;
  /** A hint under the canvas when there is no failure. */
  note?: string | null;
  /** SVG drawn over the parts, in drawing coordinates. */
  overlay?: ReactNode;
  /** More labels, after the part labels and before the potentials. */
  labels?: ExtraLabel[];
  /** Places the labels must keep clear of, besides the parts, such as what `overlay` draws. */
  reserved?: Rect[];
  /** Parts drawn emphasised, as those of the loop under the pointer. */
  highlight?: string[];
  /**
   * Another drawing shown in place of `elements` for as long as it is set, such as the network
   * after a merge of resistors. It is only looked at: nothing on the canvas can be edited then.
   */
  preview?: EditorElement[];
  /** Shown under the canvas, between the palette and the inspector. */
  below?: ReactNode;
  /** Which results the parts show on the canvas. */
  shown: Shown;
  onShownChange(next: Shown): void;
  /** Extra controls for the palette column (load and save). */
  toolbar?: ReactNode;
  /** Changed to show the whole drawing, as after a file was loaded; it is also shown on opening. */
  fitKey?: number;
  /** The editor's controls to leave out; `shown` is the U I P R switch over the canvas. */
  hide?: EditorChrome & { shown?: boolean };
  /** The whole drawing always shown, at the canvas's width (a figure on a page). */
  fitted?: boolean;
  /** Fitted until zoomed: shown whole whenever the drawing or its labels move, until the user zooms or moves it. */
  follow?: boolean;
  /** Nothing can be changed. */
  readOnly?: boolean;
  /**
   * Pen input and the ink tool (on by default); a host such as Quantus Learning may turn it off.
   * A read-only editor and a preview take no ink either way.
   */
  ink?: boolean;
  /** Component frames around groups of parts. */
  frames?: Frame[];
  /** Changes the frames; without it they can only be looked at. */
  onFramesChange?(next: Frame[]): void;
  /** The labels a frame may have, chosen from a list instead of typed. */
  frameLabels?: string[];
  /** Read-only: a part tapped (not a wire). */
  onTapPart?(element: EditorElement): void;
  /** Read-only: a wire tapped, at the point of it nearest the tap. */
  onTapWire?(wire: EditorElement, at: Point): void;
  /** Read-only: the area of a mesh tapped. */
  onTapFace?(face: Face): void;
  /** Read-only: a point where terminals or wires meet tapped. */
  onTapNode?(at: Point): void;
  /** Read-only: a component frame tapped on its label. */
  onTapFrame?(frame: Frame): void;
  /** The name a part is shown with instead of its id (LaTeX, such as `R_i`); null for its id. */
  partName?(element: EditorElement): string | null;
  /** Opens the Bode plot of a passive part; offered in its inspector when the circuit has an AC source. */
  onBode?(element: string, output: BodeOutput): void;
  /** The circuit has one AC frequency, so a part's inspector draws its U and I as phasors. */
  phasors?: boolean;
  /** The ids of the chosen parts, whenever they change. */
  onSelectionChange?(selection: string[]): void;
  /** Reverse solving: targets and values to solve for in the inspector and on the canvas (Electronics; not Kirchhoff). */
  targets?: boolean;
  /** The value reverse solving found. */
  found?: Found | null;
}

/** The parts a Bode plot can look at: two terminals and no source. */
const PASSIVE = new Set<EditorKind>(['resistor', 'capacitor', 'inductor', 'impedance', 'wire']);

export const PALETTE: EditorKind[] = ['voltageSource', 'currentSource', 'acVoltageSource', 'acCurrentSource', 'resistor', 'capacitor', 'inductor', 'impedance', 'potentiometer', 'powerLoad', 'wire', 'ground'];

export function CircuitEditor({
  elements,
  onChange,
  palette = PALETTE,
  fields = FIELDS,
  results: resultList,
  voltages,
  failure,
  note,
  overlay,
  labels: extraLabels,
  reserved,
  highlight,
  preview,
  below,
  shown,
  onShownChange,
  toolbar,
  fitKey,
  hide,
  fitted,
  follow,
  readOnly,
  ink = true,
  frames,
  onFramesChange,
  frameLabels,
  onTapPart,
  onTapWire,
  onTapFace,
  onTapNode,
  onTapFrame,
  partName,
  onBode,
  phasors,
  onSelectionChange,
  targets = true,
  found,
}: Props) {
  const { t } = useT();
  const rms = t('result.rms');
  const kit = useMemo(() => {
    const all = circuitKit(palette, { targets });
    return ink ? all : { ...all, ink: undefined };
  }, [palette, ink, targets]);
  const results = useMemo(() => new Map(resultList?.map((e) => [e.id, e])), [resultList]);
  // Kept while the editor is open, for every part's inspector.
  const [series, setSeries] = useState<Series>('e24');

  /**
   * Part labels first, in drawing order, then the mode's own, then the node voltages, which give
   * way to them. A preview shows its parts' labels only.
   */
  const labels = useMemo(() => {
    const list: CanvasLabel[] = [];
    for (const element of preview ?? elements) {
      const place = partPlace(element);
      if (!place) continue;
      const result = results.get(element.id);
      // Over several frequencies, U and I are RMS totals; P, Q and S are sums and keep their names.
      const several = (result?.harmonics?.length ?? 0) > 0;
      const values = result
        ? QUANTITIES.flatMap(({ key, symbol }) =>
            (shown[key] || element.shownAlso?.includes(key)) && result[key]
              ? [{ symbol, value: result[key]!, rms: several && (key === 'voltage' || key === 'current') ? rms : undefined }]
              : [],
          )
        : [];
      // What was typed comes first, then what was computed from it.
      const given = shown.given ? givenValues(element, fields[element.kind]) : [];
      // A target and the value found for it show whatever the switch says: they are the point of reverse solving.
      const marked: { symbol: string; latex: string; mark: { kind: 'target' | 'found'; text: string } }[] = [];
      if (targets && element.target?.value.trim()) {
        marked.push({ symbol: TARGET_SYMBOL[element.target.quantity], latex: element.target.value.trim(), mark: { kind: 'target', text: t('target.mark') } });
      }
      const foundField = targets && found?.element === element.id && found.value.result ? fields[element.kind].find((f) => f.key === found.key) : undefined;
      if (foundField) marked.push({ symbol: foundField.symbol, latex: found!.value.result!, mark: { kind: 'found', text: t('target.found') } });
      const name = partName?.(element) ?? null;
      const content = (
        <>
          <span className="part-id">{name ? <Katex latex={name} /> : element.id}</span>
          {given.map(({ symbol, latex }) => (
            <GivenValue key={`given-${symbol}`} symbol={symbol} latex={latex} />
          ))}
          {marked.map(({ symbol, latex, mark }) => (
            <GivenValue key={`${mark.kind}-${symbol}`} symbol={symbol} latex={latex} mark={mark} />
          ))}
          {values.map(({ symbol, value, rms }) => (
            <Value key={symbol} label={symbol} value={value} rms={rms} />
          ))}
        </>
      );
      const lines = [
        ...given.map(({ symbol, latex }) => plainGiven(symbol, latex)),
        ...marked.map(({ symbol, latex, mark }) => plainGiven(symbol, latex, mark.text)),
        ...values.map(({ symbol, value, rms }) => plainValue(symbol, value, rms)),
      ];
      const svg = <LabelText id={name ? plainOf(name) : element.id} lines={lines} />;
      list.push({ ...place, id: element.id, className: 'part-label', content, svg, leaderFrom: body(element) });
    }
    if (preview) return list;
    for (const extra of extraLabels ?? []) list.push({ ...extra, className: extra.className ?? '' });
    for (const { point, voltage, several } of voltages ?? []) {
      const sub = several ? rms : undefined;
      const svg = <LabelText lines={[plainValue('φ', voltage, sub)]} />;
      list.push({ ...nodePlace(point), id: `node-${pointKey(point)}`, className: 'node-label', content: <Value label="φ" value={voltage} rms={sub} />, svg });
    }
    return list;
  }, [elements, preview, results, shown, fields, extraLabels, voltages, partName, rms, targets, found, t]);

  const highlighted = useMemo(() => new Set(highlight), [highlight]);
  const hasAc = elements.some((e) => e.kind === 'acVoltageSource' || e.kind === 'acCurrentSource');

  return (
    <SchematicEditor
      kit={kit}
      elements={elements}
      onChange={onChange}
      labels={labels}
      reserved={reserved}
      overlay={overlay}
      preview={preview}
      partClass={(element) => (highlighted.has(element.id) ? 'highlighted' : undefined)}
      hint={t('circuit.hint')}
      paletteExtras={toolbar}
      emptyCanvas={t('circuit.empty')}
      status={{ note: failure ?? note, error: Boolean(failure) }}
      hide={hide}
      fitted={fitted}
      follow={follow}
      readOnly={readOnly}
      frames={frames}
      onFramesChange={onFramesChange}
      frameLabels={frameLabels}
      onSelectionChange={onSelectionChange}
      taps={{ part: onTapPart, wire: onTapWire, face: onTapFace, node: onTapNode, frame: onTapFrame }}
      stageExtras={
        !hide?.shown && (
          <div className="segmented circuit-shown" role="group" aria-label={t('circuit.show')} title={t('circuit.show')}>
            {QUANTITIES.map((quantity) => (
              <button
                key={quantity.key}
                className={shown[quantity.key] ? 'segment active' : 'segment'}
                aria-pressed={shown[quantity.key]}
                title={t(quantity.label)}
                onClick={() => onShownChange({ ...shown, [quantity.key]: !shown[quantity.key] })}
              >
                {quantity.symbol}
              </button>
            ))}
            <button
              className={shown.given ? 'segment active' : 'segment'}
              aria-pressed={shown.given}
              title={t('circuit.given.hint')}
              onClick={() => onShownChange({ ...shown, given: !shown.given })}
            >
              {t('circuit.given')}
            </button>
          </div>
        )
      }
      below={below}
      fitKey={fitKey}
      inspector={(element, actions) => (
        <CircuitInspector
          element={element}
          fields={fields[element.kind]}
          result={results.get(element.id)}
          onChange={actions.update}
          onRename={actions.rename}
          onRemove={actions.remove}
          onClose={actions.close}
          phasors={phasors}
          series={series}
          onSeriesChange={setSeries}
          onBode={onBode && hasAc && PASSIVE.has(element.kind) ? (output) => onBode(element.id, output) : undefined}
          targets={targets}
          found={found}
          // Typing a target's value is one entry of the history, as typing into a field is.
          onTarget={(target) => actions.change(withTarget(elements, element.id, target), `target:${element.id}`)}
          onUnknown={(key) => actions.change(withUnknown(elements, element.id, key))}
          onUseFound={found ? () => actions.change(withFound(elements, found)) : undefined}
        />
      )}
    />
  );
}
