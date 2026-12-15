import type { TextKey } from '../i18n';
import type { LabelContext, ParsedLabel } from '../ink/label';
import { renamed } from '../schematic/frames';
import { GRID, type Rect } from '../schematic/geometry';
import { body, INK_FIELDS, kindsWithPrefix, reverseParameter, TARGET_QUANTITIES, withTarget, withUnknown, type EditorElement, type InkField, type Quantity, type Target } from './model';

/**
 * Labels written at parts (plans/hand-drawn-circuits.md D5, `design/ink.md` §6.3): which part a
 * label means, and what it does there: sets a field, makes a target, marks the unknown, shows a
 * result, or names the part.
 */

/** What the mode allows: targets and the unknown (Electronics; not Kirchhoff). */
export interface LabelOptions {
  targets: boolean;
  /** How far from a part's body a label without an index may be written, drawing px (else `reachOf`). */
  reach?: number;
  /** Two parts as near: take the first, not the message (`labelContextOf`'s `fits` asks only whether a part fits). */
  anyOfTie?: boolean;
}

/** A label applied: the drawing afterwards, the part it went to, and a new name it gave. */
export interface LabelChange {
  elements: EditorElement[];
  ids: string[];
  renamed?: { from: string; to: string };
}

const QUANTITY_OF_NAME: Record<string, Target['quantity']> = { U: 'voltage', V: 'voltage', E: 'voltage', I: 'current', P: 'power' };
const QUANTITY_OF_DIMENSION: Record<string, Target['quantity']> = { voltage: 'voltage', current: 'current', power: 'power' };

/** The parts a label may be meant for. */
const isPart = (e: EditorElement) => INK_FIELDS[e.kind].length > 0 || !!TARGET_QUANTITIES[e.kind];

/** The gap between two boxes, 0 where they overlap. */
function gap(a: Rect, b: Rect): number {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}

/** The distance from `p` to the box `r`, 0 inside it. */
function pointGap(p: { x: number; y: number }, r: Rect): number {
  return Math.hypot(Math.max(0, r.x - p.x, p.x - (r.x + r.w)), Math.max(0, r.y - p.y, p.y - (r.y + r.h)));
}

/** How many of its own heights from a part a label may be written. */
const REACH_HEIGHTS = 1.5;

/**
 * How far from a part's body the label written in `box` may be, drawing px: 3 grid steps, or more
 * for handwriting bigger in the drawing (large, or written zoomed out), 1.5 times its height.
 */
export const reachOf = (box: Rect, options: LabelOptions) => options.reach ?? Math.max(3 * GRID, REACH_HEIGHTS * box.h);

/** What a label does at a part. */
type Action =
  | { type: 'field'; field: InkField }
  | { type: 'unknown'; field: InkField }
  | { type: 'target'; quantity: Target['quantity'] }
  | { type: 'shown'; quantity: Quantity };

/**
 * What `label` does at `part`: null where it means nothing there; `noTargets` where it would be a
 * target or the unknown and the mode has none. `byId`: the label named the part by its id (`V_1`
 * at `V1`), so the value's dimension decides what it sets, not the letter.
 */
function actionAt(part: EditorElement, label: ParsedLabel, byId: boolean, options: LabelOptions): Action | 'noTargets' | null {
  const fields = INK_FIELDS[part.kind];
  const dimension = label.value?.dimension;
  const fits = (f: InkField) => !dimension || f.dimensions.includes(dimension);
  const name = label.name && (label.index === 'i' ? `${label.name}_i` : label.name);
  let field = name ? fields.find((f) => f.names.includes(name) && fits(f)) : undefined;
  if (!field && (!name || byId) && dimension) field = fields.find((f) => f.dimensions.includes(dimension));
  if (field) {
    if (!label.unknown) return label.value ? { type: 'field', field } : null;
    if (!reverseParameter(part, field.key)) return null;
    return options.targets ? { type: 'unknown', field } : 'noTargets';
  }
  if (label.index === 'i') return null;
  const byDimension = dimension ? QUANTITY_OF_DIMENSION[dimension] : undefined;
  const byName = name ? QUANTITY_OF_NAME[name] : undefined;
  if (dimension && !byDimension) return null;
  // A letter that names no result (`R = 12V`) means nothing here, unless it named the part.
  if (name && !byName && !byId) return null;
  const quantity = byId ? (byDimension ?? byName) : byDimension && byName && byDimension !== byName ? undefined : (byDimension ?? byName);
  if (!quantity) return null;
  if (label.unknown) return { type: 'shown', quantity };
  if (!label.value || !TARGET_QUANTITIES[part.kind]?.includes(quantity)) return null;
  return options.targets ? { type: 'target', quantity } : 'noTargets';
}

