import type { TextKey } from '../i18n';
import type { CircuitElement, CircuitRequest, CircuitResponse, CircuitValue, ElementKind, KirchhoffElement, KirchhoffRequest, ReverseParameter, ReverseRequest } from '../api';
import {
  boundsOf,
  connectedPointsOf,
  freshIdOf,
  GRID,
  inside,
  isDiagonal,
  junctionDotsOf,
  NEW_WIRE,
  onPath,
  placeLocal,
  pointKey,
  rotate,
  segmentBox,
  snap,
  turnedBox,
  wireBetween,
  wirePoints,
  wireSegments,
  type Path,
  type Point,
  type Rect,
} from '../schematic/geometry';
import { cleanFrames, type Frame } from '../schematic/frames';
import { joinPoints } from '../schematic/nets';

export { GRID, inside, isDiagonal, pointKey, rotate, snap, type Point };

/**
 * The schematic as the editor keeps it, and the pure functions that turn it into a
 * `CircuitRequest`. Nodes are never typed in: two terminals are connected when they sit on the
 * same grid point, or one sits in the middle of an ideal wire, so the numbers the solver needs
 * come out of the geometry.
 */

/**
 * `ground` is the reference potential (node 0); the solver never sees it as an element. A
 * `terminal` is A or B of the Kirchhoff mode's resistance between two points, likewise no part.
 * `ink` is a note written with the pen: strokes, no terminals, nothing for the solver.
 * `source` is a circle drawn with the pen and nothing in it yet: a source whose kind its marks will
 * tell (+/−, ~, an arrow); not in any palette, and the circuit is not solved while it has one.
 */
export type EditorKind = ElementKind | 'ground' | 'terminal' | 'ink' | 'source';

/** Whether the drawing has a source whose kind is not drawn yet. */
export const hasUnfinishedSource = (elements: readonly EditorElement[]) => elements.some((e) => e.kind === 'source');

/**
 * `a`, `b` and `wiper` are filled in by [`toRequest`]; what the editor stores is the position.
 * A wire runs from (x, y) through its `bends` to (x2, y2); every other part sits at (x, y), turned by
 * `rotation` quarter turns. A resistor may also sit at 45°: then `rotation` ends in a half.
 */
export interface EditorElement extends Omit<CircuitElement, 'kind' | 'a' | 'b'> {
  kind: EditorKind;
  x: number;
  y: number;
  rotation: number;
  x2?: number;
  y2?: number;
  /** A wire's corners between its ends, in order from (x, y). */
  bends?: Point[];
  /** Kirchhoff mode: the branch this part leads runs the other way. */
  reversed?: boolean;
  /** Results this part shows on the canvas even where the switch over the canvas hides them. */
  shownAlso?: Quantity[];
  /** Electronics: the value this part's U, I or P is to reach; one part of a circuit has one. */
  target?: Target;
  /** Electronics: the field reverse solving finds (a key of `REVERSIBLE`); its typed value is ignored. */
  unknown?: string;
  /** An ink note's strokes, each as x, y pairs relative to (x, y), the middle of their box. */
  strokes?: number[][];
}

/** A target of reverse solving: a result of the part it sits on, and its value (LaTeX, with a unit). */
export interface Target {
  quantity: 'voltage' | 'current' | 'power';
  value: string;
}

export type Terminal = 'a' | 'b' | 'wiper' | 'ground' | 'terminal';

const PREFIX: Record<EditorKind, string> = {
  resistor: 'R',
  wire: 'W',
  voltageSource: 'V',
  currentSource: 'I',
  potentiometer: 'P',
  powerLoad: 'PL',
  capacitor: 'C',
  inductor: 'L',
  impedance: 'Z',
  acVoltageSource: 'V',
  acCurrentSource: 'I',
  ground: 'GND',
  terminal: 'T',
  ink: 'N',
  source: 'Q',
};

export const KIND_LABELS: Record<EditorKind, TextKey> = {
  resistor: 'kind.resistor',
  wire: 'kind.wire',
  voltageSource: 'kind.voltageSource',
  currentSource: 'kind.currentSource',
  potentiometer: 'kind.potentiometer',
  powerLoad: 'kind.powerLoad',
  capacitor: 'kind.capacitor',
  inductor: 'kind.inductor',
  impedance: 'kind.impedance',
  acVoltageSource: 'kind.acVoltageSource',
  acCurrentSource: 'kind.acCurrentSource',
  ground: 'kind.ground',
  terminal: 'kind.terminal',
  ink: 'kind.ink',
  source: 'kind.source',
};

