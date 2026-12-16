import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useT, type TextKey } from '../i18n';
import { continues, InkBatch } from '../ink/batch';
import { isPen, pointerTool } from '../ink/device';
import { isScratch } from '../ink/scratch';
import type { Stroke } from '../ink/strokes';
import { useSchematicEditing } from './editing';
import { forgetTouches } from './gestures';
import { copyParts, pasteParts } from './clipboard';
import { same, useHistory } from './history';
import { ExportButtons } from './ExportButtons';
import { boundsOf, connectedPointsOf, freeSpot, GRID, junctionDotsOf, movedBy, wirePoints, type Placeable, type Point, type Rect } from './geometry';
import { InspectorPopover } from './inspector';
import { editorKeys, keyName, runKey } from './keys';
import type { InkGhost, PartKit } from './kit';
import { labelStyle, useLabelPlacements, useLabelSizes, type CanvasLabel } from './labels';
import { DragGhost, InkGhosts, JunctionDots, LeaderLines, PlacedPart, polylinePoints, WirePart } from './parts';
import { schematicPicture } from './picture';
import { scribbled, scribbledStrokes } from './scribble';
import { setCanvasShortcuts } from './shortcuts';
import { StatusBar } from './StatusBar';
import { crossingFrames, frameAround, frameLayouts, hiddenByFrames, renamed, renamedInFrames, type Frame } from './frames';
import { FrameInspector } from './FrameInspector';
import { FrameMarks } from './FrameMarks';
import { facesOf, sameTarget, tapTarget, type Face, type TapKind, type TapTarget } from './taps';
import { mergedWires } from './wiring';
import { isPointerLogKey, logEvent, LOGGED_EVENTS, togglePointerLog } from './pointerLog';
import { GridBackground, useCanvasSize, useCanvasView, useFitOnRequest, useFullscreen, viewTransform, ZoomControls, type Fullscreen } from './view';

/** What the inspector of the chosen part can do. */
export interface InspectorActions<E> {
  /** Changes some of the part's fields. */
  update(change: Partial<E>): void;
  /** Puts another part in its place. */
  replace(next: E): void;
  /** Changes the whole drawing, as one entry of the history (or of `group`'s). */
  change(next: E[], group?: string): void;
  /** Gives the part another name, with its frames following; false if the name is taken or no name. */
  rename(name: string): boolean;
  remove(): void;
  close(): void;
}

export interface SchematicEditorProps<E extends Placeable, K extends string, S> {
  kit: PartKit<E, K, S>;
  elements: E[];
  onChange(next: E[]): void;
  /** The labels on the canvas, for what is drawn (`preview` while there is one). */
  labels: CanvasLabel[];
  /** Places the labels must keep clear of, besides the parts, such as what `overlay` draws. */
  reserved?: Rect[];
  /** SVG drawn over the parts, in drawing coordinates. */
  overlay?: ReactNode;
  /**
   * Another drawing shown in place of `elements` for as long as it is set, such as the network
   * after a merge of resistors. It is only looked at: nothing on the canvas can be edited then.
   */
  preview?: E[];
  /** More classes of a part, such as `highlighted`, `error` or `critical`. */
  partClass?(element: E): string | undefined;
  /** The classes of a wire's line, such as the value it carries. */
  wireClass?(wire: E): string | undefined;
  /** What a part shows of the simulation. */
  partState?(element: E): S;
  /** A part pressed and let go without moving it, of those the kit says only tap (a switch). */
  onTap?(element: E): void;
  /** The mode's class on the editor, beside `schematic-editor`. */
  className?: string;
  /** How to draw a wire, in the palette column: from a terminal or a pin. */
  hint: ReactNode;
  /** More controls in the palette column, after the parts (load and save). */
  paletteExtras?: ReactNode;
  /** Controls in a bar above the canvas. */
  toolbar?: ReactNode;
  /** More over the canvas, in its top right corner. */
  stageExtras?: ReactNode;
  /** Shown in the middle of the canvas while it is empty. */
  emptyCanvas?: ReactNode;
  /** The bar under the canvas: figures, then a note or the errors. */
  status?: { corner?: ReactNode; note?: ReactNode; error?: boolean };
  /** Shown under the canvas and its bar. */
  below?: ReactNode;
  /** Changed to show the whole drawing, as after it was loaded, drawn or arranged anew. */
  fitKey?: number;
  /** The full-screen switch; the editor has its own without it. */
  fullscreen?: Fullscreen;
  /** The values of the chosen part. */
  inspector(element: E, actions: InspectorActions<E>): ReactNode;
  /** What of the editor's own controls to leave out, as for a figure on a page. */
  hide?: EditorChrome;
  /**
   * The whole drawing is always shown, fitted again whenever it or the canvas changes size; the
   * wheel scrolls the page then, not the drawing.
   */
  fitted?: boolean;
  /**
   * Fitted until zoomed: the whole drawing is shown, fitted again whenever it, its labels or the
   * canvas change, until the user zooms or moves it. "Fit" (or a new `fitKey`) shows it whole and
   * follows again. Unlike `fitted`, the wheel, pinch and drag still zoom and move it.
   */
  follow?: boolean;
  /** Nothing can be changed: no dragging, drawing, deleting or pasting, and no inspector. */
  readOnly?: boolean;
  /** Component frames around groups of parts, drawn with the drawing (not with a preview). */
  frames?: Frame[];
  /** Changes the frames; without it they can only be looked at. */
  onFramesChange?(next: Frame[]): void;
  /** The labels a frame may have, chosen from a list instead of typed; a new frame has none yet. */
  frameLabels?: string[];
  /**
   * Read-only, what a tap lands on, for each kind handled: the thing is highlighted while pressed
   * and counts when the pointer is let go over it.
   */
  taps?: Taps<E>;
  /** The ids of the chosen parts, whenever they change. */
  onSelectionChange?(selection: string[]): void;
}

