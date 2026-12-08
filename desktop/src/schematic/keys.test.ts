import type { KeyboardEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { editorKeys, runKey, type KeyActions } from './keys';

const actions = (change: Partial<KeyActions> = {}): KeyActions => ({
  removeSelection: vi.fn(),
  rotateSelection: vi.fn(),
  escape: vi.fn(() => true),
  fit: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn(),
  copy: vi.fn(() => true),
  paste: vi.fn(),
  duplicate: vi.fn(),
  nudge: vi.fn(),
  view: { zoomBy: vi.fn() } as unknown as KeyActions['view'],
  ...change,
});

const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault: vi.fn(), ...mods }) as unknown as KeyboardEvent;

describe('editor keys', () => {
  it('has D for the ink tool only where there is one', () => {
    expect(editorKeys(actions()).some((b) => b.hint === 'schematic.ink.key')).toBe(false);
    const inkTool = vi.fn();
    const bindings = editorKeys(actions({ inkTool }));
    expect(runKey(bindings, key('d'))).toBe(true);
    expect(inkTool).toHaveBeenCalledOnce();
  });

  it('leaves Ctrl+D to duplicating', () => {
    const inkTool = vi.fn();
    const duplicate = vi.fn();
    runKey(editorKeys(actions({ inkTool, duplicate })), key('d', { ctrlKey: true }));
    expect(inkTool).not.toHaveBeenCalled();
    expect(duplicate).toHaveBeenCalledOnce();
  });
});