/** Half the length of a part along its axis, so its terminals are four grid steps apart. */
export const HALF = 2 * GRID;

const LOCAL_TERMINALS: Record<Exclude<EditorKind, 'wire'>, Partial<Record<Terminal, Point>>> = {
  resistor: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
  voltageSource: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
  currentSource: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
  powerLoad: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
  capacitor: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
  inductor: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
  impedance: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
  acVoltageSource: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
  acCurrentSource: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
  potentiometer: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 }, wiper: { x: 0, y: -HALF } },
  ground: { ground: { x: 0, y: 0 } },
  terminal: { terminal: { x: 0, y: 0 } },
  ink: {},
  source: { a: { x: -HALF, y: 0 }, b: { x: HALF, y: 0 } },
};

/**
 * A resistor's turns in eighths: by 45° about its middle, or by a quarter. Only a resistor turns
 * by 45°; its terminals then sit two grid steps across and two down from the middle, so they stay
 * on the grid, and the symbol gets longer leads.
 */
export const turnedBy = (rotation: number, eighths: number) => (((rotation + eighths / 2) % 4) + 4) % 4;

/** The terminals of an element at their places on the canvas. */
export function terminals(element: EditorElement): Partial<Record<Terminal, Point>> {
  if (element.kind === 'wire') {
    return {
      a: { x: element.x, y: element.y },
      b: { x: element.x2 ?? element.x, y: element.y2 ?? element.y },
    };
  }
  const placed: Partial<Record<Terminal, Point>> = {};
  for (const [name, local] of Object.entries(LOCAL_TERMINALS[element.kind])) placed[name as Terminal] = placeLocal(element, local);
  return placed;
}

export interface Nodes {
  /** Node number by grid point; 0 is the ground. */
  byPoint: Map<string, number>;
  /** One representative point per node, where its voltage is shown. */
  pointOf: Map<number, Point>;
  /** Whether the node was chosen by a ground symbol rather than picked for lack of one. */
  grounded: boolean;
}

/** A wire without a resistance: no `rOverride` and not all of material, length and area. */
export function isIdealWire(element: EditorElement): boolean {
  const given = (key: keyof EditorElement) => {
    const value: unknown = (element as unknown as Record<string, unknown>)[key];
    return typeof value === 'string' ? value.trim() !== '' : value != null;
  };
  return element.kind === 'wire' && !given('rOverride') && !(given('material') && given('length') && given('area'));
}

/**
 * The points where a terminal or wire end is connected: where it meets another one, or sits in the
 * middle of an ideal wire. The editor draws the open dot only at the others.
 */
export function connectedPoints(elements: EditorElement[]): Set<string> {
  return connectedPointsOf(elements.flatMap(ends), idealPaths(elements));
}

/**
 * The points where three or more lines meet: terminals and wire ends, a point in the middle of an
 * ideal wire counting twice. That is where a schematic puts a filled junction dot; a corner of
 * two lines gets none. The terminals A and B are marks, not lines, and do not count.
 */
export function junctionDots(elements: EditorElement[]): Point[] {
  const lines = elements.filter((e) => e.kind !== 'terminal' && e.kind !== 'ink');
  return junctionDotsOf(lines.flatMap(ends), idealPaths(lines));
}

/** The terminals of a part, both ends of a wire. */
export const ends = (element: EditorElement) => Object.values(terminals(element)) as Point[];

/** The ideal wires as paths, from their start through their corners: they join what meets their middle. */
export const idealPaths = (elements: EditorElement[]): Path[] => elements.filter(isIdealWire).map(wirePoints);

/**
 * The drawing with every wire with corners cut into straight wires, for what knows only straight
 * ones (the Kirchhoff mode's engine, the preview of its reduction). The first piece is the wire,
 * with its id and its values; the others are ideal wires `W1#b1`, `W1#b2`, … that join it on.
 */
export function straightPieces(elements: EditorElement[]): EditorElement[] {
  return elements.flatMap((element) => {
    if (element.kind !== 'wire' || !element.bends?.length) return [element];
    const { bends: _bends, ...wire } = element;
    return wireSegments(element).map(([from, to], k): EditorElement =>
      k === 0
        ? { ...wire, x: from.x, y: from.y, x2: to.x, y2: to.y }
        : { id: `${element.id}#b${k}`, kind: 'wire', x: from.x, y: from.y, x2: to.x, y2: to.y, rotation: 0 },
    );
  });
}

