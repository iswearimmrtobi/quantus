import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, type CircuitResponse, type Settings, type SweepResponse } from '../api';
import { foundOf, hasUnfinishedSource, numberNodes, reverseOf, toRequest, type EditorElement, type Shown } from '../circuit/model';
import { circuitPhasors, oneHarmonic } from '../circuit/phasors';
import { useT } from '../i18n';
import { CircuitEditor } from '../circuit/CircuitEditor';
import type { BodeOutput } from '../circuit/kit';
import { SelectField, TextField } from '../schematic/inspector';
import { BodePlot } from './BodePlot';
import { PhasorDiagram } from './PhasorDiagram';
import { Katex } from './Katex';
import type { Frame } from '../schematic/frames';

interface Props {
  elements: EditorElement[];
  onChange(next: EditorElement[]): void;
  /** The solver reads the stored settings; these are watched so a change shows at once. */
  settings: Settings;
  shown: Shown;
  onShownChange(next: Shown): void;
  toolbar?: ReactNode;
  /** Changed to show the whole drawing, as after a file was loaded. */
  fitKey?: number;
  /** Component frames around groups of parts. */
  frames?: Frame[];
  onFramesChange?(next: Frame[]): void;
}

/** What the Bode panel shows: the voltage or current of a part over the frequency, driven by an AC source. */
interface Bode {
  element: string;
  output: BodeOutput;
  input: string;
}

/** Points per decade of the Bode curve. */
const PER_DECADE = 50;
/** The wait after a change before the circuit is swept again; longer than a solve, which is cheaper. */
const SWEEP_DELAY = 200;

