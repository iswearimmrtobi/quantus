import { boundsOf, freshIdOf, nameFree, pointKey, wirePoints, type Path, type Placeable, type Point, type Rect } from './geometry';

/**
 * Component frames (quantus-learning design/layout.md § Component frames): a dashed, rounded
 * frame around the parts that together model one real thing, labelled with its name, such as a
 * battery around its source and inner resistance. A frame is drawn around its members with a
 * margin, so it follows them; it takes no part in any calculation.
 */
export interface Frame {
  id: string;
  label: string;
  /** The parts and wires inside, by id. */
  members: string[];
  /** Where wires leave it, each at a pin of a member. */
  terminals: FrameTerminal[];
  /** Shown as a box with its label and terminals only (a black box), its members hidden. */
  closed?: boolean;
  /** Where a frame without members stands (the "?" placeholder), drawing units. */
  box?: Rect;
}

/** A frame's terminal: the `pin`-th pin of member `part`, named A, B … or unnamed. */
export interface FrameTerminal {
  part: string;
  pin: number;
  name?: string;
}

/** What frames need of a mode's parts (`PartKit`). */
export interface FrameKit<E> {
  pins(element: E): Point[];
  obstacles(element: E): Rect[];
}

/** The space between a frame and what it holds, drawing units. */
export const FRAME_MARGIN = 14;
/** The label's height and the width of a character, guessed, drawing units. */
const LABEL_HEIGHT = 16;
const CHARACTER = 7;

/** A frame as it is drawn. */
export interface FrameLayout {
  frame: Frame;
  rect: Rect;
  /** The label on the top edge, left or right, where it covers no wire. */
  label: Rect;
  /** The terminals: the dot where the wire leaves the frame, and where its name goes, outside. */
  terminals: { terminal: FrameTerminal; dot: Point; name: Point; anchor: 'start' | 'middle' | 'end' }[];
}

const grown = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, w: rect.w + 2 * by, h: rect.h + 2 * by });

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const inRect = (rect: Rect, p: Point) => p.x > rect.x && p.x < rect.x + rect.w && p.y > rect.y && p.y < rect.y + rect.h;

/** Whether segment a–b passes through `rect`. */
function crosses(rect: Rect, a: Point, b: Point): boolean {
  const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x) || 0.01, h: Math.abs(b.y - a.y) || 0.01 };
  return overlaps(rect, box);
}

/** Where the path from its first point inside `rect` first leaves it, if it does. */
function exitOf(rect: Rect, path: Path): Point | null {
  for (let k = 1; k < path.length; k++) {
    const [a, b] = [path[k - 1], path[k]];
    if (inRect(rect, b)) continue;
    // The segment leaves through an edge: the smallest step t at which it reaches one.
    let t = 1;
    if (b.x < rect.x) t = Math.min(t, (rect.x - a.x) / (b.x - a.x));
    if (b.x > rect.x + rect.w) t = Math.min(t, (rect.x + rect.w - a.x) / (b.x - a.x));
    if (b.y < rect.y) t = Math.min(t, (rect.y - a.y) / (b.y - a.y));
    if (b.y > rect.y + rect.h) t = Math.min(t, (rect.y + rect.h - a.y) / (b.y - a.y));
    return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  }
  return null;
}

/** The frame's members that are still in the drawing. */
const presentMembers = (frame: Frame, ids: Set<string>) => frame.members.filter((id) => ids.has(id));

/** Whether frame `inner` lies inside `outer`: all its members are `outer`'s, and it has fewer. */
function nestedIn(inner: Frame, outer: Frame, ids: Set<string>): boolean {
  const members = presentMembers(inner, ids);
  const around = new Set(presentMembers(outer, ids));
  return members.length > 0 && members.length < around.size && members.every((id) => around.has(id));
}

/**
 * The frames as they are drawn: each around its members' bodies, leads and pins, and around the
 * frames nested in it. A frame left without members (they were deleted) and without a `box` is
 * not drawn.
 */
export function frameLayouts<E extends Placeable>(frames: Frame[], elements: E[], kit: FrameKit<E>): FrameLayout[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const ids = new Set(byId.keys());
  const rects = new Map<string, Rect>();
  // Smaller frames first, so that a frame can go around those nested in it.
  const order = [...frames].sort((a, b) => presentMembers(a, ids).length - presentMembers(b, ids).length);
  for (const frame of order) {
    const members = presentMembers(frame, ids).map((id) => byId.get(id)!);
    if (!members.length) {
      if (frame.box) rects.set(frame.id, frame.box);
      continue;
    }
    const inner = frames.filter((other) => other.id !== frame.id && rects.has(other.id) && nestedIn(other, frame, ids)).map((other) => rects.get(other.id)!);
    rects.set(frame.id, grown(boundsOf([...members.flatMap(kit.obstacles), ...inner]), FRAME_MARGIN));
  }

  const wires = elements.filter((e) => e.kind === 'wire');
  return frames.flatMap((frame) => {
    const rect = rects.get(frame.id);
    if (!rect) return [];
    const members = new Set(presentMembers(frame, ids));

    // The label sits on the top edge, left unless a wire leaves there; an empty one is drawn "?" in an editor.
    const width = (frame.label || '?').length * CHARACTER + 10;
    const sides = [rect.x + 10, rect.x + rect.w - 10 - width];
    const label =
      sides
        .map((x) => ({ x, y: rect.y - LABEL_HEIGHT / 2, w: width, h: LABEL_HEIGHT }))
        .find((box) => !wires.some((wire) => wirePoints(wire).some((p, k, path) => k > 0 && crosses(box, path[k - 1], p)))) ?? {
        x: sides[0],
        y: rect.y - LABEL_HEIGHT / 2,
        w: width,
        h: LABEL_HEIGHT,
      };

    const terminals = frame.terminals.flatMap((terminal) => {
      const part = byId.get(terminal.part);
      const pin = part && members.has(part.id) ? kit.pins(part)[terminal.pin] : undefined;
      if (!pin) return [];
      // The wire that leaves the frame from this pin: the dot goes where it crosses the edge.
      let dot = pin;
      for (const wire of wires) {
        if (members.has(wire.id)) continue;
        const path = wirePoints(wire);
        const from = pointKey(path[0]) === pointKey(pin) ? path : pointKey(path[path.length - 1]) === pointKey(pin) ? [...path].reverse() : null;
        const exit = from && exitOf(rect, from);
        if (exit) {
          dot = exit;
          break;
        }
      }
      // The name outside the edge the dot sits on.
      const gap = 12;
      const name =
        dot.x <= rect.x + 0.5
          ? { point: { x: dot.x - gap, y: dot.y - 6 }, anchor: 'end' as const }
          : dot.x >= rect.x + rect.w - 0.5
            ? { point: { x: dot.x + gap, y: dot.y - 6 }, anchor: 'start' as const }
            : dot.y <= rect.y + 0.5
              ? { point: { x: dot.x + 8, y: dot.y - gap }, anchor: 'start' as const }
              : { point: { x: dot.x + 8, y: dot.y + gap + 8 }, anchor: 'start' as const };
      return [{ terminal, dot, name: name.point, anchor: name.anchor }];
    });
    return [{ frame, rect, label, terminals }];
  });
}