/**
 * Numbers the points where terminals sit. Ground is the point of a ground symbol; without one it
 * is the negative terminal of the first voltage source, DC or AC, so a drawn source-and-load circuit
 * works without ceremony. A terminal in the middle of an ideal wire is a junction and shares the
 * node of the wire's start, of every such wire it sits on; a resistive wire is joined only at its
 * ends.
 */
export function numberNodes(elements: EditorElement[]): Nodes {
  const points = new Map<string, Point>();
  let ground: string | null = null;
  for (const element of elements) {
    if (element.kind === 'terminal' || element.kind === 'ink') continue;
    for (const [name, point] of Object.entries(terminals(element))) {
      const key = pointKey(point);
      if (!points.has(key)) points.set(key, point);
      if (element.kind === 'ground' && name === 'ground' && ground === null) ground = key;
    }
  }
  const grounded = ground !== null;
  if (ground === null) {
    const source = elements.find((e) => e.kind === 'voltageSource' || e.kind === 'acVoltageSource');
    if (source) ground = pointKey(terminals(source).b!);
  }

  // Junctions: each point inside an ideal wire joins the wire's start.
  const canonical = joinPoints(points.values(), [], idealPaths(elements));

  const byPoint = new Map<string, number>();
  const pointOf = new Map<number, Point>();
  const numberOf = new Map<string, number>();
  if (ground !== null) {
    numberOf.set(canonical(ground), 0);
    pointOf.set(0, points.get(ground)!);
  }
  let next = 1;
  for (const [key, point] of points) {
    const root = canonical(key);
    if (!numberOf.has(root)) {
      numberOf.set(root, next);
      pointOf.set(next, point);
      next += 1;
    }
    byPoint.set(key, numberOf.get(root)!);
  }
  return { byPoint, pointOf, grounded };
}

/** The editor-only fields never go to the solver. */
const EDITOR_FIELDS = ['kind', 'x', 'y', 'rotation', 'x2', 'y2', 'bends', 'reversed', 'shownAlso', 'target', 'unknown', 'strokes'] as const;

/**
 * The ID and the parameters the user typed; blank ones are left out, as missing, and so is the
 * unknown of reverse solving, unless `keepUnknown` (Kirchhoff, which has none).
 */
function parametersOf(element: EditorElement, keepUnknown = false): Record<string, unknown> {
  const parameters: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(element)) {
    if ((EDITOR_FIELDS as readonly string[]).includes(key) || (!keepUnknown && key === element.unknown)) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    parameters[key] = value;
  }
  return parameters;
}

export function toRequest(elements: EditorElement[], nodes: Nodes, precision?: number | null): CircuitRequest {
  const node = (point: Point | undefined) => (point ? (nodes.byPoint.get(pointKey(point)) ?? 0) : 0);
  const list: CircuitElement[] = [];
  for (const element of elements) {
    if (element.kind === 'ground' || element.kind === 'terminal' || element.kind === 'ink' || element.kind === 'source') continue;
    const places = terminals(element);
    const parameters = parametersOf(element);
    const entry = { ...parameters, kind: element.kind, a: node(places.a), b: node(places.b) } as CircuitElement;
    if (places.wiper) entry.wiper = node(places.wiper);
    list.push(entry);
  }
  const ids = [...nodes.pointOf.keys()].sort((p, q) => p - q);
  return { nodes: ids.length ? ids : [0], elements: list, precision: precision ?? null };
}

/** The terminals A and B of the drawing, in that order: by ID, so A before B. */
export function terminalParts(elements: EditorElement[]): EditorElement[] {
  return elements.filter((e) => e.kind === 'terminal').sort((p, q) => p.id.localeCompare(q.id));
}

/**
 * The Kirchhoff mode works the nodes out from the drawing itself, so it gets the terminals in grid
 * steps instead of node numbers. Ground symbols mean nothing there and stay behind. With both
 * terminals A and B placed, the request asks for the resistance between them.
 */
export function toKirchhoffRequest(elements: EditorElement[]): KirchhoffRequest {
  const grid = (point: Point) => ({ x: point.x / GRID, y: point.y / GRID });
  const list: KirchhoffElement[] = [];
  // The engine's wires are straight.
  for (const element of straightPieces(elements)) {
    if (element.kind === 'ground' || element.kind === 'terminal' || element.kind === 'ink' || element.kind === 'source') continue;
    const { a, b } = terminals(element);
    // Kirchhoff has no reverse solving, so a value marked as the unknown counts as typed.
    const entry = { ...parametersOf(element, true), kind: element.kind, pa: grid(a!), pb: grid(b!) } as KirchhoffElement;
    if (element.reversed) entry.reversed = true;
    list.push(entry);
  }
  const ends = terminalParts(elements);
  if (ends.length === 2) return { elements: list, terminals: [grid(ends[0]), grid(ends[1])] };
  return { elements: list };
}

