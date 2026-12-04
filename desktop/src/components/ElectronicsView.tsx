import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, type CircuitResponse, type Settings } from '../api';
import { numberNodes, toRequest, type EditorElement, type Shown } from '../circuit/model';
import { useT } from '../i18n';
import { CircuitEditor } from '../circuit/CircuitEditor';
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

/** The electronics mode: the circuit editor with the node-voltage solver behind it. */
export function ElectronicsView({ elements, onChange, settings, shown, onShownChange, toolbar, fitKey, frames, onFramesChange }: Props) {
  const { t } = useT();
  const [response, setResponse] = useState<CircuitResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const nodes = useMemo(() => numberNodes(elements), [elements]);
  const request = useMemo(() => toRequest(elements, nodes), [elements, nodes]);

  // Every change recalculates, and so does a changed language, precision or output setting; the
  // engine runs in the app, so a short debounce is enough to keep dragging smooth. A slow answer
  // to an older circuit must not overwrite a newer one.
  const { language, precision, exactRoots, letterProducts, extraUnitLetters, mode } = settings;
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      if (request.elements.length === 0) {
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
  }, [request, language, precision, exactRoots, letterProducts, extraUnitLetters, mode]);

  const voltages = useMemo(
    () =>
      response?.nodes.flatMap(({ id, voltage, harmonics }) => {
        const point = nodes.pointOf.get(id);
        return point ? [{ point, voltage, several: (harmonics?.length ?? 0) > 0 }] : [];
      }),
    [response, nodes],
  );

  const ungrounded = elements.length > 0 && !nodes.grounded && nodes.byPoint.size > 0;
  return (
    <CircuitEditor
      elements={elements}
      onChange={onChange}
      results={response?.elements}
      voltages={voltages}
      failure={failure}
      note={ungrounded ? t('circuit.noGround') : null}
      shown={shown}
      onShownChange={onShownChange}
      toolbar={toolbar}
      fitKey={fitKey}
      frames={frames}
      onFramesChange={onFramesChange}
    />
  );
}