/** What a read-only drawing does with a tap, per kind of thing tapped. */
export interface Taps<E> {
  part?(element: E): void;
  /** `at`: the point of the wire nearest the tap. */
  wire?(wire: E, at: Point): void;
  /** A point where pins or wires meet. */
  node?(at: Point): void;
  /** The area a mesh of the drawing encloses. */
  face?(face: Face): void;
  /** A component frame, tapped on its label. */
  frame?(frame: Frame): void;
}

/** How far from a thing a tap still hits it, screen px: by touch, a 44 px target. */
const TAP_RADIUS = { touch: 22, pointer: 8 };
/** What the pen's eraser end deletes. */
const ERASED: ReadonlySet<TapKind> = new Set(['part', 'wire']);
/** What a finger beside it grabs: a part or a wire. */
const GRABBED = ERASED;

/** The editor's controls that can be left out. */
export interface EditorChrome {
  /** The palette column with its parts, hints and keys. */
  palette?: boolean;
  /** The zoom buttons (with undo and redo) in the canvas's corner. */
  zoom?: boolean;
  /** The bar under the canvas. */
  status?: boolean;
}

/** How long after a pen was last seen a touch is still taken for the palm, ms. */
const PALM = 1000;
/** How long the editor's own message (`flash`) stays in the status bar, ms. */
const FLASH = 5000;
/** How long the ink read stays on the canvas, fading, ms (as `.ink-ghost`'s animation). */
const GHOST = 3000;

/** Whether a key is the undo key (`Ctrl+Z`), which drops a pending stroke instead of reading the batch. */
const undoKey = (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z';
/** Keys that only change others: pressed alone, they edit nothing. */
const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);

/** The space around a drawing shown whole, px. */
const FIT_MARGIN = 30;

/**
 * The schematic editor of every mode: the palette, the canvas that pans and zooms, the parts and
 * wires on the grid, choosing, moving, turning, deleting and wiring them, the labels laid out clear
 * of the drawing, the inspector beside the chosen part, the keys, full screen and the picture. What
 * the parts are comes from the mode's `kit`; what is computed from them, from the mode.
 */