/**
 * Where a junction's dot belongs: of the points joined to `anchor` by ideal wires, the one where
 * the most terminals and wires meet, the first in reading order of those. The engine names a node
 * by its first point, which may be the end of a part rather than the fork of the wires.
 */
export function junctionPoint(elements: EditorElement[], anchor: Point): Point {
  // Unlike the solver's nodes, the two ends of an ideal wire are one point here.
  const lines = elements.filter((e) => e.kind !== 'terminal' && e.kind !== 'ink').flatMap(ends);
  const ideal = idealPaths(elements);
  const root = joinPoints(lines, ideal, ideal);
  const known = new Set(lines.map(pointKey));
  const nodeOf = (point: Point) => (known.has(pointKey(point)) ? root(pointKey(point)) : undefined);
  const node = nodeOf(anchor);
  if (node === undefined) return anchor;
  const degree = new Map<string, number>();
  const count = (point: Point, by: number) => degree.set(pointKey(point), (degree.get(pointKey(point)) ?? 0) + by);
  const unique = new Map<string, Point>();
  for (const element of elements) {
    if (element.kind === 'ground' || element.kind === 'terminal' || element.kind === 'ink') continue;
    for (const point of Object.values(terminals(element)) as Point[]) {
      count(point, 1);
      unique.set(pointKey(point), point);
    }
  }
  const points = [...unique.values()];
  // A point in the middle of an ideal wire has the wire on both sides.
  for (const path of ideal) for (const point of points) if (onPath(path, point)) count(point, 2);
  let best = anchor;
  for (const point of points) {
    if (nodeOf(point) !== node) continue;
    const [d, e] = [degree.get(pointKey(point))!, degree.get(pointKey(best)) ?? 0];
    if (d > e || (d === e && (point.y < best.y || (point.y === best.y && point.x < best.x)))) best = point;
  }
  return best;
}

/** The next unused ID of a kind: R1, R2, …; the terminals are A and B. */
export function freshId(elements: EditorElement[], kind: EditorKind): string {
  const taken = new Set(elements.map((e) => e.id));
  const free = kind === 'terminal' ? ['A', 'B'].find((id) => !taken.has(id)) : undefined;
  return free ?? freshIdOf(taken, PREFIX[kind]);
}

export function newElement(elements: EditorElement[], kind: EditorKind, at: Point): EditorElement {
  const [id, place] = [freshId(elements, kind), { x: snap(at.x), y: snap(at.y) }];
  return kind === 'wire' ? wireBetween(id, place, { x: place.x + NEW_WIRE, y: place.y }) : { id, kind, ...place, rotation: 0 };
}

/** The results a part can show on the canvas, with their symbols. */
export const QUANTITIES = [
  { key: 'voltage', symbol: 'U', label: 'result.voltage' },
  { key: 'current', symbol: 'I', label: 'result.current' },
  { key: 'power', symbol: 'P', label: 'result.power' },
  { key: 'resistance', symbol: 'R', label: 'result.resistance' },
  { key: 'reactive', symbol: 'Q', label: 'result.reactive' },
  { key: 'apparent', symbol: 'S', label: 'result.apparent' },
  { key: 'impedance', symbol: 'Z', label: 'result.impedance' },
] as const satisfies readonly { key: string; symbol: string; label: TextKey }[];

export type Quantity = (typeof QUANTITIES)[number]['key'];

/** Which results the canvas shows, and whether it shows the given values; voltage, current and the given values until changed. */
export type Shown = Record<Quantity | 'given', boolean>;
export const SHOWN: Shown = { voltage: true, current: true, power: false, resistance: false, reactive: false, apparent: false, impedance: false, given: true };

/** The values typed into a part's fields, in their order: what its canvas label shows as given. */
export function givenValues(element: EditorElement, fields: Field[]): { symbol: string; latex: string }[] {
  return fields.flatMap(({ key, symbol }) => {
    const value: unknown = (element as unknown as Record<string, unknown>)[key];
    return key !== element.unknown && typeof value === 'string' && value.trim() !== '' ? [{ symbol, latex: value.trim() }] : [];
  });
}

