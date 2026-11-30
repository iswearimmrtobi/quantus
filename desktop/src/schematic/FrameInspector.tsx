import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import type { Frame } from './frames';
import { InspectorHead, TextField } from './inspector';

/** The names of a frame's terminals as typed: comma-separated, in order; an empty one is unnamed. */
export const namesText = (frame: Frame) => frame.terminals.map((t) => t.name ?? '').join(', ');

/** `frame`'s terminals named after `text`, in order; the ones left over are unnamed. */
export function withNames(frame: Frame, text: string): Frame {
  const names = text.split(',').map((name) => name.trim());
  return { ...frame, terminals: frame.terminals.map(({ name: _old, ...terminal }, k) => (names[k] ? { ...terminal, name: names[k] } : terminal)) };
}

/** A frame's values beside it: its label, closed or open, the names of its terminals. */
export function FrameInspector({ frame, onChange, onRemove, onClose }: { frame: Frame; onChange(next: Frame): void; onRemove(): void; onClose(): void }) {
  const { t } = useT();
  // The names stay as typed while they are typed, commas and spaces included.
  const [names, setNames] = useState(() => namesText(frame));
  useEffect(() => setNames(namesText(frame)), [frame.id]);
  return (
    <>
      <InspectorHead id={frame.id} kind={t('schematic.frame')} onRemove={onRemove} onClose={onClose} />
      <TextField label={t('schematic.frame.label')} value={frame.label} onChange={(label) => onChange({ ...frame, label })} />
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