/** The ids of the parts and wires hidden in closed frames. */
export function hiddenByFrames(frames: Frame[]): Set<string> {
  return new Set(frames.filter((frame) => frame.closed).flatMap((frame) => frame.members));
}

/**
 * Whether two frames cross: they share some members but neither holds the other whole, or they
 * share none and their outlines overlap. Frames may nest, never cross.
 */
export function framesCross(a: FrameLayout, b: FrameLayout): boolean {
  const [inA, inB] = [new Set(a.frame.members), new Set(b.frame.members)];
  const shared = a.frame.members.filter((id) => inB.has(id)).length;
  if (shared === 0) return overlaps(a.rect, b.rect);
  return shared < inA.size && shared < inB.size;
}

/** The pairs of frames that cross, by id. */
export function crossingFrames(layouts: FrameLayout[]): [string, string][] {
  const pairs: [string, string][] = [];
  for (let i = 0; i < layouts.length; i++) {
    for (let j = i + 1; j < layouts.length; j++) if (framesCross(layouts[i], layouts[j])) pairs.push([layouts[i].frame.id, layouts[j].frame.id]);
  }
  return pairs;
}

/** A–Z, then A1 …: the names of a new frame's terminals. */
const terminalName = (k: number) => (k < 26 ? String.fromCharCode(65 + k) : `${String.fromCharCode(65 + (k % 26))}${Math.floor(k / 26)}`);

/**
 * A new frame around `selection`: its terminals are the members' pins that something outside it
 * is connected to, named A, B, … in drawing order (top to bottom, left to right).
 */
export function frameAround<E extends Placeable>(elements: E[], selection: string[], kit: FrameKit<E>, label: string, frames: Frame[]): Frame {
  const members = new Set(selection);
  const outside = new Set(elements.filter((e) => !members.has(e.id)).flatMap((e) => (e.kind === 'wire' ? wirePoints(e) : kit.pins(e))).map(pointKey));
  const found: (FrameTerminal & { at: Point })[] = [];
  const seen = new Set<string>();
  for (const element of elements) {
    if (!members.has(element.id)) continue;
    kit.pins(element).forEach((at, pin) => {
      if (!outside.has(pointKey(at)) || seen.has(pointKey(at))) return;
      seen.add(pointKey(at));
      found.push({ part: element.id, pin, at });
    });
  }
  found.sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x);
  return {
    id: freshIdOf(frames.map((f) => f.id), 'F'),
    label,
    members: elements.filter((e) => members.has(e.id)).map((e) => e.id),
    terminals: found.map(({ part, pin }, k) => ({ part, pin, name: terminalName(k) })),
  };
}

/** The frames with members and terminals that are no longer in the drawing taken out, as for a file. */
export function cleanFrames(frames: Frame[], elements: Placeable[]): Frame[] {
  const ids = new Set(elements.map((e) => e.id));
  return frames
    .map((frame) => ({ ...frame, members: frame.members.filter((id) => ids.has(id)), terminals: frame.terminals.filter((t) => ids.has(t.part)) }))
    .filter((frame) => frame.members.length || frame.box);
}

/**
 * The drawing and its frames with the part `from` named `to` (the inspector's rename, and a name
 * written by ink); null where `to` is no name or is taken (`nameFree`).
 */
export function renamed<E extends { id: string }>(elements: E[], frames: Frame[], from: string, to: string): { elements: E[]; frames: Frame[] } | null {
  if (to === from) return { elements, frames };
  if (!nameFree(to, elements.map((e) => e.id))) return null;
  return { elements: elements.map((e) => (e.id === from ? { ...e, id: to } : e)), frames: renamedInFrames(frames, from, to) };
}

/** The frames with the part `from` renamed `to`, in their members and terminals. */
export const renamedInFrames = (frames: Frame[], from: string, to: string): Frame[] =>
  frames.map((frame) => ({
    ...frame,
    members: frame.members.map((id) => (id === from ? to : id)),
    terminals: frame.terminals.map((t) => (t.part === from ? { ...t, part: to } : t)),
  }));