/** The text fields the inspector offers per kind; `{,}` in a placeholder is the decimal mark. */
export interface Field {
  key: keyof CircuitElement;
  /** Its letter on the canvas, a subscript after `_`: `R_i = 0,5 Ω`. */
  symbol: string;
  label: TextKey;
  placeholder: string;
}

export const FIELDS: Record<EditorKind, Field[]> = {
  resistor: [
    { key: 'r', symbol: 'R', label: 'field.r', placeholder: '10\\Omega' },
    { key: 'ratedU', symbol: 'U_N', label: 'field.ratedU', placeholder: '230V' },
    { key: 'ratedP', symbol: 'P_N', label: 'field.ratedP', placeholder: '2000W' },
  ],
  wire: [
    { key: 'length', symbol: 'l', label: 'field.length', placeholder: '100m' },
    { key: 'area', symbol: 'A', label: 'field.area', placeholder: '2mm^2' },
    { key: 'temp', symbol: 'ϑ', label: 'field.temp', placeholder: '20°C' },
    { key: 'rOverride', symbol: 'R', label: 'field.rOverride', placeholder: '0{,}1\\Omega' },
    { key: 'lPerM', symbol: "L'", label: 'field.lPerM', placeholder: '0{,}8\\mu H/m' },
    { key: 'cPerM', symbol: "C'", label: 'field.cPerM', placeholder: '10pF/m' },
  ],
  voltageSource: [
    { key: 'u', symbol: 'U', label: 'field.u', placeholder: '230V' },
    { key: 'internalResistance', symbol: 'R_i', label: 'field.internalResistance', placeholder: '0{,}5\\Omega' },
  ],
  currentSource: [
    { key: 'i', symbol: 'I', label: 'field.i', placeholder: '2A' },
    { key: 'internalConductance', symbol: 'G_i', label: 'field.internalConductance', placeholder: '1mS' },
  ],
  potentiometer: [
    { key: 'rTotal', symbol: 'R', label: 'field.rTotal', placeholder: '10k\\Omega' },
    { key: 'position', symbol: 'x', label: 'field.position', placeholder: '0{,}25' },
  ],
  powerLoad: [{ key: 'p', symbol: 'P', label: 'field.p', placeholder: '500W' }],
  capacitor: [{ key: 'c', symbol: 'C', label: 'field.c', placeholder: '10\\mu F' }],
  inductor: [{ key: 'l', symbol: 'L', label: 'field.l', placeholder: '10mH' }],
  impedance: [{ key: 'z', symbol: 'Z', label: 'field.z', placeholder: '3+4j\\,\\Omega' }],
  acVoltageSource: [
    { key: 'u', symbol: 'U', label: 'field.u', placeholder: '230V' },
    { key: 'f', symbol: 'f', label: 'field.f', placeholder: '50Hz' },
    { key: 'phase', symbol: 'φ', label: 'field.phase', placeholder: '0°' },
    { key: 'internalResistance', symbol: 'R_i', label: 'field.internalResistance', placeholder: '0{,}5\\Omega' },
  ],
  acCurrentSource: [
    { key: 'i', symbol: 'I', label: 'field.i', placeholder: '1A' },
    { key: 'f', symbol: 'f', label: 'field.f', placeholder: '50Hz' },
    { key: 'phase', symbol: 'φ', label: 'field.phase', placeholder: '0°' },
    { key: 'internalConductance', symbol: 'G_i', label: 'field.internalConductance', placeholder: '1mS' },
  ],
  ground: [],
  terminal: [],
  ink: [],
  source: [],
};

/**
 * A field a written label sets (plans/hand-drawn-circuits.md D5): the names it goes by (`R_i` for an
 * index) and the dimensions its value may have (`ink/units.json`). A key of `FIELDS` of its kind.
 */
export interface InkField {
  key: keyof CircuitElement;
  names: readonly string[];
  dimensions: readonly string[];
}

const SOURCE_U: InkField = { key: 'u', names: ['U', 'V', 'E'], dimensions: ['voltage'] };
const SOURCE_RI: InkField = { key: 'internalResistance', names: ['R_i'], dimensions: ['resistance'] };
const AC: InkField[] = [
  { key: 'f', names: ['f'], dimensions: ['frequency'] },
  { key: 'phase', names: ['φ'], dimensions: ['angle'] },
];

