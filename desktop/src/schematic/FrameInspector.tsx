import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import type { Frame } from './frames';
import { InspectorHead, SelectField, TextField } from './inspector';

/** The names of a frame's terminals as typed: comma-separated, in order; an empty one is unnamed. */
export const namesText = (frame: Frame) => frame.terminals.map((t) => t.name ?? '').join(', ');

/** `frame`'s terminals named after `text`, in order; the ones left over are unnamed. */
export function withNames(frame: Frame, text: string): Frame {
  const names = text.split(',').map((name) => name.trim());
  return { ...frame, terminals: frame.terminals.map(({ name: _old, ...terminal }, k) => (names[k] ? { ...terminal, name: names[k] } : terminal)) };
}

/**
 * The labels to choose from for a frame labelled `current`: `labels`, after the current one where
 * it is not among them (so the choice shows it), or after an empty one to choose from.
 */
export function labelOptions(labels: string[], current: string): string[] {
  return labels.includes(current) ? labels : [current, ...labels];
}

/**
 * A frame's values beside it: its label, closed or open, the names of its terminals. With `labels`
 * the label is chosen from them instead of typed.
 */
export function FrameInspector({
  frame,
  labels,
  onChange,
  onRemove,
  onClose,
}: {
  frame: Frame;
  labels?: string[];
  onChange(next: Frame): void;
  onRemove(): void;
  onClose(): void;
}) {
  const { t } = useT();
  // The names stay as typed while they are typed, commas and spaces included.
  const [names, setNames] = useState(() => namesText(frame));
  useEffect(() => setNames(namesText(frame)), [frame.id]);
  return (
    <>
      <InspectorHead id={frame.id} kind={t('schematic.frame')} onRemove={onRemove} onClose={onClose} />
      {labels ? (
        <SelectField
          label={t('schematic.frame.label')}
          value={frame.label}
          options={labelOptions(labels, frame.label).map((label) => ({ value: label, label: label || t('schematic.frame.choose') }))}
          onChange={(label) => onChange({ ...frame, label })}
        />
      ) : (
        <TextField label={t('schematic.frame.label')} value={frame.label} onChange={(label) => onChange({ ...frame, label })} />
      )}
      <label className="field field-check">
        <input type="checkbox" checked={Boolean(frame.closed)} onChange={(event) => onChange({ ...frame, closed: event.target.checked || undefined })} />
        <span>{t('schematic.frame.closed')}</span>
      </label>
      {frame.terminals.length > 0 && (
        <TextField
          label={t('schematic.frame.terminals')}
          value={names}
          placeholder="A, B"
          onChange={(text) => {
            setNames(text);
            onChange(withNames(frame, text));
          }}
        />
      )}
    </>
  );
}