export function SchematicEditor<E extends Placeable, K extends string, S>(props: SchematicEditorProps<E, K, S>) {
  const { kit, elements, onChange, labels, reserved, overlay, preview, partClass, wireClass, partState, onTap, fitKey = 0, hide = {}, fitted = false, follow = false, readOnly = false } = props;
  const { t } = useT();
  const canvas = useRef<SVGSVGElement>(null);
  const canvasView = useCanvasView(canvas, !fitted);
  const canvasSize = useCanvasSize(canvas, fitted || follow);
  const { view, toGrid } = canvasView;
  const history = useHistory(elements, onChange, fitKey);
  /** Whether this editor takes ink: its kit reads it, and the drawing can be changed. */
  const inkOn = !!kit.ink && !readOnly && !preview;
  /** Whether a drag is on, so that its changes make one entry of the history. */
  const dragging = useRef(false);

  /** The editor's own short message, such as what ink could not be read as. */
  const [flash, setFlash] = useState<{ key: TextKey; kind?: K } | null>(null);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH);
    return () => clearTimeout(timer);
  }, [flash]);
  /** The ink read lately, fading over what it became; each gone after `GHOST`. */
  const [ghosts, setGhosts] = useState<(InkGhost & { key: number })[]>([]);
  const ghostKey = useRef(0);
  const showGhosts = (fresh: InkGhost[], replaced: readonly Stroke[]) => {
    const keys = fresh.map(() => ++ghostKey.current);
    // Read again, the strokes of the read before are shown anew with what they became now.
    setGhosts((list) => [...list.filter((g) => !g.strokes.some((s) => replaced.includes(s))), ...fresh.map((g, i) => ({ ...g, key: keys[i] }))]);
    if (keys.length) setTimeout(() => setGhosts((list) => list.filter((g) => !keys.includes(g.key))), GHOST);
  };
  /**
   * Reads a batch of strokes into the drawing as one step of the history. Set anew each render, so
   * the batch's timer reads into the drawing as it is then.
   */
  const readInk = useRef((_: Stroke[]) => {});
  /**
   * The last batch read, the drawing before and after: strokes that go on drawing it (a part's
   * body after its lead) are read again with it into the drawing before, in place of its step,
   * while the drawing is still what it made and it made no part (a part read is settled).
   */
  const lastRead = useRef<{ strokes: Stroke[]; before: E[]; after: E[]; settled?: boolean } | null>(null);
  readInk.current = (strokes) => {
    const last = lastRead.current;
    const again = !!last && !last.settled && same(last.after, elements) && continues(last.strokes, strokes, view.zoom);
    const all = again ? [...last.strokes, ...strokes] : strokes;
    const before = again ? last.before : elements;
    const reading = kit.ink?.read(all, before, { zoom: view.zoom });
    if (!reading) return;
    lastRead.current = { strokes: all, before, after: reading.elements, settled: reading.settled };
    // A read that changed nothing made no step to take the place of.
    if (again && last.before !== last.after) history.amend(reading.elements);
    else if (reading.elements !== elements) history.change(reading.elements);
    // Names written to parts: their frames follow, beside the step, as with the inspector's rename.
    if (reading.renamed?.length && props.onFramesChange && props.frames)
      props.onFramesChange(reading.renamed.reduce((frames, { from, to }) => renamedInFrames(frames, from, to), props.frames));
    if (reading.flash) setFlash({ key: reading.flash, kind: reading.flashKind });
    showGhosts(reading.ghosts, all);
  };
  /** The strokes drawn since the last read, drawn as they are until the batch is read. */
  const [pending, setPending] = useState<readonly Stroke[]>([]);
  const [batch] = useState(() => new InkBatch({ flush: (strokes) => readInk.current(strokes), change: setPending }));
  /**
   * Asks for the batch to be read after the render of the event at hand, so that it reads into
   * what the event changed (a part moved, a key's edit) and not into the drawing before it.
   */
  const [flushes, setFlushes] = useState(0);
  const flushSoon = () => batch.pending.length && setFlushes((n) => n + 1);
  useLayoutEffect(() => {
    if (flushes) batch.flush();
  }, [flushes]);
  // A file loaded over pending strokes forgets them; leaving the editor (another mode) reads them.
  useEffect(() => {
    batch.clear();
    lastRead.current = null;
    setGhosts([]);
  }, [fitKey]);
  useEffect(() => () => batch.flush(), []);
  const editing = useSchematicEditing({
    elements,
    onChange: (next) => history.change(next, dragging.current ? 'pointer' : undefined),
    canvas,
    view: canvasView,
    pins: kit.pins,
    newWire: kit.newWire,
    turned: kit.turned,
    onTap,
    tapOnly: kit.tapOnly,
    tidy: (next) => (kit.mergeable ? mergedWires(next, kit.pins, kit.joining, kit.mergeable) : { elements: next, into: new Map() }),
    // A scribble over what is there deletes it; any other stroke waits in the batch.
    onInk: (stroke) => scratchOut(stroke) || batch.add(stroke),
    onBlocked: () => setFlash({ key: 'schematic.wire.blocked' }),
  });
  const { selection, inspected, drag, remove } = editing;
  dragging.current = drag !== null;

  // Told only when the ids change, not each time the same selection is set anew.
  const selectionKey = selection.join('\n');
  const onSelectionChange = useRef(props.onSelectionChange);
  onSelectionChange.current = props.onSelectionChange;
  useEffect(() => onSelectionChange.current?.(selectionKey ? selectionKey.split('\n') : []), [selectionKey]);
  const endDrag = () => {
    history.seal();
    dragging.current = false;
  };
  const ownFullscreen = useFullscreen();
  const fullscreen = props.fullscreen ?? ownFullscreen;

  const frames = useMemo(() => (preview ? [] : (props.frames ?? [])), [preview, props.frames]);
  /** What closed frames hide. */
  const hidden = useMemo(() => hiddenByFrames(frames), [frames]);
  /** What the canvas shows: the elements, or the preview while there is one, without what closed frames hide. */
  const drawn = useMemo(() => {
    const all = preview ?? elements;
    return hidden.size ? all.filter((e) => !hidden.has(e.id)) : all;
  }, [preview, elements, hidden]);
  const frameLayout = useMemo(() => frameLayouts(frames, preview ?? elements, kit), [frames, preview, elements, kit]);
  const ends = useMemo(() => drawn.flatMap(kit.pins), [drawn, kit]);
  /**
   * Deletes what the scribble `stroke` covers, the parts, wires and notes as one step of the
   * history, and cancels the pending strokes under it. False when it is no scribble or covers
   * nothing: then it is ink.
   */
  const scratchOut = (stroke: Stroke): boolean => {
    if (!isScratch(stroke, view.zoom)) return false;
    const ids = scribbled(kit.body, drawn, stroke);
    const strokes = scribbledStrokes(batch.pending, stroke);
    if (!ids.length && !strokes.length) return false;
    batch.drop(strokes);
    if (ids.length) {
      remove(ids);
      setFlash({ key: 'schematic.scribbled' });
    }
    return true;
  };
  const joining = useMemo(() => kit.joining(drawn), [drawn, kit]);
  const connected = useMemo(() => connectedPointsOf(ends, joining), [ends, joining]);
  const dots = useMemo(() => junctionDotsOf(kit.dotEnds?.(drawn) ?? ends, joining), [drawn, ends, joining, kit]);

  const { taps } = props;
  const tapKinds = useMemo(() => new Set((Object.keys(taps ?? {}) as TapKind[]).filter((kind) => taps?.[kind])), [taps]);
  const facesTapped = tapKinds.has('face');
  const faces = useMemo(() => (facesTapped ? facesOf(drawn, kit.pins) : []), [facesTapped, drawn, kit]);
  /** What a press landed on, highlighted until it is let go. */
  const [pressed, setPressed] = useState<TapTarget<E> | null>(null);
  const targetAt = (event: ReactPointerEvent): TapTarget<E> | null => {
    const at = canvasView.toDrawing(event);
    const radius = TAP_RADIUS[event.pointerType === 'touch' ? 'touch' : 'pointer'] / view.zoom;
    // A frame's label first: it lies over the drawing.
    if (tapKinds.has('frame')) {
      const near = (r: { x: number; y: number; w: number; h: number }) => at.x >= r.x - radius && at.x <= r.x + r.w + radius && at.y >= r.y - radius && at.y <= r.y + r.h + radius;
      const hit = frameLayout.find((f) => f.frame.label && near(f.label));
      if (hit) return { kind: 'frame', frame: hit.frame };
    }
    return tapTarget(kit, drawn, faces, at, radius, tapKinds);
  };
  const tapped = (target: TapTarget<E>) => {
    if (target.kind === 'part') taps?.part?.(target.element);
    else if (target.kind === 'wire') taps?.wire?.(target.element, target.point);
    else if (target.kind === 'node') taps?.node?.(target.point);
    else if (target.kind === 'frame') taps?.frame?.(target.frame);
    else taps?.face?.(target.face);
  };
  const tapping = readOnly && tapKinds.size > 0;

  /**
   * The pointers down on the canvas (client px, by `pointerId`), and the one the drag follows: the
   * first one down. A second finger pinches; any other pointer down meanwhile is ignored.
   */
  const pointers = useRef(new Map<number, { x: number; y: number; type: string }>());
  const dragPointer = useRef<number | null>(null);
  /**
   * Palm rejection: whether a pen hovers over the canvas, and when one was last seen there. A
   * touch is ignored while a pen is down or hovering, and for `PALM` ms after.
   */
  const penHovering = useRef(false);
  const penSeen = useRef(-Infinity);
  const palm = (event: ReactPointerEvent) =>
    event.pointerType === 'touch' && (penHovering.current || event.timeStamp - penSeen.current < PALM || [...pointers.current.values()].some((p) => p.type === 'pen'));
  /**
   * A pen down or near: a touch that went down before it was seen is the palm resting, not a
   * finger. It is forgotten, and what it started ends, so it does not hold the canvas from the pen.
   */
  const palmDown = () => {
    const forgotten = forgetTouches(pointers.current);
    if (dragPointer.current === null || !forgotten.includes(dragPointer.current)) return;
    dragPointer.current = null;
    setPressed(null);
    editing.cancel();
    endDrag();
  };
  /** The batch waits while the pen is down on the canvas, and longer while it hovers (§4.2). */
  const seePen = (event: ReactPointerEvent) => {
    if (!isPen(event)) return;
    penSeen.current = event.timeStamp;
    if (event.type === 'pointerdown' || event.type === 'pointermove') palmDown();
    if (event.type === 'pointerdown') batch.pen('down');
    else if (event.type === 'pointermove') {
      penHovering.current = event.buttons === 0;
      batch.pen(event.buttons === 0 ? 'hovering' : 'down');
    } else if (event.type === 'pointerleave' || event.type === 'pointerup' || event.type === 'pointercancel') {
      penHovering.current = false;
      batch.pen('away');
    }
  };
  // iPadOS: the Apple Pencil dragged on the canvas would select text elsewhere on the page and take
  // the stroke from it; refusing its touches keeps the stroke on the canvas. Fingers are left as
  // they are. React's touch listeners are passive, so this one is set by hand.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const pencil = (event: TouchEvent) => {
      if ([...event.changedTouches].some((touch) => (touch as Touch & { touchType?: string }).touchType === 'stylus')) event.preventDefault();
    };
    element.addEventListener('touchstart', pencil, { passive: false });
    element.addEventListener('touchmove', pencil, { passive: false });
    return () => {
      element.removeEventListener('touchstart', pencil);
      element.removeEventListener('touchmove', pencil);
    };
    // The full window puts the canvas elsewhere, a new element.
  }, [fullscreen.full]);
  // On Linux the page sees no event when the pen leaves its range; the shell says so instead.
  useEffect(() => {
    const changed = () => {
      if (window.__quantusPointerTool !== 'mouse') return;
      penHovering.current = false;
      batch.pen('away');
    };
    window.addEventListener('quantus-pointer-tool', changed);
    return () => window.removeEventListener('quantus-pointer-tool', changed);
  }, []);
  /** What the pointer recorder notes of the editor with each event (`pointerLog.ts`). */
  const logState = useRef(() => ({}) as Record<string, unknown>);
  logState.current = () => ({ drag: drag?.type ?? null, pointers: [...pointers.current.keys()], dragPointer: dragPointer.current, view: { ...view } });
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const note = (event: Event) => logEvent(event, () => logState.current());
    for (const type of LOGGED_EVENTS) element.addEventListener(type, note, { capture: true, passive: true });
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!isPointerLogKey(event)) return;
      event.preventDefault();
      void togglePointerLog().then((done) => setFlash({ key: done === 'started' ? 'schematic.pointerLog.started' : done === 'saved' ? 'schematic.pointerLog.saved' : 'schematic.pointerLog.empty' }));
    };
    window.addEventListener('keydown', onKey);
    return () => {
      for (const type of LOGGED_EVENTS) element.removeEventListener(type, note, { capture: true });
      window.removeEventListener('keydown', onKey);
    };
  }, [fullscreen.full]);
  /** The ids the eraser deleted since it went down; each removal takes all of them, so none comes back. */
  const erased = useRef(new Set<string>());
  /** Deletes the part, wire or note under the eraser; all of one press make one step of the history. */
  const eraseAt = (event: ReactPointerEvent) => {
    const hit = tapTarget(kit, drawn, [], canvasView.toDrawing(event), TAP_RADIUS.pointer / view.zoom, ERASED);
    if (!hit || (hit.kind !== 'part' && hit.kind !== 'wire') || erased.current.has(hit.element.id)) return;
    erased.current.add(hit.element.id);
    dragging.current = true;
    remove([...erased.current]);
  };
  /** Whether a press draws ink: a pen's. The mouse and fingers never draw. */
  const inks = (event: ReactPointerEvent) => inkOn && event.button === 0 && pointerTool(event) === 'pen';
  /** A pointer's kind as `pointers` keeps it: a pen's either end is `pen`. */
  const kindOf = (event: ReactPointerEvent) => (isPen(event) ? 'pen' : event.pointerType);
  const onCanvas = (ids: [number, number]): [Point, Point] => {
    const box = canvas.current!.getBoundingClientRect();
    const at = (id: number) => {
      const p = pointers.current.get(id)!;
      return { x: p.x - box.left, y: p.y - box.top };
    };
    return [at(ids[0]), at(ids[1])];
  };
  /** Runs before the parts see the press: a second finger starts a pinch instead. */
  const onPointerDownCapture = (event: ReactPointerEvent) => {
    seePen(event);
    if (palm(event)) {
      event.stopPropagation();
      return;
    }
    // A primary pointer forgets the others of its type, so one whose release was lost cannot block
    // the canvas.
    if (event.isPrimary) for (const [id, p] of pointers.current) if (p.type === kindOf(event)) pointers.current.delete(id);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY, type: kindOf(event) });
    canvas.current?.setPointerCapture(event.pointerId);
    if (pointers.current.size === 1) {
      dragPointer.current = event.pointerId;
      // The pen's eraser end deletes what it touches.
      if (inkOn && pointerTool(event) === 'eraser') {
        event.stopPropagation();
        erased.current = new Set();
        editing.startErase(event);
        eraseAt(event);
      } else if (inks(event)) editing.startInk(event);
      return;
    }
    event.stopPropagation();
    const touches = [...pointers.current].filter(([, p]) => p.type === 'touch').map(([id]) => id);
    // Fitted views keep no gestures.
    if (event.pointerType !== 'touch' || touches.length !== 2 || pointers.current.size !== 2 || fitted || !editing.canPinch()) return;
    setPressed(null);
    const ids: [number, number] = [touches[0], touches[1]];
    editing.startPinch(ids, onCanvas(ids));
  };
  /** Whether the event is of a pointer the canvas ignores: one that went down after the first. */
  const ignored = (event: ReactPointerEvent) => {
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY, type: kindOf(event) });
    if (drag?.type === 'pinch') return true;
    return dragPointer.current !== null && pointers.current.size > 0 && event.pointerId !== dragPointer.current;
  };
  /** A pointer let go or lost: the pinch ends with either finger. */
  const released = (event: ReactPointerEvent) => {
    const pinch = drag?.type === 'pinch' && drag.ids.includes(event.pointerId);
    const own = event.pointerId === dragPointer.current;
    pointers.current.delete(event.pointerId);
    if (!pointers.current.size) dragPointer.current = null;
    if (pinch) {
      editing.cancel();
      endDrag();
    }
    return own && !pinch;
  };

  const { sizes, measure } = useLabelSizes();
  // Labels keep clear of the frames' labels and terminals, not of their outlines.
  const frameMarks = useMemo(
    () => frameLayout.flatMap(({ label, terminals }) => [label, ...terminals.map(({ dot }) => ({ x: dot.x - 4, y: dot.y - 4, w: 8, h: 8 }))]),
    [frameLayout],
  );
  const obstacles = useMemo(() => [...drawn.flatMap(kit.obstacles), ...frameMarks, ...(reserved ?? [])], [drawn, frameMarks, reserved, kit]);
  const shownLabels = useMemo(() => (hidden.size ? labels.filter((label) => !hidden.has(label.id)) : labels), [labels, hidden]);
  const placements = useLabelPlacements(shownLabels, sizes, obstacles, drag?.type === 'move' || drag?.type === 'end' || drag?.type === 'ink');

  /** The whole drawing with its labels. */
  const extent = boundsOf([...obstacles, ...placements.values(), ...frameLayout.map((f) => f.rect)]);
  /** Shows the whole drawing with its labels; the start view without one. */
  const fitAll = () => (drawn.length || frameLayout.length ? canvasView.fit(extent, FIT_MARGIN) : canvasView.home());
  useFitOnRequest(
    canvas,
    fitKey,
    shownLabels.every((label) => sizes.has(label.id)),
    fitAll,
    placements,
  );
  // Fitted, the drawing follows the canvas's size and its own; following, until the user zooms
  // or moves it, and not while a drag is on (it is fitted once the drag ends).
  const following = fitted || (follow && !canvasView.moved.current && drag === null);
  useEffect(() => {
    if (following && canvasSize.width && shownLabels.every((label) => sizes.has(label.id))) fitAll();
  }, [following, canvasSize, obstacles, placements]);

  const add = (kind: K, at?: ReturnType<typeof toGrid>) => {
    if (kit.canAdd && !kit.canAdd(elements, kind)) return;
    const part = kit.newPart(elements, kind, at ?? freeSpot(view, elements.length, kit.spacing));
    history.change([...elements, part]);
    editing.inspect(part.id);
    // The canvas takes the keys, so that Del removes the new part at once.
    canvas.current?.focus();
  };

  /** Copies the chosen parts; false when none is chosen. */
  const copy = () => copyParts(kit.id, elements, selection);
  /** Pastes the clipboard, the pasted parts then the choice; false when there was nothing for this editor. */
  const paste = () => {
    const added = pasteParts(kit.id, elements, kit.pasted);
    if (!added) return false;
    history.change(
      editing.tidied(
        [...elements, ...added],
        added.map((e) => e.id),
      ),
    );
    return true;
  };

  const bindings = [
    ...(kit.keys?.({
      elements,
      selection,
      onChange: (next) => {
        const after = editing.following(next, selection);
        if (!editing.wiringWorse(after)) history.change(editing.tidied(after));
      },
    }) ?? []),
    ...editorKeys({
      removeSelection: () => remove(selection),
      rotateSelection: editing.rotateSelected,
      escape: () => {
        if (inspected) editing.closeInspector();
        else if (selection.length) editing.setSelection([]);
        // With nothing chosen, Esc is left to the full-screen view.
        else return false;
        return true;
      },
      fit: fitAll,
      // Pending strokes go first, the last one each time; then the history.
      undo: () => batch.dropLast() || history.undo(),
      redo: history.redo,
      copy,
      paste,
      duplicate: () => copy() && paste(),
      // A burst of arrow keys is one step of the history; the wires on the parts' pins follow.
      nudge: (dx, dy) => {
        const origins = new Map(elements.filter((e) => selection.includes(e.id)).map((e) => [e.id, e]));
        if (!origins.size) return false;
        const next = movedBy(elements, origins, dx * GRID, dy * GRID);
        // A step onto a wire would join the parts to it: they stay.
        if (editing.touchesWire(next, origins.keys())) return;
        const after = editing.following(next, origins.keys());
        // Nor where a wire would run along another or back into a part.
        if (editing.wiringWorse(after)) return;
        history.change(editing.tidied(after), 'arrows');
      },
      view: canvasView,
    }),
  ];
  const onKeyDown = (event: KeyboardEvent) => void (readOnly || runKey(bindings, event));

  // In the app, the Edit menu's Copy and Paste and the menu's Ctrl+D take those keys before the
  // canvas sees them; they arrive as the clipboard's events and as a forwarded shortcut instead.
  const latest = useRef({ copy, paste });
  latest.current = { copy, paste };
  useEffect(() => {
    const focused = () => document.activeElement === canvas.current;
    const onCopy = (event: ClipboardEvent) => focused() && latest.current.copy() && event.preventDefault();
    const onPaste = (event: ClipboardEvent) => focused() && latest.current.paste() && event.preventDefault();
    document.addEventListener('copy', onCopy);
    document.addEventListener('paste', onPaste);
    return () => {
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('paste', onPaste);
    };
  }, []);
  const onFocus = () => setCanvasShortcuts((shortcut) => shortcut === 'switch-form' && (latest.current.copy() && latest.current.paste(), true));
  const onBlur = () => setCanvasShortcuts(null);
  useEffect(() => () => setCanvasShortcuts(null), []);

  const chosen = (!preview && !readOnly && drag?.type !== 'move' && elements.find((e) => e.id === inspected)) || null;

  /** Frames can be drawn and changed here, not only looked at. */
  const editFrames = !readOnly && !preview && props.onFramesChange ? props.onFramesChange : null;
  const [frameInspected, setFrameInspected] = useState<string | null>(null);
  /** Whether the last frame asked for would have crossed another one. */
  const [frameRefused, setFrameRefused] = useState(false);
  const shownFrame = (editFrames && !chosen && frameLayout.find((f) => f.frame.id === frameInspected)) || null;
  const addFrame = () => {
    if (!editFrames) return;
    const frame = frameAround(elements, selection, kit, props.frameLabels ? '' : t('schematic.frame.default'), frames);
    const next = [...frames, frame];
    const refused = crossingFrames(frameLayouts(next, elements, kit)).some((pair) => pair.includes(frame.id));
    setFrameRefused(refused);
    if (refused) return;
    editFrames(next);
    editing.setSelection([]);
    setFrameInspected(frame.id);
  };
  const classes = ['schematic-editor', props.className, tapping && 'tapping', fullscreen.full && 'fullscreen', hide.palette && 'without-palette', fitted && 'fitted', readOnly && 'read-only'];
  const picture = () => schematicPicture(kit, elements, labels, placements, undefined, undefined, undefined, frames);

  return fullscreen.portal(
    <div
      className={classes.filter(Boolean).join(' ')}
      // The mouse, a finger or the keys at work read the pending strokes; the pen on the canvas
      // goes on drawing, the palm is no work, and the undo button drops a pending stroke.
      onPointerDownCapture={(event) => {
        if (palm(event) || (event.target as Element).closest?.('[data-keeps-ink]')) return;
        if (!isPen(event) || !canvas.current?.contains(event.target as Node)) flushSoon();
      }}
      onKeyDownCapture={(event) => {
        if (!undoKey(event) && !MODIFIERS.has(event.key)) flushSoon();
      }}
    >
      {!hide.palette && (
        <div className="schematic-palette">
          <div className="palette-title">{t('circuit.parts')}</div>
          {kit.palette.map((kind) => (
            <button
              key={kind}
              className="palette-item"
              draggable
              title={t('circuit.drag')}
              onDragStart={(event) => event.dataTransfer.setData('text/plain', kind)}
              onClick={() => add(kind)}
            >
              {kit.paletteIcon(kind)}
              <span>{kit.paletteLabel(kind, t)}</span>
            </button>
          ))}
          {editFrames && (
            <>
              <button className="palette-item" title={t('schematic.frame.add.hint')} disabled={!selection.length} onClick={addFrame}>
                <svg viewBox="0 0 32 24" width="32" height="24" aria-hidden="true">
                  <rect x="3" y="4" width="26" height="16" rx="4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray="4 3" />
                </svg>
                <span>{t('schematic.frame.add')}</span>
              </button>
              {frameRefused && <p className="palette-hint frame-refused">{t('schematic.frame.crosses')}</p>}
            </>
          )}
          {props.paletteExtras}
          {kit.pictureStyle && <ExportButtons picture={picture} name={t('schematic.export.name')} disabled={!elements.length} />}
          <p className="palette-hint">{props.hint}</p>
          <p className="palette-hint">{t('circuit.pan')}</p>
          <details className="palette-keys">
            <summary>{t('schematic.keys')}</summary>
            <dl>
              {bindings.map((binding) => (
                <div key={binding.hint}>
                  <dt>
                    {binding.keys.map((key) => (
                      <kbd key={key}>{keyName(key, t)}</kbd>
                    ))}
                  </dt>
                  <dd>{t(binding.hint)}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      )}

      <div className="schematic-centre">
        {props.toolbar && <div className="schematic-toolbar">{props.toolbar}</div>}
        <div
          className="schematic-stage"
          // Fitted, the canvas takes the drawing's proportions, so the drawing fills it.
          style={fitted && (drawn.length || frameLayout.length) && Number.isFinite(extent.w) ? { aspectRatio: `${extent.w + 2 * FIT_MARGIN} / ${extent.h + 2 * FIT_MARGIN}` } : undefined}
        >
          {!hide.zoom && <ZoomControls
              view={canvasView}
              fit={fitAll}
              fullscreen={fullscreen}
              history={readOnly ? undefined : { ...history, undo: () => void (batch.dropLast() || history.undo()), canUndo: history.canUndo || pending.length > 0 }}
            />}
          <svg
            ref={canvas}
            className="schematic-canvas"
            tabIndex={0}
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            onBlur={onBlur}
            onPointerDownCapture={onPointerDownCapture}
            onPointerLeave={seePen}
            onPointerMove={(event) => {
              seePen(event);
              if (ignored(event)) {
                if (drag?.type === 'pinch' && drag.ids.includes(event.pointerId)) editing.pinchTo(onCanvas(drag.ids));
                return;
              }
              // Off what was pressed, the tap would not count: the highlight goes.
              if (pressed && !sameTarget(pressed, targetAt(event))) setPressed(null);
              if (drag?.type === 'erase') eraseAt(event);
              else editing.onMove(event);
            }}
            onPointerUp={(event) => {
              seePen(event);
              if (!released(event)) return;
              if (pressed && sameTarget(pressed, targetAt(event))) tapped(pressed);
              setPressed(null);
              editing.onUp();
              endDrag();
            }}
            onPointerCancel={(event) => {
              seePen(event);
              if (!released(event)) return;
              setPressed(null);
              editing.cancel();
              endDrag();
            }}
            onPointerDown={(event) => {
              setFrameInspected(null);
              // A finger lands beside a thin part more often than on it: one near enough grabs it
              // as a press on the part would, instead of moving the canvas.
              if (!readOnly && event.pointerType === 'touch' && event.button === 0) {
                const near = tapTarget(kit, drawn, [], canvasView.toDrawing(event), TAP_RADIUS.touch / view.zoom, GRABBED);
                if (near && (near.kind === 'part' || near.kind === 'wire')) {
                  editing.startMove(event, near.element);
                  return;
                }
              }
              // Read-only, the drawing may only be moved (not when fitted) and tapped, never chosen.
              if (!readOnly) editing.startCanvas(event);
              else if (tapping && event.button === 0) {
                canvas.current?.setPointerCapture(event.pointerId);
                setPressed(targetAt(event));
              } else if (!fitted && event.button !== 0) editing.startCanvas(event);
            }}
            onContextMenu={(event) => event.preventDefault()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (readOnly) return;
              const kind = event.dataTransfer.getData('text/plain') as K;
              if (kit.palette.includes(kind)) add(kind, toGrid(event));
            }}
          >
            <GridBackground view={view} />
            <g transform={viewTransform(view)}>
              <g pointerEvents={preview || readOnly ? 'none' : undefined}>
                {drawn.map((element) => {
                  const isPressed = (pressed?.kind === 'part' || pressed?.kind === 'wire') && pressed.element.id === element.id;
                  const className = ['part', !preview && selection.includes(element.id) && 'selected', (isPressed || editing.held === element.id) && 'pressed', partClass?.(element)].filter(Boolean).join(' ');
                  if (element.kind === 'wire') {
                    return (
                      <WirePart
                        key={element.id}
                        points={wirePoints(element)}
                        className={className}
                        lineClassName={wireClass?.(element)}
                        joins={kit.wireJoins(element)}
                        connected={connected}
                        onPointerDown={(event) => editing.startMove(event, element)}
                        onEnd={(event, end) => editing.startEnd(event, element, end)}
                        onTerminal={(event, point) => editing.startDraw(event, point, element)}
                      />
                    );
                  }
                  return (
                    <PlacedPart
                      key={element.id}
                      element={element}
                      className={className}
                      symbol={kit.symbol(element, partState?.(element))}
                      hit={kit.hit(element)}
                      pins={kit.pins(element)}
                      decoration={kit.decoration?.(element)}
                      connected={connected}
                      onPointerDown={(event) => editing.startMove(event, element)}
                      onPin={(event, point) => (kit.pinMoves?.(element) ? editing.startMove(event, element) : editing.startDraw(event, point, element))}
                    />
                  );
                })}
              </g>
              <JunctionDots dots={dots} />
              <FrameMarks
                layouts={frameLayout}
                onLabel={
                  editFrames
                    ? (id, event) => {
                        // A click on a frame's label opens its values.
                        event.stopPropagation();
                        editing.setSelection([]);
                        setFrameInspected(id);
                      }
                    : undefined
                }
              />
              {pressed?.kind === 'face' && <polygon className="tap-face" points={pressed.face.polygon.map((p) => `${p.x},${p.y}`).join(' ')} />}
              {!preview && overlay}
              {pressed?.kind === 'node' && <circle className="tap-node" cx={pressed.point.x} cy={pressed.point.y} r={8} />}
              <LeaderLines labels={shownLabels} placements={placements} />
              <InkGhosts ghosts={ghosts} elements={elements} />
              {pending.map((stroke, i) => (
                <polyline key={i} className="ink-live ink-pending" points={polylinePoints(stroke)} />
              ))}
              <DragGhost drag={drag} />
            </g>
          </svg>

          {/* The labels are HTML over the canvas, not foreignObject in it: WebKitGTK draws KaTeX's
              positioned spans inside a foreignObject at the origin of the SVG. */}
          {props.stageExtras}
          <div className="schematic-labels">
            <div className="schematic-labels-drawing" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
              {shownLabels.map((label) => (
                <div key={label.id} className={label.className} style={labelStyle(placements.get(label.id), label.anchor)} ref={measure} data-label={label.id}>
                  {label.content}
                </div>
              ))}
            </div>
          </div>

          {!elements.length && !preview && props.emptyCanvas && <div className="schematic-empty">{props.emptyCanvas}</div>}

          {shownFrame && editFrames && (
            <InspectorPopover box={shownFrame.rect} view={view} canvas={canvas}>
              <FrameInspector
                frame={shownFrame.frame}
                labels={props.frameLabels}
                onChange={(next) => editFrames(frames.map((f) => (f.id === next.id ? next : f)))}
                onRemove={() => {
                  editFrames(frames.filter((f) => f.id !== shownFrame.frame.id));
                  setFrameInspected(null);
                }}
                onClose={() => setFrameInspected(null)}
              />
            </InspectorPopover>
          )}

          {chosen && (
            <InspectorPopover box={kit.body(chosen)} view={view} canvas={canvas}>
              {props.inspector(chosen, {
                // Typing into one field is one entry of the history.
                update: (change) => history.change(elements.map((e) => (e.id === chosen.id ? { ...e, ...change } : e)), `field:${chosen.id}:${Object.keys(change).join()}`),
                replace: (next) => history.change(elements.map((e) => (e.id === next.id ? next : e))),
                change: (next, group) => history.change(next, group),
                rename: (name) => {
                  if (name === chosen.id) return true;
                  const next = renamed(elements, props.frames ?? [], chosen.id, name);
                  if (!next) return false;
                  history.change(next.elements);
                  if (props.onFramesChange && props.frames) props.onFramesChange(next.frames);
                  editing.inspect(name);
                  return true;
                },
                remove: () => remove([chosen.id]),
                close: editing.closeInspector,
              })}
            </InspectorPopover>
          )}
        </div>
        {/* The editor's own message shows where the host has no note of its own. */}
        {!hide.status && <StatusBar {...props.status} {...(!props.status?.note && flash ? { note: t(flash.key, flash.kind ? { kind: kit.paletteLabel(flash.kind, t) } : undefined), error: false } : {})} />}
        {props.below}
      </div>
    </div>,
  );
}