/** The fields ink writes, per kind; the results it makes targets of are `TARGET_QUANTITIES`. */
export const INK_FIELDS: Record<EditorKind, InkField[]> = {
  resistor: [{ key: 'r', names: ['R'], dimensions: ['resistance'] }],
  potentiometer: [{ key: 'rTotal', names: ['R'], dimensions: ['resistance'] }],
  voltageSource: [SOURCE_U, SOURCE_RI],
  currentSource: [{ key: 'i', names: ['I'], dimensions: ['current'] }],
  powerLoad: [{ key: 'p', names: ['P'], dimensions: ['power'] }],
  capacitor: [{ key: 'c', names: ['C'], dimensions: ['capacitance'] }],
  inductor: [{ key: 'l', names: ['L'], dimensions: ['inductance'] }],
  impedance: [{ key: 'z', names: ['Z'], dimensions: ['impedance', 'resistance'] }],
  acVoltageSource: [SOURCE_U, ...AC, SOURCE_RI],
  acCurrentSource: [{ key: 'i', names: ['I'], dimensions: ['current'] }, ...AC],
  // Wire labels (material, length, area) are Later.
  wire: [],
  ground: [],
  terminal: [],
  ink: [],
  source: [],
};

/** The kinds whose ids start with `prefix`: `R` → resistor, `V` → both voltage sources. */
export const kindsWithPrefix = (prefix: string): EditorKind[] => (Object.keys(PREFIX) as EditorKind[]).filter((kind) => PREFIX[kind] === prefix);

/** The Kirchhoff mode's wires are ideal, so they have no fields. */
export const IDEAL_FIELDS: Record<EditorKind, Field[]> = { ...FIELDS, wire: [] };

export const MATERIALS: { id: string; label: TextKey }[] = [
  { id: 'copper', label: 'material.copper' },
  { id: 'aluminium', label: 'material.aluminium' },
  { id: 'silver', label: 'material.silver' },
  { id: 'gold', label: 'material.gold' },
  { id: 'iron', label: 'material.iron' },
  { id: 'constantan', label: 'material.constantan' },
  { id: 'brass', label: 'material.brass' },
];

// ---- What the labels keep clear of (`schematic/labels.ts`).

/** Half the size of a part's body across its axis and along it, as `Symbol` draws it. */
const BODY: Partial<Record<EditorElement['kind'], { along: number; across: number }>> = {
  resistor: { along: 20, across: 7 },
  potentiometer: { along: 20, across: 7 },
  voltageSource: { along: 14, across: 14 },
  currentSource: { along: 14, across: 14 },
  powerLoad: { along: 14, across: 14 },
  capacitor: { along: 6, across: 14 },
  inductor: { along: 20, across: 7 },
  impedance: { along: 20, across: 7 },
  acVoltageSource: { along: 14, across: 14 },
  acCurrentSource: { along: 14, across: 14 },
  source: { along: 14, across: 14 },
};

/** The box of an ink note's strokes in its own coordinates, unturned; a point for a note without any. */
export function strokesBox(strokes: number[][] | undefined): Rect {
  const [xs, ys] = [[] as number[], [] as number[]];
  for (const stroke of strokes ?? []) {
    for (let k = 0; k + 1 < stroke.length; k += 2) {
      xs.push(stroke[k]);
      ys.push(stroke[k + 1]);
    }
  }
  if (!xs.length) return { x: 0, y: 0, w: 0, h: 0 };
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return { x: left, y: top, w: Math.max(...xs) - left, h: Math.max(...ys) - top };
}

/** The drawn body of a part: the symbol without its leads, a wire's line, a ground's bars, a note's strokes. */
export function body(element: EditorElement): Rect {
  if (element.kind === 'wire') return boundsOf(wireSegments(element).map(([a, b]) => segmentBox(a, b, 2)));
  if (element.kind === 'ground') return turnedBox(element, [{ x: -12, y: 0 }, { x: 12, y: 19 }]);
  if (element.kind === 'terminal') return turnedBox(element, [{ x: -7, y: -7 }, { x: 22, y: 7 }]);
  if (element.kind === 'ink') {
    const { x, y, w, h } = strokesBox(element.strokes);
    return turnedBox(element, [{ x, y }, { x: x + w, y: y + h }]);
  }
  const { along, across } = BODY[element.kind]!;
  return turnedBox(element, [{ x: -along, y: -across }, { x: along, y: across }]);
}