/** The electronics mode: the circuit editor with the node-voltage solver behind it. */
export function ElectronicsView({ elements, onChange, settings, shown, onShownChange, toolbar, fitKey, frames, onFramesChange }: Props) {
  const { t } = useT();
  const [response, setResponse] = useState<CircuitResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const nodes = useMemo(() => numberNodes(elements), [elements]);
  const plain = useMemo(() => toRequest(elements, nodes), [elements, nodes]);
  // A source drawn with the pen whose kind is not drawn yet: nothing is worked out until it is.
  const unfinished = useMemo(() => hasUnfinishedSource(elements), [elements]);
  // A target asks the engine to find the unknown; when there is none to find, the note says why.
  const reverse = useMemo(() => reverseOf(elements), [elements]);
  const request = useMemo(() => (reverse && 'request' in reverse ? { ...plain, reverse: reverse.request } : plain), [plain, reverse]);
  const found = useMemo(() => foundOf(elements, response?.reverse), [elements, response]);

  // Every change recalculates, and so does a changed language, precision or output setting; the
  // engine runs in the app, so a short debounce is enough to keep dragging smooth. A slow answer
  // to an older circuit must not overwrite a newer one.
  const { language, precision, exactRoots, letterProducts, extraUnitLetters, mode } = settings;
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      if (request.elements.length === 0 || unfinished) {
        setResponse(null);
        setFailure(null);
        return;
      }
      api.solveCircuit(request).then(
        (solved) => {
          if (!current) return;
          setResponse(solved);
          setFailure(null);
        },
        (error) => {
          if (!current) return;
          setResponse(null);
          setFailure(error instanceof ApiError ? error.message : String(error));
        },
      );
    }, 60);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [request, unfinished, language, precision, exactRoots, letterProducts, extraUnitLetters, mode]);

  const voltages = useMemo(
    () =>
      response?.nodes.flatMap(({ id, voltage, harmonics }) => {
        const point = nodes.pointOf.get(id);
        return point ? [{ point, voltage, several: (harmonics?.length ?? 0) > 0 }] : [];
      }),
    [response, nodes],
  );

  // The Bode panel: open for one part until it is closed, or the part or every AC source is gone.
  const [bode, setBode] = useState<Bode | null>(null);
  const [from, setFrom] = useState('1Hz');
  const [to, setTo] = useState('1MHz');
  const [sweep, setSweep] = useState<SweepResponse | null>(null);
  const [sweepFailure, setSweepFailure] = useState<string | null>(null);
  const acSources = useMemo(() => elements.filter((e) => e.kind === 'acVoltageSource' || e.kind === 'acCurrentSource').map((e) => e.id), [elements]);
  // An input that was removed or renamed gives way to the first AC source left.
  const shownBode = bode && elements.some((e) => e.id === bode.element) && acSources.length > 0 ? { ...bode, input: acSources.includes(bode.input) ? bode.input : acSources[0] } : null;
  const bodeKey = shownBode && JSON.stringify(shownBode);

  useEffect(() => {
    if (!bodeKey) {
      setSweep(null);
      setSweepFailure(null);
      return;
    }
    const { element, output, input }: Bode = JSON.parse(bodeKey);
    let current = true;
    const timer = window.setTimeout(() => {
      api.sweepCircuit({ circuit: request, input, output: { kind: output, element }, from, to, perDecade: PER_DECADE }).then(
        (swept) => {
          if (!current) return;
          setSweep(swept);
          setSweepFailure(null);
        },
        (error) => {
          if (!current) return;
          setSweep(null);
          setSweepFailure(error instanceof ApiError ? error.message : String(error));
        },
      );
    }, SWEEP_DELAY);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [bodeKey, request, from, to, language, precision, exactRoots, letterProducts, extraUnitLetters, mode]);

  const bodePanel = shownBode && (
    <section className="bode-panel" aria-label={t('bode.title')}>
      <div className="bode-head">
        <span className="bode-heading">
          {t('bode.title')} <Katex latex={`${shownBode.output === 'voltage' ? 'U' : 'I'}_{\\text{${shownBode.element}}}`} />
        </span>
        {acSources.length > 1 && (
          <SelectField
            label={t('bode.input')}
            value={shownBode.input}
            options={acSources.map((id) => ({ value: id, label: id }))}
            onChange={(input) => setBode({ ...shownBode, input })}
          />
        )}
        <TextField label={t('bode.from')} value={from} onChange={setFrom} />
        <TextField label={t('bode.to')} value={to} onChange={setTo} />
        <button className="inspector-close" title={t('circuit.close')} aria-label={t('circuit.close')} onClick={() => setBode(null)}>
          ✕
        </button>
      </div>
      {sweepFailure ? <div className="bode-failure">{sweepFailure}</div> : sweep && <BodePlot sweep={sweep} />}
    </section>
  );

  // The phasor diagram of the whole circuit: the U of every part, or of the chosen ones when there
  // are several (one chosen part has its own diagram in its inspector). Only with one AC frequency.
  const [phasorsOpen, setPhasorsOpen] = useState(false);
  const [chained, setChained] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const phasorsShown = oneHarmonic(response);
  const phasors = useMemo(
    () => (phasorsShown && response ? circuitPhasors(elements, response.elements, selection.length > 1 ? selection : []) : []),
    [phasorsShown, response, elements, selection],
  );

  const phasorPanel = phasorsOpen && phasorsShown && (
    <section className="bode-panel phasor-panel" aria-label={t('phasor.title')}>
      <div className="bode-head">
        <span className="bode-heading" title={t('phasor.hint')}>
          {t('phasor.title')}
        </span>
        <label className="field field-check" title={t('phasor.chainHint')}>
          <input type="checkbox" checked={chained} onChange={(event) => setChained(event.target.checked)} />
          <span>{t('phasor.chain')}</span>
        </label>
        <button className="inspector-close" title={t('circuit.close')} aria-label={t('circuit.close')} onClick={() => setPhasorsOpen(false)}>
          ✕
        </button>
      </div>
      <PhasorDiagram phasors={phasors} chained={chained} />
    </section>
  );

  const ungrounded = elements.length > 0 && !nodes.grounded && nodes.byPoint.size > 0;
  return (
    <CircuitEditor
      elements={elements}
      onChange={onChange}
      results={response?.elements}
      voltages={voltages}
      failure={unfinished ? t('ink.unfinishedSource') : failure}
      note={reverse && 'reason' in reverse ? t(reverse.reason) : ungrounded ? t('circuit.noGround') : null}
      found={found}
      shown={shown}
      onShownChange={onShownChange}
      toolbar={
        <>
          {toolbar}
          {phasorsShown && (
            <button
              className={phasorsOpen ? 'form-chip phasor-toggle active' : 'form-chip phasor-toggle'}
              aria-pressed={phasorsOpen}
              title={t('phasor.hint')}
              onClick={() => setPhasorsOpen(!phasorsOpen)}
            >
              {t('phasor.title')}
            </button>
          )}
        </>
      }
      fitKey={fitKey}
      frames={frames}
      onFramesChange={onFramesChange}
      onBode={(element, output) => setBode({ element, output, input: bode?.input ?? acSources[0] })}
      below={
        <>
          {phasorPanel}
          {bodePanel}
        </>
      }
      onSelectionChange={setSelection}
      phasors={oneHarmonic(response)}
    />
  );
}