/** The drawing with `action` done at part `id` with the value of `label`. */
function done(elements: EditorElement[], id: string, action: Action, label: ParsedLabel): EditorElement[] {
  const latex = label.value?.latex ?? '';
  switch (action.type) {
    case 'field':
      // A value written into the field solved for makes it known again.
      return elements.map((e) => {
        if (e.id !== id) return e;
        const next: EditorElement = { ...e, [action.field.key]: latex };
        if (next.unknown === action.field.key) delete next.unknown;
        return next;
      });
    case 'unknown': {
      const cleared = elements.map((e) => {
        if (e.id !== id) return e;
        const next = { ...e } as Record<string, unknown>;
        delete next[action.field.key];
        return next as unknown as EditorElement;
      });
      return withUnknown(cleared, id, action.field.key as string);
    }
    case 'target':
      return withTarget(elements, id, { quantity: action.quantity, value: latex });
    case 'shown':
      return elements.map((e) => (e.id === id ? { ...e, shownAlso: [...new Set([...(e.shownAlso ?? []), action.quantity])] } : e));
  }
}

/**
 * Of `candidates` (with their gap to the label and the distance from its middle), the nearest:
 * null where none is. Where the next is as near (within a quarter grid step), the one nearer the
 * label's middle (a wide label reaches towards the next part); `tie` where that is as near too.
 */
function nearest<T extends { gap: number; middle: number }>(candidates: T[], anyOfTie = false): T | 'tie' | null {
  const sorted = [...candidates].sort((a, b) => a.gap - b.gap);
  if (!sorted.length) return null;
  const close = sorted.filter((c) => c.gap - sorted[0].gap < GRID / 4).sort((a, b) => a.middle - b.middle);
  if (!anyOfTie && close.length > 1 && close[1].middle - close[0].middle < GRID / 4) return 'tie';
  return close[0];
}

/**
 * `label`, written in `box`, applied to `elements`, as `design/ink.md` §6.3 places it:
 * 1. a name whose letter is a kind's id letter, with an index (`R_3`), means the part of that id;
 *    with no such part, the nearest of that kind within reach, which takes the name;
 * 2. a quantity with an index (`U_1`, `I_R2`) means the part named by the index, or the nearest
 *    whose id ends in its number;
 * 3. without an index, the nearest part within reach (`reachOf`) that the label means something at,
 *    of two as near the one nearer its middle;
 * 4. a plain value, likewise, by its dimension;
 * 5. no such part, or two as near: a message, and the label stays a note.
 */