/** What the labels must keep clear of: the bodies and leads of the parts, the wires, the terminals. */
export function obstacles(elements: EditorElement[]): Rect[] {
  const rects: Rect[] = [];
  for (const element of elements) {
    const places = terminals(element);
    for (const point of Object.values(places) as Point[]) rects.push(segmentBox(point, point, 5));
    rects.push(body(element));
    if (element.kind === 'wire' || element.kind === 'ground' || element.kind === 'terminal' || element.kind === 'ink') continue;
    const lead = isDiagonal(element.rotation) ? HALF * Math.SQRT2 : HALF;
    rects.push(turnedBox(element, [{ x: -lead, y: -2 }, { x: lead, y: 2 }]));
    if (places.wiper) rects.push(turnedBox(element, [{ x: -4, y: -HALF }, { x: 4, y: 0 }]));
  }
  return rects;
}

/** The version of the circuit file; the backend refuses any other. */
export const FILE_VERSION = 1;

/**
 * The file holds the circuit as the editor keeps it, in the structure of a `CircuitRequest`
 * (nodes, elements with their parameter texts, node numbers filled in) plus the editor's
 * positions and a version.
 */
export function toFile(elements: EditorElement[], frames: Frame[] = []) {
  const nodes = numberNodes(elements);
  // Frames ride along for the editor only; a file without any has no `frames`.
  const kept = cleanFrames(frames, elements);
  const request = toRequest(elements, nodes);
  const placed = new Map(elements.map((e) => [e.id, e]));
  const solverElements = new Map(request.elements.map((e) => [e.id, e]));
  return {
    version: FILE_VERSION,
    nodes: request.nodes,
    elements: elements.map((element) => {
      // Ground has no place in a request, but the file keeps it like any other part.
      const entry = solverElements.get(element.id) ?? { a: 0, b: 0 };
      return { ...entry, ...placed.get(element.id), a: entry.a, b: entry.b };
    }),
    ...(kept.length ? { frames: kept } : {}),
  };
}

/** The component frames of a file; none in a file without them. */
export function framesFromFile(file: unknown): Frame[] {
  const { frames } = file as { frames?: unknown };
  if (!Array.isArray(frames)) return [];
  return frames.flatMap((frame): Frame[] => {
    if (typeof frame !== 'object' || frame === null) return [];
    const { id, label, members, terminals, closed, box } = frame as Partial<Frame>;
    if (typeof id !== 'string' || !Array.isArray(members)) return [];
    return [
      {
        id,
        label: typeof label === 'string' ? label : '',
        members: members.filter((m): m is string => typeof m === 'string'),
        terminals: Array.isArray(terminals) ? terminals.filter((t) => typeof t?.part === 'string' && Number.isInteger(t.pin)) : [],
        ...(closed ? { closed: true } : {}),
        ...(box && [box.x, box.y, box.w, box.h].every(Number.isFinite) ? { box } : {}),
      },
    ];
  });
}

/** The editor's elements from a file the backend has already checked. */
export function fromFile(file: unknown): EditorElement[] {
  const { elements } = file as { elements: (EditorElement & { a?: number; b?: number; wiper?: number })[] };
  // Node numbers are derived from the positions again, so they are not carried over.
  return elements.map(({ a: _a, b: _b, wiper: _wiper, rotation, ...rest }) => ({
    ...rest,
    rotation: typeof rotation === 'number' ? rotation : 0,
  }));
}

/** The fields reverse solving can find, per kind, with the engine's name of each. */
export const REVERSIBLE: Partial<Record<EditorKind, Partial<Record<keyof CircuitElement, ReverseParameter>>>> = {
  resistor: { r: 'resistance' },
  wire: { rOverride: 'resistance', length: 'length', area: 'area' },
  voltageSource: { u: 'voltage' },
  currentSource: { i: 'current' },
  powerLoad: { p: 'power' },
  potentiometer: { rTotal: 'totalResistance', position: 'position' },
  capacitor: { c: 'capacitance' },
  inductor: { l: 'inductance' },
  acVoltageSource: { u: 'voltage', f: 'frequency' },
  acCurrentSource: { i: 'current', f: 'frequency' },
};

/** The engine's name of a field reverse solving can find in this part, or null. */
export function reverseParameter(element: EditorElement, key: string): ReverseParameter | null {
  return (REVERSIBLE[element.kind] as Record<string, ReverseParameter> | undefined)?.[key] ?? null;
}

const blank = (element: EditorElement, key: string) => {
  const value: unknown = (element as unknown as Record<string, unknown>)[key];
  return typeof value !== 'string' || value.trim() === '';
};

/**
 * The fields of a part that are blank and could be solved for, when none is marked. A wire is
 * left out (an ideal one has all of them blank), and so is a resistor given by its rating.
 */
