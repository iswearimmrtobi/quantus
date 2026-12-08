/**
 * Which tool a pointer event comes from, as the editors route it (design/ink.md §1.3): a pen's tip,
 * its eraser end, a finger or the mouse.
 *
 * Most webviews report a pen as `pointerType` `pen`, with the eraser end as `buttons & 32`
 * (`button` 5 on its press). WebKitGTK reports a stylus as a mouse and has no eraser, so on Linux
 * the shell watches GTK's events and sets `window.__quantusPointerTool` to the tool GTK names
 * (`desktop/src-tauri/src/pen.rs`); a "mouse" event is then the pen or the eraser it says.
 */

export type PointerTool = 'pen' | 'eraser' | 'touch' | 'mouse';

declare global {
  interface Window {
    /** Set by the Linux shell: the tool of the pointer GTK saw last, `pen`, `eraser` or `mouse`. */
    __quantusPointerTool?: string;
  }
}

/** What `pointerTool` reads of an event. */
export interface PointerFacts {
  pointerType: string;
  button: number;
  buttons: number;
}

/** The tool of `event`; `shell` is what the Linux shell says the mouse pointer is (none elsewhere). */
export function pointerTool(event: PointerFacts, shell: string | undefined = typeof window === 'undefined' ? undefined : window.__quantusPointerTool): PointerTool {
  if (event.pointerType === 'pen') return event.button === 5 || event.buttons & 32 ? 'eraser' : 'pen';
  if (event.pointerType === 'touch') return 'touch';
  return shell === 'pen' || shell === 'eraser' ? shell : 'mouse';
}

/** Whether `event` comes from a pen, either end. */
export const isPen = (event: PointerFacts, shell?: string) => {
  const tool = pointerTool(event, shell);
  return tool === 'pen' || tool === 'eraser';
};