export function appliedLabel(label: ParsedLabel, box: Rect, elements: EditorElement[], options: LabelOptions): LabelChange | { flash: TextKey } {
  const reach = reachOf(box, options);
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const parts = elements.filter(isPart);
  const which = { flash: 'ink.whichPart' as TextKey };
  const gapTo = (part: EditorElement) => gap(box, body(part));
  const apply = (part: EditorElement, byId: boolean, rename?: string): LabelChange | { flash: TextKey } => {
    let next = elements;
    let id = part.id;
    if (rename && rename !== id) {
      const named = renamed(elements, [], id, rename);
      if (!named) return which;
      next = named.elements;
      id = rename;
    }
    if (!label.value && !label.unknown) return { elements: next, ids: [id], ...(id !== part.id && { renamed: { from: part.id, to: id } }) };
    const action = actionAt(part, label, byId, options);
    if (action === 'noTargets') return { flash: 'ink.noTargets' };
    if (!action) return which;
    return { elements: done(next, id, action, label), ids: [id], ...(id !== part.id && { renamed: { from: part.id, to: id } }) };
  };
  const fitting = (list: EditorElement[], byId: boolean, within = reach) =>
    nearest(
      list
        .filter((p) => (!label.value && !label.unknown) || actionAt(p, label, byId, options) !== null)
        .map((part) => ({ part, gap: gapTo(part), middle: pointGap(middle, body(part)) }))
        .filter((c) => c.gap <= within),
      options.anyOfTie,
    );
  const { name, index } = label;
  if (name && index && index !== 'i') {
    const prefixed = kindsWithPrefix(name);
    const own = prefixed.length ? parts.find((p) => p.id === name + index) : undefined;
    // 1: the part of that id; V, I and P are both id letters and quantities, and the part comes first.
    if (own) return apply(own, true);
    // 2: a quantity at the part the index names, or at the nearest whose id ends in its number.
    if (QUANTITY_OF_NAME[name]) {
      if (/^[A-Z]/.test(index)) {
        const part = parts.find((p) => p.id === index);
        return part ? apply(part, false) : which;
      }
      const numbered = parts.filter((p) => new RegExp(`^[A-Za-z]+${index}$`).test(p.id));
      const found = fitting(numbered, false, Infinity);
      if (found && found !== 'tie') return apply(found.part, false);
      if (!prefixed.length) return which;
    }
    // 1: no part of that id: the nearest of that kind takes the name.
    const found = fitting(
      parts.filter((p) => prefixed.includes(p.kind)),
      true,
    );
    return found && found !== 'tie' ? apply(found.part, true, name + index) : which;
  }
  if (!label.value && !label.unknown) return which;
  // 3 and 4: the nearest part the label means something at.
  const found = fitting(parts, false);
  return found && found !== 'tie' ? apply(found.part, false) : which;
}

const NAMES_OF_QUANTITY: Record<Target['quantity'], string[]> = { voltage: ['U', 'V', 'E'], current: ['I'], power: ['P'] };

/** What a part takes per name (`R`, `R_i`, `U`): its fields' and its targets' dimensions. */
function namesOf(part: EditorElement): Map<string, string[]> {
  const names = new Map<string, string[]>();
  const add = (name: string, dimensions: readonly string[]) => names.set(name, [...new Set([...(names.get(name) ?? []), ...dimensions])]);
  for (const field of INK_FIELDS[part.kind]) for (const name of field.names) add(name, field.dimensions);
  for (const quantity of TARGET_QUANTITIES[part.kind] ?? []) for (const name of NAMES_OF_QUANTITY[quantity]) add(name, [quantity]);
  return names;
}

/**
 * What the drawing takes for a label written in `box` (F3, `design/ink.md` §6.2): per name, the
 * dimensions its value may have at a part it may mean, as `appliedLabel` places it. Without an
 * index, the parts within reach; with one, any part of the drawing (`U_1` at the part numbered 1,
 * `V_1` at V1), by what that name takes there; its id as a name (`V_1` where V1 is) all the part
 * takes, as `V_1 = 2A` is V1's current. And whether a reading goes to a part at all, and the ids an
 * index may name.
 */
export function labelContextOf(box: Rect, elements: readonly EditorElement[], options: LabelOptions = { targets: true }): LabelContext {
  const reach = reachOf(box, options);
  const sets: Record<string, Set<string>> = {};
  const add = (key: string, dimensions: Iterable<string>) => {
    const set = (sets[key] ??= new Set());
    for (const d of dimensions) set.add(d);
  };
  for (const part of elements.filter(isPart)) {
    const names = namesOf(part);
    const near = gap(box, body(part)) <= reach;
    for (const [name, dimensions] of names) {
      if (!name.includes('_')) add(`${name}#`, dimensions);
      if (near) add(name, dimensions);
    }
    const all = [...names.values()].flat();
    if (near) add('', all);
    // Its id as a name: `V_1` at V1 takes all it takes.
    const id = /^([RCLZVIP])(\d+)$/.exec(part.id);
    if (id) add(`${id[1]}_${id[2]}`, all);
  }
  const dimensions = Object.fromEntries(Object.entries(sets).map(([key, set]) => [key, [...set]]));
  const list = [...elements];
  const fits = (label: ParsedLabel) => !('flash' in appliedLabel(label, box, list, { ...options, targets: true, anyOfTie: true }));
  return { dimensions, fits, ids: elements.filter(isPart).map((p) => p.id) };
}
