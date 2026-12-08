import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { drawnPath, inRectangle, pinAcrossAt, movedBy, pointKey, rotatedQuarter, wireEnds, withPath, type Path, type Placeable, type Point } from './geometry';
import { attachments, followed, pulledEnd, touchesNewWire, wireContacts, type Attachment, type Merged } from './wiring';
import { HOLD, pinched, withinSlop } from './gestures';
import type { useCanvasView, View } from './view';

export type Drag<E> =
  /** `moved`: whether the pointer has left the grid point it started on; if not, it was a tap. */
  /**
   * `attached`: the ends of other wires on the moving parts' pins, which follow them. `contacts`:
   * the wires the moving parts' pins touched when the drag began (`wireContacts`); they may touch
   * no other.
   */
  | { type: 'move'; from: Point; origins: Map<string, E>; attached: Attachment<E>[]; contacts: Set<string>; moved: boolean }
  /** `origin`: the wire as it was when the drag began. */
  | { type: 'end'; id: string; end: 'a' | 'b'; origin: E; moved: boolean }
  /**
   * `across`: whether the wire leaves sideways first, decided by the first step of the pointer.
   * `tapped`: the wire the drawing started on, chosen instead when the pointer is let go where it
   * was pressed. `path`: the wire about to be drawn.
   */
  | { type: 'draw'; from: Point; to: Point; across: boolean | null; path: Path; tapped?: E }
  | { type: 'marquee'; from: Point; to: Point }
  /**
   * `from`: where the pointer went down, client px. `touch`: a finger on empty canvas, with the
   * drawing point it went down on and whether it has left the tap's tolerance; held still, it turns
   * into a selection rectangle.
   */
  | { type: 'pan'; from: Point; origin: View; touch?: { at: Point; moved: boolean } }
  /** Two fingers: `ids` their pointers, `from` where they went down (canvas px), `origin` the view then. */
  | { type: 'pinch'; ids: [number, number]; from: [Point, Point]; origin: View };

interface Editing<E extends Placeable> {
  elements: E[];
  onChange(next: E[]): void;
  canvas: RefObject<SVGSVGElement | null>;
  view: ReturnType<typeof useCanvasView>;
  /** The pins of a part (both ends of a wire) at their places on the canvas. */
  pins(element: E): Point[];
  /** A new wire from `from` to `to` among `elements`. */
  newWire(elements: E[], from: Point, to: Point): E;
  /** A part's rotation after a quarter turn. */
  turned?(rotation: number): number;
  /** A part pressed and let go without moving it, such as a switch flipped. */
  onTap?(element: E): void;
  /** Whether a tap on the part only does `onTap`; its inspector then opens on a double click. */
  tapOnly?(element: E): boolean;
  /** The drawing tidied after a change: wires that meet end to end merged, say. */
  tidy?(elements: E[]): Merged<E>;
}

/** The longest pause between the two taps of a double click, ms. */
const DOUBLE_TAP = 400;

/**
 * Selecting, moving, turning and deleting parts, pulling a wire's end, drawing a wire from a pin
 * (an L, or between two pins a wire that turns halfway), the selection rectangle and moving the
 * canvas. The wires on a moved or turned part's pins follow it.
 */