function blankReversible(element: EditorElement): string[] {
  if (element.kind === 'wire') return [];
  if (element.kind === 'resistor' && !(blank(element, 'ratedU') && blank(element, 'ratedP'))) return [];
  return Object.keys(REVERSIBLE[element.kind] ?? {}).filter((key) => blank(element, key));
}

/**
 * The reverse request of a circuit: its one target, met by its one unknown. The unknown is the
 * field marked as such, or else the circuit's only blank field that could be solved for. Null
 * without a target; otherwise the request, or why there is none.
 */
export function reverseOf(elements: EditorElement[]): { request: ReverseRequest } | { reason: TextKey } | null {
  const targets = elements.filter((e) => e.target && e.target.value.trim() !== '');
  if (targets.length === 0) return null;
  if (targets.length > 1) return { reason: 'target.several' };
  const marked = elements.filter((e) => e.unknown !== undefined);
  let unknown: { element: EditorElement; key: string };
  if (marked.length > 1) return { reason: 'target.unknowns' };
  if (marked.length === 1) {
    unknown = { element: marked[0], key: marked[0].unknown! };
  } else {
    const blanks = elements.flatMap((element) => blankReversible(element).map((key) => ({ element, key })));
    if (blanks.length === 0) return { reason: 'target.noBlank' };
    if (blanks.length > 1) return { reason: 'target.severalBlank' };
    unknown = blanks[0];
  }
  const parameter = reverseParameter(unknown.element, unknown.key);
  if (!parameter) return { reason: 'target.notReversible' };
  const [part] = targets;
  const { quantity, value } = part.target!;
  return { request: { element: unknown.element.id, parameter, measure: { kind: quantity, element: part.id }, value: value.trim() } };
}

/** The results a part's target can be: its U, I and P, less the one it is given by. A wire has none. */
export const TARGET_QUANTITIES: Partial<Record<EditorKind, Target['quantity'][]>> = {
  resistor: ['voltage', 'current', 'power'],
  potentiometer: ['voltage', 'current', 'power'],
  capacitor: ['voltage', 'current', 'power'],
  inductor: ['voltage', 'current', 'power'],
  impedance: ['voltage', 'current', 'power'],
  voltageSource: ['current', 'power'],
  acVoltageSource: ['current', 'power'],
  currentSource: ['voltage', 'power'],
  acCurrentSource: ['voltage', 'power'],
  powerLoad: ['voltage', 'current'],
};

/** The letter of a target's quantity on the canvas. */
export const TARGET_SYMBOL: Record<Target['quantity'], string> = { voltage: 'U', current: 'I', power: 'P' };

/** A part without one of its fields. */
function without(element: EditorElement, key: 'target' | 'unknown'): EditorElement {
  if (!(key in element)) return element;
  const { [key]: _gone, ...rest } = element;
  return rest;
}

/** The drawing with `target` on part `id`, or none there; a circuit has one, so every other is cleared. */
export function withTarget(elements: EditorElement[], id: string, target: Target | undefined): EditorElement[] {
  return elements.map((e) => (e.id === id ? (target ? { ...e, target } : without(e, 'target')) : without(e, 'target')));
}

/** The drawing with field `key` of part `id` marked as the unknown, or none; any other mark is cleared. */
export function withUnknown(elements: EditorElement[], id: string, key: string | undefined): EditorElement[] {
  return elements.map((e) => (e.id === id && key ? { ...e, unknown: key } : without(e, 'unknown')));
}

/** A value reverse solving found: the part, its field, and the value. */
export interface Found {
  element: string;
  key: string;
  value: CircuitValue;
}

/** The field of a part reverse solving found, from the engine's answer; null without one. */
export function foundOf(elements: EditorElement[], reverse: CircuitResponse['reverse'] | undefined): Found | null {
  if (!reverse) return null;
  const element = elements.find((e) => e.id === reverse.element);
  const fields = element && (REVERSIBLE[element.kind] as Record<string, ReverseParameter> | undefined);
  const key = fields && Object.keys(fields).find((k) => fields[k] === reverse.parameter);
  return key ? { element: reverse.element, key, value: reverse.value } : null;
}

/** The found value written into its field, with the target and the unknown cleared: one step. */
export function withFound(elements: EditorElement[], found: Found): EditorElement[] {
  const value = found.value.result;
  return elements.map((e) => {
    const cleared = without(without(e, 'target'), 'unknown');
    return e.id === found.element && value ? { ...cleared, [found.key]: value } : cleared;
  });
}