export function useSchematicEditing<E extends Placeable>({ elements, onChange, canvas, view: canvasView, pins, newWire, turned, onTap, tapOnly, tidy }: Editing<E>) {
  const [selection, setSelection] = useState<string[]>([]);
  const [drag, setDrag] = useState<Drag<E> | null>(null);
  /** The part whose inspector is open; it stays open only while that part alone is selected. */
  const [inspectedId, setInspected] = useState<string | null>(null);
  const inspected = inspectedId !== null && selection.length === 1 && selection[0] === inspectedId ? inspectedId : null;
  /** The last tap on a part, to tell a double click. */
  const lastTap = useRef<{ id: string; time: number } | null>(null);
  /** The timer of a finger held on empty canvas, and the drag as it is now, for when it fires. */
  const holdTimer = useRef<number | null>(null);
  const latestDrag = useRef(drag);
  latestDrag.current = drag;
  const stopHold = () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };
  useEffect(() => stopHold, []);
  const { view, setView, toDrawing, toGrid } = canvasView;

  /** Selects a part alone and opens its inspector. */
  const inspect = (id: string) => {
    setSelection([id]);
    setInspected(id);
  };
  const closeInspector = () => setInspected(null);

  const update = (id: string, change: Partial<E>) => onChange(elements.map((e) => (e.id === id ? { ...e, ...change } : e)));

  /**
   * `next` tidied (see `tidy`), with `select` or else the selection as the new selection: a wire
   * merged into another one is chosen as that one.
   */
  const tidied = (next: E[], select?: string[]): E[] => {
    const { elements: result, into } = tidy ? tidy(next) : { elements: next, into: new Map<string, string>() };
    if (select === undefined && !into.size) return result;
    const present = new Set(result.map((e) => e.id));
    setSelection([...new Set((select ?? selection).map((id) => into.get(id) ?? id))].filter((id) => present.has(id)));
    if (inspectedId !== null && into.has(inspectedId)) setInspected(null);
    return result;
  };

  /** `next`, the parts of `moving` moved or turned in it, with the wires on their pins following. */
  const following = (next: E[], moving: Iterable<string>): E[] => followed(next, attachments(elements, new Set(moving), pins), pins);

  /** Whether the parts of `moving` would land with a pin on a wire they did not touch in `next`. */
  const touchesWire = (next: E[], moving: Iterable<string>) => touchesNewWire(elements, next, new Set(moving), pins);

  const remove = (ids: string[]) => {
    onChange(tidied(elements.filter((e) => !ids.includes(e.id)), []));
    setInspected(null);
  };

  const rotateSelected = () => {
    if (!elements.some((e) => selection.includes(e.id))) return;
    const next = rotatedQuarter(elements, selection, pins, turned);
    // A part turned onto a wire would be joined to it; it stays as it is.
    if (touchesWire(next, selection)) return;
    onChange(tidied(following(next, selection)));
  };

  const capture = (event: ReactPointerEvent) => canvas.current?.setPointerCapture(event.pointerId);

  // Only the left button works on parts; the others fall through to the canvas and move it.
  const startMove = (event: ReactPointerEvent, element: E) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    capture(event);
    // Grabbing a part of the selection moves all of it; any other part becomes the selection.
    const group = selection.includes(element.id) ? selection : [element.id];
    setSelection(group);
    if (element.id !== inspectedId) setInspected(null);
    setDrag({
      type: 'move',
      from: toGrid(event),
      origins: new Map(elements.filter((e) => group.includes(e.id)).map((e) => [e.id, e])),
      attached: attachments(elements, new Set(group), pins),
      contacts: wireContacts(elements, new Set(group), pins),
      moved: false,
    });
  };

  const startEnd = (event: ReactPointerEvent, element: E, end: 'a' | 'b') => {
    if (event.button !== 0) return;
    event.stopPropagation();
    capture(event);
    setSelection([element.id]);
    if (element.id !== inspectedId) setInspected(null);
    setDrag({ type: 'end', id: element.id, end, origin: element, moved: false });
  };

  /** Draws a wire from `from`; pressed on a wire (`tapped`), a tap without moving chooses that wire. */
  const startDraw = (event: ReactPointerEvent, from: Point, tapped?: E) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    capture(event);
    setDrag({ type: 'draw', from, to: from, across: null, path: [from, from], tapped });
  };

  /**
   * Left on empty canvas draws a selection rectangle; the middle or right button moves the canvas.
   * A finger moves the canvas, and held still it draws a selection rectangle.
   */
  const startCanvas = (event: ReactPointerEvent) => {
    capture(event);
    canvas.current?.focus();
    if (event.button === 1 || event.button === 2) {
      event.preventDefault();
      setDrag({ type: 'pan', from: { x: event.clientX, y: event.clientY }, origin: view });
      return;
    }
    if (event.pointerType === 'touch') {
      const at = toDrawing(event);
      setDrag({ type: 'pan', from: { x: event.clientX, y: event.clientY }, origin: view, touch: { at, moved: false } });
      stopHold();
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = null;
        const now = latestDrag.current;
        if (now?.type !== 'pan' || !now.touch || now.touch.moved) return;
        setSelection([]);
        setInspected(null);
        setDrag({ type: 'marquee', from: now.touch.at, to: now.touch.at });
      }, HOLD);
      return;
    }
    const from = toDrawing(event);
    setSelection([]);
    setInspected(null);
    setDrag({ type: 'marquee', from, to: from });
  };

  const onMove = (event: ReactPointerEvent) => {
    if (!drag || drag.type === 'pinch') return;
    if (drag.type === 'pan') {
      // A finger moves the canvas only once it has left the tap's tolerance; then it is no hold.
      if (drag.touch && !drag.touch.moved) {
        if (withinSlop(drag.from, { x: event.clientX, y: event.clientY })) return;
        stopHold();
        setDrag({ ...drag, touch: { ...drag.touch, moved: true } });
      }
      setView({ ...drag.origin, x: drag.origin.x + event.clientX - drag.from.x, y: drag.origin.y + event.clientY - drag.from.y });
      return;
    }
    if (drag.type === 'marquee') {
      setDrag({ ...drag, to: toDrawing(event) });
      return;
    }
    const at = toGrid(event);
    if (drag.type === 'draw') {
      if (at.x === drag.to.x && at.y === drag.to.y) return;
      const dx = Math.abs(at.x - drag.from.x);
      const dy = Math.abs(at.y - drag.from.y);
      const across = dx === 0 && dy === 0 ? null : (drag.across ?? dx >= dy);
      // Between two pins of parts the wire turns halfway; into the open, or to a wire, it is an L.
      const partPins = new Set(elements.filter((e) => e.kind !== 'wire').flatMap(pins).map(pointKey));
      const betweenPins = partPins.has(pointKey(drag.from)) && partPins.has(pointKey(at));
      const pinsAcross = { from: pinAcrossAt(elements, drag.from, pins), to: pinAcrossAt(elements, at, pins) };
      setDrag({ ...drag, to: at, across, path: drawnPath(drag.from, at, across, betweenPins, pinsAcross) });
    } else if (drag.type === 'end') {
      const wire = elements.find((e) => e.id === drag.id);
      if (!wire) return;
      const moved = pulledEnd(drag.origin, drag.end, at);
      const [before, after] = drag.end === 'a' ? [wireEnds(wire)[0], moved[0]] : [wireEnds(wire)[1], moved[moved.length - 1]];
      if (pointKey(before) === pointKey(after)) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      onChange(elements.map((e) => (e.id === drag.id ? withPath(e, moved) : e)));
    } else {
      const [dx, dy] = [at.x - drag.from.x, at.y - drag.from.y];
      if (!drag.moved && dx === 0 && dy === 0) return;
      const next = movedBy(elements, drag.origins, dx, dy);
      // Over a wire the parts would be joined to it: they wait where they were until it is clear.
      const contacts = wireContacts(next, new Set(drag.origins.keys()), pins);
      if ([...contacts].some((contact) => !drag.contacts.has(contact))) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      onChange(followed(next, drag.attached, pins));
    }
  };

  const onUp = () => {
    stopHold();
    if (drag?.type === 'draw' && pointKey(drag.from) !== pointKey(drag.to)) {
      const wire = withPath(newWire(elements, drag.from, drag.to), drag.path);
      onChange(tidied([...elements, wire], [wire.id]));
    } else if (drag && (drag.type === 'move' || drag.type === 'end') && drag.moved) {
      // Let go, wires that now meet end to end become one.
      onChange(tidied(elements));
    } else if (drag?.type === 'draw' && drag.tapped) {
      inspect(drag.tapped.id);
    } else if (drag?.type === 'marquee') {
      setSelection(inRectangle(elements, drag.from, drag.to, pins));
    } else if (drag?.type === 'pan' && drag.touch && !drag.touch.moved) {
      // A finger tapped on empty canvas, as a click there: nothing is chosen.
      setSelection([]);
      setInspected(null);
    } else if (drag?.type === 'end' && !drag.moved) {
      inspect(drag.id);
    } else if (drag?.type === 'move' && !drag.moved && drag.origins.size === 1) {
      tap([...drag.origins.values()][0]);
    }
    setDrag(null);
  };

  /**
   * A part pressed and let go without moving it: its inspector opens. A part that only taps (a
   * switch) does its tap instead, and opens its inspector on a double click; the second tap undoes
   * the first then, so the double click leaves the part as it was.
   */
  const tap = (element: E) => {
    const now = performance.now();
    const double = lastTap.current?.id === element.id && now - lastTap.current.time < DOUBLE_TAP;
    lastTap.current = double ? null : { id: element.id, time: now };
    if (!tapOnly?.(element)) {
      inspect(element.id);
      return;
    }
    onTap?.(element);
    if (double) inspect(element.id);
  };

  /** Whether a second finger may take over: nothing has been changed by the drag yet. */
  const canPinch = () => !drag || drag.type === 'pan' || drag.type === 'marquee' || drag.type === 'draw' || ((drag.type === 'move' || drag.type === 'end') && !drag.moved);

  /** Two fingers went down, at `points` (canvas px): they pan and zoom from now on. */
  const startPinch = (ids: [number, number], points: [Point, Point]) => {
    stopHold();
    setDrag({ type: 'pinch', ids, from: points, origin: view });
  };

  /** The two fingers of the pinch are at `points` (canvas px) now. */
  const pinchTo = (points: [Point, Point]) => {
    if (drag?.type === 'pinch') setView(pinched(drag.origin, drag.from, points));
  };

  /** Ends the drag without doing what letting go would. */
  const cancel = () => {
    stopHold();
    setDrag(null);
  };

  return {
    selection,
    setSelection,
    inspected,
    inspect,
    closeInspector,
    drag,
    setDrag,
    update,
    tidied,
    following,
    touchesWire,
    remove,
    rotateSelected,
    startMove,
    startEnd,
    startDraw,
    startCanvas,
    onMove,
    onUp,
    canPinch,
    startPinch,
    pinchTo,
    cancel,
  };
}
