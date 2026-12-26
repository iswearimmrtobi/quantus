import { invoke } from '@tauri-apps/api/core';

/** The engine contract (spec §5) as the renderer sees it. */

export type StepKind = 'symbolic' | 'substituted' | 'result' | 'algebraic' | 'note';

export interface Step {
  kind: StepKind;
  latex: string;
  rule?: string;
  explanation?: string;
  before?: string;
  after?: string;
}

export interface Variable {
  key: string;
  symbol: string;
  latex: string;
  value: string;
  unit: string;
}

export interface Calculation {
  input: string;
  latex: string;
  result: string;
  steps: Step[];
  alignBlock: string;
  value: string;
  /** Imaginary part of a complex result; `value` is then the real part. */
  imaginary?: string;
  unit: string;
  quantityName: string | null;
  dimension: string;
  variable: Variable | null;
  domainRestrictions?: string[];
  warning?: string;
  /** The unit of the result in LaTeX, empty for a plain number; what ENG keeps after the value. */
  unitLatex: string;
  /** The other ways to write the result, for the form switch; absent when there are none. */
  forms?: ResultForm[];
  /** The bits of a Basis-N result; absent in the other modes. */
  bits?: BitView;
}

/** What `quantus_core::basen::BitView` serialises to. */
export interface BitView {
  width: WordSize;
  signed: boolean;
  /** `'0'` and `'1'`, the most significant bit first. */
  bits: string;
  /** At 32 and 64 bits, the pattern read as a float. */
  ieee?: IeeeView;
}

/** What `quantus_core::ieee754::IeeeView` serialises to. */
export interface IeeeView {
  sign: boolean;
  exponentBits: string;
  /** Without the bias; absent for infinity and NaN. */
  exponent?: number | null;
  mantissaBits: string;
  class: 'normal' | 'subnormal' | 'zero' | 'infinity' | 'nan';
  /** The exact value as LaTeX. */
  exact: string;
  /** The number typed into `f32(…)`/`f64(…)`, as LaTeX. */
  typed?: string;
  /** exact − typed, as LaTeX. */
  error?: string;
}

export type FormKind =
  | 'fraction'
  | 'mixedFraction'
  | 'recurring'
  | 'decimal'
  | 'exact'
  | 'primeFactors'
  | 'sexagesimal'
  | 'rectangular'
  | 'polar'
  | 'dec'
  | 'hex'
  | 'bin'
  | 'oct'
  | 'bits';

/** What `quantus_core::forms::ResultForm` serialises to. */
export interface ResultForm {
  kind: FormKind;
  latex: string;
}

/** A letter of an input that has no value yet (CALC, SOLVE). */
export interface FreeVariable {
  key: string;
  symbol: string;
}

/** A value for a letter, in LaTeX. */
export interface Assignment {
  key: string;
  latex: string;
}

export interface ConstantInfo {
  key: string;
  /** What the picker inserts: `c_{0}`. */
  latex: string;
  name: string;
  /** The value with its unit in LaTeX, to 12 digits. */
  value: string;
}

export interface ConstantCategory {
  category: string;
  name: string;
  constants: ConstantInfo[];
}

/** Units a conversion can aim at, by category. */
export interface UnitCategory {
  name: string;
  units: UnitInfo[];
}

/** A target unit: the LaTeX after `\blacktriangleright` and its name in the set language. */
export interface UnitInfo {
  latex: string;
  name: string;
}

/**
 * A hit of the quick search: a unit goes in after `\blacktriangleright`, a constant as it is, a
 * function with its empty slots as placeholders, a prefix upright.
 */
export interface LibraryHit {
  kind: 'constant' | 'unit' | 'function' | 'prefix';
  /** For a function the handheld's template with empty slots: `\sin()`, `\binom{}{}`. */
  latex: string;
  name: string;
  /**
   * The value with unit for a constant and the power of ten for a prefix (LaTeX), the category
   * for a unit or a function.
   */
  detail: string;
}

/** A session as the session menu lists it; times are UTC milliseconds. */
export interface SessionInfo {
  id: string;
  name: string;
  created: number | null;
  lastUsed: number | null;
  /** How many calculations its history holds. */
  entries: number;
}

/** What a session keeps of the modes with their own input; the desktop fills `linear`. */
export interface ModeInputs {
  linear?: LinearSystemRequest | null;
  geometry?: GeometryRequest | null;
  logic?: LogicRequest | null;
  [mode: string]: unknown;
}

/** One calculation of a session's history, oldest first. */
export interface HistoryEntry {
  input: string;
  response: Calculation;
  at?: number;
}

/** One line of a solution block: an optional sentence and an equation. */
export interface WriteupLine {
  kind: 'law' | 'rearranged' | 'substituted' | 'result' | 'unitCheck' | 'step' | 'figure';
  text?: string;
  latex: string;
}

export interface WriteupBlock {
  target: string;
  /** A later calculation uses it: a step on the way, not wanted. */
  intermediate: boolean;
  lines: WriteupLine[];
}

/** The session written up as given, wanted and solution (Gegeben / Gesucht / Lösung). */
export interface Writeup {
  given: string[];
  wanted: string[];
  blocks: WriteupBlock[];
  /** All of it as LaTeX for amsmath, to copy. */
  latex: string;
  /** All of it as Markdown with `$…$` math, to copy. */
  markdown: string;
}

export type ElementKind =
  | 'resistor'
  | 'wire'
  | 'voltageSource'
  | 'currentSource'
  | 'potentiometer'
  | 'powerLoad'
  | 'capacitor'
  | 'inductor'
  | 'impedance'
  | 'acVoltageSource'
  | 'acCurrentSource';

/**
 * One element of a circuit as `CircuitRequest` takes it. Parameters are the text the user typed
 * (`"2mm^2"`); blank or absent means missing. x, y and rotation belong to the editor and are
 * ignored by the solver.
 */
export interface CircuitElement {
  id: string;
  kind: ElementKind;
  a: number;
  b: number;
  wiper?: number;
  r?: string;
  /** A resistor's rating instead of `r`: rated voltage and power, `R = U_N² / P_N`. */
  ratedU?: string;
  ratedP?: string;
  material?: string;
  length?: string;
  area?: string;
  temp?: string;
  rOverride?: string;
  lPerM?: string;
  cPerM?: string;
  u?: string;
  internalResistance?: string;
  i?: string;
  internalConductance?: string;
  rTotal?: string;
  position?: string;
  p?: string;
  /** A capacitor's capacitance. */
  c?: string;
  /** An inductor's inductance. */
  l?: string;
  /** An impedance, possibly complex: `3+4j`, `5\\angle 30°`. */
  z?: string;
  /** An AC source's frequency and phase; a plain phase is in degrees. */
  f?: string;
  phase?: string;
  x?: number;
  y?: number;
  rotation?: number;
}

export type ReverseParameter =
  | 'resistance'
  | 'length'
  | 'area'
  | 'voltage'
  | 'current'
  | 'power'
  | 'totalResistance'
  | 'position'
  | 'capacitance'
  | 'inductance'
  | 'frequency';

export interface ReverseRequest {
  element: string;
  parameter: ReverseParameter;
  measure: {
    kind: 'nodeVoltage' | 'voltage' | 'current' | 'power' | 'relativeDrop';
    node?: number;
    element?: string;
    elements?: string[];
    source?: string;
  };
  value: string;
}

export interface CircuitRequest {
  nodes: number[];
  elements: CircuitElement[];
  reverse?: ReverseRequest | null;
  precision?: number | null;
}

/**
 * A computed value. `relative` is the value for a source of one unit, because the source has no
 * value; `text` is the German reading of a relative or unknown one ("Unbekannt: …").
 */
export interface CircuitValue {
  status: 'known' | 'relative' | 'unknown';
  result: string | null;
  value: string | null;
  unit: string | null;
  source: string | null;
  text: string | null;
  /**
   * The phase of a phasor in an AC circuit, LaTeX in degrees (`-45^{\\circ}`); `result` and
   * `value` are then its magnitude. Left out in a DC circuit.
   */
  phase?: string | null;
  /** The phase in degrees, in full precision, unformatted. */
  phaseValue?: string | null;
}

/** An element at one frequency of a circuit with several; `reactive` is left out at 0 Hz. */
export interface CircuitHarmonic {
  frequency: CircuitValue;
  voltage: CircuitValue;
  current: CircuitValue;
  power: CircuitValue;
  reactive?: CircuitValue;
}

/** A standard value, and its deviation standard / given − 1 as a percentage (unit `%`). */
export interface StandardValue {
  value: CircuitValue;
  deviation: CircuitValue;
}

/** The nearest standard value in each E series. */
export interface CircuitStandard {
  e12: StandardValue;
  e24: StandardValue;
  e96: StandardValue;
}

export interface CircuitResponse {
  nodes: {
    id: number;
    voltage: CircuitValue;
    /** The voltage at each frequency, when there are several. */
    harmonics?: { frequency: CircuitValue; voltage: CircuitValue }[];
  }[];
  elements: {
    id: string;
    voltage: CircuitValue;
    current: CircuitValue;
    power: CircuitValue;
    /** Given, or U/I; `null` for a source. */
    resistance: CircuitValue | null;
    notes: string[];
    /** Reactive power Q and apparent power S; left out in a DC circuit. */
    reactive?: CircuitValue;
    apparent?: CircuitValue;
    /** U/I of a passive part, in an AC circuit with one frequency. */
    impedance?: CircuitValue;
    /** The values at each frequency, when there are several; the values above are then the totals. */
    harmonics?: CircuitHarmonic[];
    /** The standard values nearest to a given R, C or L; left out for every other part. */
    standard?: CircuitStandard;
  }[];
  /** The parameter found; the values above are those with it. */
  reverse: { element: string; parameter: ReverseParameter; value: CircuitValue } | null;
  /** The distinct frequencies of the sources, when there is AC. */
  frequencies?: CircuitValue[];
}

/** What a sweep or a reverse solve looks at: a node's potential, or an element's U, I or P. */
export type Measure = ReverseRequest['measure'];

/** The frequency response H = output / input of a circuit, the input an AC source of 1 ∠ 0°. */
export interface SweepRequest {
  circuit: CircuitRequest;
  /** The ID of an AC source; the other sources are switched off. */
  input: string;
  /** A node voltage, or the voltage or current of an element. */
  output: Measure;
  /** The range as typed, with its unit: `10Hz`, `1MHz`. */
  from: string;
  to: string;
  /** Points per decade, 1 to 200. */
  perDecade: number;
}

/** A cutoff (|H| 3 dB under its maximum) or a resonance, solved exactly at the calculator's precision. */
export interface SweepMark {
  kind: 'cutoff' | 'resonance';
  frequency: CircuitValue;
  /** |H| in dB. */
  magnitude: CircuitValue;
  /** φ in degrees. */
  phase: CircuitValue;
}

/** The curve for plotting: `frequency` in Hz, `magnitude` = 20·log10|H| in dB, `phase` in degrees, unwrapped. */
export interface SweepResponse {
  frequency: number[];
  magnitude: number[];
  phase: number[];
  /** In ascending order of frequency. */
  marks: SweepMark[];
  /** Q = f_0/B and B = f_hi − f_lo of the one resonance with a cutoff on each side. */
  quality: CircuitValue | null;
  bandwidth: CircuitValue | null;
}

/** A grid point, in grid steps. */
export interface GridPoint {
  x: number;
  y: number;
}

/**
 * A part as the Kirchhoff mode takes it: the parameters of a `CircuitElement`, and instead of
 * node numbers the grid points of its terminals. The engine works the nodes out itself.
 */
export interface KirchhoffElement extends Omit<CircuitElement, 'kind' | 'a' | 'b'> {
  kind: ElementKind | 'ground';
  pa: GridPoint;
  pb: GridPoint;
  /** Flips the reference direction of the branch this part leads. */
  reversed?: boolean;
}

export interface KirchhoffRequest {
  elements: KirchhoffElement[];
  precision?: number | null;
  /** The grid points of A and B: then the answer is the resistance between them. */
  terminals?: [GridPoint, GridPoint] | null;
  /** The learner's own arrows and loops: the response's `learner` writes the rules in them. */
  learner?: LearnerRequest | null;
}

/** An arrow beside a part or wire; `forward` if it points from terminal `a` to `b`. */
export interface LearnerArrow {
  id: string;
  forward: boolean;
}

/** The learner's conventions: current and voltage arrows, voltages between two grid points, loops. */
export interface LearnerRequest {
  currents?: LearnerArrow[];
  voltages?: LearnerArrow[];
  spans?: { from: GridPoint; to: GridPoint; name: string }[];
  /** A loop as the parts (and wires) around it and its turn on the screen. */
  loops?: { members: string[]; clockwise: boolean }[];
}

/** `id`: the part for a loop term, the current for a junction term; `arrow`: drawn by the learner. */
export interface LearnerTerm {
  latex: string;
  minus: boolean;
  id: string;
  arrow: boolean;
}

/** The quantity an arrow stands for, its value in the arrow's direction, or why it is not taken. */
export interface LearnerArrowResult {
  name: string;
  branch: number | null;
  value: CircuitValue | null;
  error: string | null;
}

/** The rules in the learner's conventions (`quantus_core::kirchhoff::learner::LearnerResponse`). */
export interface LearnerResult {
  branches: { current: string; members: KirchhoffMember[]; arrows: number[]; conflict: boolean; value: CircuitValue | null }[];
  currents: LearnerArrowResult[];
  voltages: LearnerArrowResult[];
  spans: LearnerArrowResult[];
  junctions: { name: string; anchor: GridPoint; points: GridPoint[]; terms: LearnerTerm[]; latex: string; dropped: boolean }[];
  loops: { members: KirchhoffMember[]; terms: LearnerTerm[]; latex: string; currents: string; independent: boolean; error: string | null }[];
  /** Independent loops the circuit needs. */
  needed: number;
  independent: boolean;
  enough: boolean;
}

/** A part in a branch or loop; `forward` if it is passed from `a` to `b`. */
export interface KirchhoffMember {
  id: string;
  /** A source's internal resistance, which has no part of its own on the canvas. */
  internal: boolean;
  forward: boolean;
}

/** What `quantus_core::api::EquationCheckRequest` takes: symbols and expressions in LaTeX. */
export interface EquationCheckRequest {
  equation: string;
  /** The equations that hold; the typed one is right if it is one of them. */
  expected: string[];
  /** Quantities that stand for an expression: `U_{R1}` → `R_{1} I_{1}`. */
  definitions?: Record<string, string>;
  /** Known values in SI units without a unit, tried when the symbols alone do not match. */
  values?: Record<string, string>;
}

/** What `quantus_core::api::EquationCheckResponse` serialises to. */
export interface EquationCheck {
  verdict: 'right' | 'noEquation' | 'unknownSymbols' | 'sign' | 'extra' | 'missing' | 'wrong' | 'cannotTell';
  /** The expected equation it is, or is closest to. */
  expected: number | null;
  /** The term that is off: as typed for `sign` and `extra`, as expected for `missing`. */
  term: string | null;
  /** Quantities none of the expected equations know. */
  symbols: string[];
}

/** What `quantus_core::api::KirchhoffResponse` serialises to. */
export interface Kirchhoff {
  junctions: { name: string; anchor: GridPoint; symbolic: string; numeric: string; dropped: boolean }[];
  /** Clockwise; the anchor lies inside the loop, in grid steps (not necessarily whole). */
  loops: { name: string; anchor: GridPoint; members: KirchhoffMember[]; symbolic: string; numeric: string }[];
  /** `current` is `I_{1}`, or a current source's, signed: `-I_{q,2}`. */
  branches: { current: string; members: KirchhoffMember[]; lead: string }[];
  unknowns: string[];
  matrix: string[][];
  steps: Step[];
  result: string[];
  /** U, I and P per part, empty without a solution. */
  elements: CircuitResponse['elements'];
  powerBalance: { generated: CircuitValue; consumed: CircuitValue; latex: string } | null;
  notes: string[];
  alignBlock: string;
  /** The equations have no single solution; the steps end where that shows. */
  error: string | null;
  /** The resistance between A and B; each merge names the parts it stands for, in step order. */
  equivalent: { latex: string; resistance: CircuitValue; merges: MergeStep[] } | null;
  /**
   * With sources in the circuit, what it is between A and B: the open-circuit voltage, the
   * resistance with the sources set to zero, and the short-circuit current from A to B.
   */
  source?: { voltage: CircuitValue; resistance: CircuitValue; current: CircuitValue; latex: string } | null;
  /** For a request with `learner`. */
  learner?: LearnerResult | null;
}

/**
 * A point or vector in a form: its coordinate cells (two or three, an empty one is 0), or one
 * LaTeX entry such as `A`, `(1|2|3)`, `\vec{a}` or `B - A`.
 */
export type GeometryEntry = string[] | string;

/** How an object of the Geometry scene is given; numbers are LaTeX, `sphere`/`plane` of a cut are names. */
export type GeometryShape =
  | { kind: 'point'; at: GeometryEntry }
  | { kind: 'vector'; value: GeometryEntry }
  | { kind: 'line'; support: GeometryEntry; direction: GeometryEntry }
  | { kind: 'lineThrough'; a: GeometryEntry; b: GeometryEntry }
  | { kind: 'plane'; support: GeometryEntry; u: GeometryEntry; v: GeometryEntry }
  | { kind: 'planeNormal'; support: GeometryEntry; normal: GeometryEntry }
  | { kind: 'planeThrough'; a: GeometryEntry; b: GeometryEntry; c: GeometryEntry }
  | { kind: 'planeCoordinate'; a: string; b: string; c: string; d: string }
  | { kind: 'sphere'; centre: GeometryEntry; radius: string }
  | { kind: 'sphereThrough'; centre: GeometryEntry; point: GeometryEntry }
  | { kind: 'sphereFour'; a: GeometryEntry; b: GeometryEntry; c: GeometryEntry; d: GeometryEntry }
  | { kind: 'circle'; centre: GeometryEntry; radius: string; normal?: GeometryEntry | null }
  | { kind: 'circleCut'; sphere: string; plane: string }
  /** One typed line with its name: `A(1|2|3)`, `g: X = A + \lambda \vec{u}`, `E: 2x + y = 3`. */
  | { kind: 'typed'; latex: string };

/** A named object; a typed one takes its name from the line. A hidden one is built but not drawn. */
export type GeometryObject = GeometryShape & { name?: string; hidden?: boolean };

export type GeometryMeasure = 'length' | 'surface' | 'volume' | 'circumference' | 'area';
export type PlaneForm = 'parameter' | 'normal' | 'coordinate';

/** What is asked about the scene; objects by name, a vector also as `\vec{a}`. */
export type GeometryTask =
  | { kind: 'relation' | 'distance' | 'angle' | 'midpoint'; a: string; b: string }
  | { kind: 'convert'; plane: string; form: PlaneForm }
  | { kind: 'foot'; point: string; onto: string }
  | { kind: 'reflect'; point: string; mirror: string }
  | { kind: 'tangent'; object: string; point: string }
  | { kind: 'measure'; object: string; measure: GeometryMeasure }
  | { kind: 'evaluate'; latex: string };

export interface GeometryRequest {
  scene: { objects: GeometryObject[] };
  task?: GeometryTask | null;
}

export type GeometryKind = 'point' | 'vector' | 'line' | 'plane' | 'sphere' | 'circle';

/** What `quantus_core::api::GeometryResponse` serialises to. */
export interface Geometry {
  /** In scene order; `kind` is `typed` for a typed line that could not be read. */
  objects: { name: string; kind: GeometryKind | 'typed'; latex: string; steps: Step[]; error: string | null }[];
  task: {
    /** The result lines: the point, the equation, the relation, the angle. */
    result: string[];
    /** For a relation: `intersecting`, `skew`, `parallel`, `tangent`, `inside`, `on`, … */
    relation: string | null;
    steps: Step[];
    alignBlock: string;
    error: string | null;
  } | null;
}

/** A request for the 3D view: the camera's angles in radians, and a zoom on top of the fit. */
export interface GeometryViewRequest {
  scene: { objects: GeometryObject[] };
  yaw: number;
  pitch: number;
  zoom: number;
  hatch?: boolean;
  /** A task whose answer is drawn on top of the scene. */
  task?: GeometryTask | null;
}

/** A point on the screen in view units, y up; the fitted box lies inside the unit circle. */
export type ViewPoint = [number, number];
/** `result` is a line of a task's answer, `guide` its dashed helper line. */
export type ViewStroke = 'axis' | 'tick' | 'object' | 'hatch' | 'hidden' | 'result' | 'guide';

/**
 * What `quantus_core::geometry::view::Primitive` serialises to; `object` indexes `objects`,
 * `result` marks a part of a task's answer.
 */
export type ViewPrimitive =
  | { kind: 'segment'; from: ViewPoint; to: ViewPoint; depth: number; stroke: ViewStroke; object: number | null; result?: boolean }
  | { kind: 'polygon'; points: ViewPoint[]; depth: number; object: number; result?: boolean }
  | { kind: 'marker'; at: ViewPoint; depth: number; object: number; result?: boolean }
  | { kind: 'label'; at: ViewPoint; depth: number; text: string; object: number | null; result?: boolean };

/** The scene drawn: far to near, then the labels. */
export interface GeometryViewResponse {
  primitives: ViewPrimitive[];
  /**
   * The objects that could be drawn, in scene order; `name` as keyed (`P_1`, `a` for `\vec{a}`),
   * `index` the object's place in the scene (which also gives its colour). The figures of a
   * task's answer follow, marked `result`, with their label as `name` and an index past the scene.
   */
  objects: { name: string; kind: GeometryKind | 'segment' | 'angle'; index: number; result?: boolean }[];
  camera: { yaw: number; pitch: number; zoom: number; centre: [number, number, number] };
  bounds: { min: [number, number, number]; max: [number, number, number] };
}

// ---- Logic mode (`quantus_core::logic::interface`).

/** A row's value: 0, 1 or don't care. */
export type LogicValue = '0' | '1' | '-';

/** Where an output's function comes from; a table cell not filled is `null`. */
export type LogicSource =
  | { kind: 'circuit' }
  | { kind: 'table'; values: (LogicValue | null)[] }
  | { kind: 'expression'; latex: string }
  | { kind: 'minterms'; latex: string };

export interface LogicOutput {
  /** A typed line that names its output overrides it. */
  name?: string;
  source: LogicSource;
  /** The minimal DNF and KNF chosen among several. */
  chosen?: number;
  chosenKnf?: number;
}

export type GateType = 'and' | 'or' | 'not' | 'nand' | 'nor' | 'xor' | 'xnor' | 'buffer';

/** An element of the circuit's netlist; an unconnected pin is `null`. */
export type LogicElement = { id: string; inputs?: (number | null)[]; output?: number | null } & (
  | { kind: 'input'; name: string }
  | { kind: 'output'; name: string }
  | { kind: 'constant'; value: boolean }
  | { kind: 'gate'; gate: GateType }
);

export interface Netlist {
  elements: LogicElement[];
}

export interface LogicScene {
  /** The table's columns, the first the most significant bit. */
  inputs: string[];
  outputs: LogicOutput[];
  circuit?: Netlist | null;
  /** LaTeX times: t_pd for every gate, and per gate type. */
  gateTimes?: { common?: string | null; perType?: { gate: GateType; time: string }[] };
  /** The row the input switches are set to. */
  row?: number;
  /** The editor's own data, kept with the scene; the core does not read it. */
  editor?: unknown;
  /** The joint minimal DNF and KNF chosen among several. */
  jointChosen?: number;
  jointChosenKnf?: number;
}

/** `nand2` and `nor2`: gates of 2 inputs only; `nand` and `nor`: of any number. */
export type DrawForm = 'dnf' | 'knf' | 'nand' | 'nand2' | 'nor' | 'nor2';

export type LogicOperand =
  | { kind: 'output'; name: string }
  | { kind: 'circuit'; output: string }
  | { kind: 'expression'; latex: string };

/** A block drawn on the KV diagram: its rows, or a dragged rectangle. */
export type KvBlock = number[] | { maps: number[]; col: number; row: number; width: number; height: number };

export type LogicTask =
  /** With `fromExpression`, a NAND or NOR form rewritten from the typed or traced expression. */
  | { kind: 'draw'; form: DrawForm; output?: string | null; fromExpression?: boolean }
  /** The typed or traced expression of `output` drawn gate by gate as it is written. */
  | { kind: 'drawExpression'; output: string }
  | { kind: 'equivalent'; first: LogicOperand; second: LogicOperand }
  | { kind: 'checkBlocks'; output: string; form: 'dnf' | 'knf'; blocks: KvBlock[] }
  | { kind: 'checkForm'; output: string; latex: string }
  /** The drawn circuit laid out afresh, its gates and ids kept. */
  | { kind: 'arrange' };

export interface LogicRequest {
  scene: LogicScene;
  task?: LogicTask | null;
  precision?: number | null;
}

/** A working at the detail setting and its `align*` block. */
export interface Worked {
  steps: Step[];
  alignBlock: string;
}

export interface LogicError {
  message: string;
  /** The index in `outputs` of the output whose source has the error. */
  output: number | null;
  elements: string[];
  rows: number[];
}

export interface LogicForm {
  latex: string;
  terms: { latex: string; pattern: string; rows: number[] }[];
  cost: { terms: number; literals: number };
}

export interface GateFormResult {
  kind: 'nand' | 'nor';
  /** Only gates of 2 inputs; a form without wider gates is sent once, with this set. */
  twoInput: boolean;
  /** From the minimal DNF or KNF, or the given expression rewritten gate by gate. */
  origin: 'minimal' | 'rewrite';
  latex: string;
  gates: number;
  inputs: number;
  levels: number;
  worked: Worked;
}

export type KvEdge = 'top' | 'bottom' | 'left' | 'right';

export interface KvBlockResult {
  /** Index into the chosen form's terms. */
  term: number;
  latex: string;
  cells: number[];
  pieces: { map: number; col: number; row: number; width: number; height: number; open: { left: boolean; right: boolean; top: boolean; bottom: boolean } }[];
}

export interface Kmap {
  columns: number;
  rows: number;
  maps: { map: number; x: number; y: number }[];
  mapVars: string[];
  colVars: string[];
  rowVars: string[];
  bars: { name: string; latex: string; edge: KvEdge; start: number; len: number; maps: boolean }[];
  cells: { map: number; row: number; col: number; index: number; code: string; value: LogicValue }[];
  blocks: KvBlockResult[];
  knfBlocks: KvBlockResult[];
  latex: string;
  /** The diagram as a `tabular` with the bars, for Copy. */
  tabular: string;
}

/** An output with every view of its function; without one (see `errors`) only name and source. */
export interface LogicOutputResult {
  name: string;
  source: LogicSource['kind'];
  table: LogicValue[];
  tableWorked: Worked | null;
  constant: string | null;
  expression: { latex: string; worked: Worked } | null;
  canonical: {
    dnf: string;
    knf: string;
    sum: string;
    product: string;
    minterms: number[];
    maxterms: number[];
    dontCares: number[];
    worked: Worked;
  } | null;
  minimal: {
    dnf: LogicForm[];
    knf: LogicForm[];
    chosen: number;
    chosenKnf: number;
    worked: Worked;
    knfWorked: Worked;
    quineMcCluskey: Worked;
  } | null;
  kmap: Kmap | null;
  /** NAND, NAND 2-input, NOR, NOR 2-input from the minimal forms, then the same rewritten from the expression. */
  gateForms: GateFormResult[];
}

export interface LogicCircuitResult {
  values: { net: number; value: boolean }[];
  outputs: { name: string; levels: number; time: string | null; path: string[]; worked: Worked }[];
  critical: string | null;
  criticalPath: string[];
  counts: { gate: GateType; count: number }[];
  gates: number;
  gateInputs: number;
  levels: { id: string; level: number }[];
  outOfDate: { output: string; rows: number[] }[];
  warnings: LogicError[];
}

/** A grid point of the editor, in grid steps, `y` downwards. */
export interface GridPoint {
  x: number;
  y: number;
}

export interface LogicTaskResult {
  result: string[];
  worked: Worked;
  circuit: { netlist: Netlist; layout: { elements: { id: string; at: GridPoint }[]; wires: { from: GridPoint; to: GridPoint }[] } } | null;
  equal: boolean | null;
  minimal: boolean | null;
  rows: number[];
  /** `checkBlocks`: each block drawn, checked, and the 1s (0s) in no valid block. */
  blocks: KvBlockCheck[];
  uncovered: number[];
  error: string | null;
}

/** A fault of a drawn block: wrong (`empty`, `size`, `shape`, `wrongValue`) or could be better (`grow`, `redundant`). */
export interface KvFault {
  kind: 'empty' | 'size' | 'shape' | 'wrongValue' | 'grow' | 'redundant';
  text: string;
  latex: string;
}

export interface KvBlockCheck {
  cells: number[];
  term: string | null;
  valid: boolean;
  faults: KvFault[];
}

/** The cost of a joint form: distinct terms, their literals, the inputs of the outputs' ORs (ANDs for the KNF). */
export interface JointCost {
  terms: number;
  literals: number;
  joins: number;
}

/** One joint minimal solution: its distinct terms (with the outputs, indexes into `JointResult.outputs`, that take each) and each output's form. */
export interface JointForm {
  terms: { latex: string; pattern: string; rows: number[]; outputs: number[] }[];
  outputs: { name: string; latex: string; terms: number[] }[];
  cost: JointCost;
}

export interface JointForms {
  forms: JointForm[];
  chosen: number;
  worked: Worked | null;
  /** Each output minimised alone, identical terms counted once. */
  separate: JointCost | null;
  error: string | null;
}

/** The joint minimisation of every output with a function, with two or more. */
export interface JointResult {
  outputs: string[];
  /** Outputs left out because their source has an error. */
  skipped: string[];
  dnf: JointForms;
  knf: JointForms;
}

/** What `quantus_core::api::LogicResponse` serialises to. */
export interface LogicResponse {
  inputs: string[];
  outputs: LogicOutputResult[];
  circuit: LogicCircuitResult | null;
  task: LogicTaskResult | null;
  /** The joint minimisation of the outputs, with two or more. */
  joint: JointResult | null;
  errors: LogicError[];
  /** The truth table of every output as a `tabular`, for Copy; empty without one. */
  tableLatex: string;
}

export type BinomialForm = 'auto' | 'expanded' | 'binomial';
export type LogicSymbols = 'iec' | 'ansi';
export type LogicNotation = 'logic' | 'technical';
export type Mode = 'algebra' | 'physics' | 'imaginary' | 'electronics' | 'analysis' | 'linear' | 'kirchhoff' | 'baseN' | 'verify' | 'geometry' | 'logic';
export type QuadraticFormula = 'auto' | 'pq' | 'abc';
import type { Language } from './i18n';
export type { Language };
export type DenominatorForm = 'auto' | 'expanded' | 'factored';
export type ConditionalIdentities = 'withCondition' | 'alwaysValid';
export type StepDetail = 'none' | 'brief' | 'standard' | 'detailed' | 'maximal';
export type Elimination = 'gauss' | 'gaussJordan';
/** What the resistance between A and B does where series and parallel get stuck: the node rule, or a star–delta conversion first. */
export type StarDelta = 'nodeRule' | 'deltaToStar' | 'starToDelta';

/**
 * A step of the reduction between A and B: a merge (`symbol` the merged resistor, `parts` the
 * parts it stands for) or a star–delta conversion (`parts` those of the three resistors it
 * replaces, `created` the three new ones between grid points, with the IDs later merges use).
 */
export interface MergeStep {
  symbol: string;
  parts: string[];
  kind: 'series' | 'parallel' | 'deltaToStar' | 'starToDelta';
  created: { id: string; symbol: string; a: { x: number; y: number }; b: { x: number; y: number } }[];
}
export type UnknownNames = 'indexed' | 'letters';
export type AngleUnit = 'degree' | 'radian';
export type NumberFormat =
  | { style: 'auto' | 'norm1' | 'norm2' }
  | { style: 'fix' | 'sci'; digits: number };
export type FractionForm = 'improper' | 'mixed';
export type ComplexForm = 'rectangular' | 'polar';
export type NumberBase = 'dec' | 'hex' | 'bin' | 'oct';
export type WordSize = 8 | 16 | 32 | 64;

/** What `quantus_core::settings::Settings` serialises to. */
export interface Settings {
  mode: Mode;
  precision: number;
  binomialForm: BinomialForm;
  completeSquare: boolean;
  denominatorForm: DenominatorForm;
  /** Whether an identity like √a·√b = √(ab) is applied with its condition (a, b ≥ 0) or only where it holds anyway. */
  conditionalIdentities: ConditionalIdentities;
  exactRoots: boolean;
  aAndYAsVariables: boolean;
  letterProducts: boolean;
  extraUnitLetters: boolean;
  language: Language;
  /** How the analysis mode solves quadratics; `auto` is pq in German and abc in English. */
  quadraticFormula: QuadraticFormula;
  /** How much working the step list shows; `none` hides it. */
  stepDetail: StepDetail;
  /** Whether a cancelled factor is struck through rather than coloured. */
  cancelMarks: boolean;
  /** How the steps reduce a system of linear equations: school Gauss or Gauss–Jordan. */
  elimination: Elimination;
  /** Kirchhoff mode, resistance between A and B: the node rule or a star–delta conversion where series and parallel get stuck. */
  starDelta: StarDelta;
  /** How the linear systems mode names the unknowns of a matrix: `x_1 … x_n` or `x, y, z, a, …`. */
  unknownNames: UnknownNames;
  /** Whether `i` is the imaginary unit in the linear systems mode rather than an unknown. */
  linearComplex: boolean;
  /** What sin, cos and tan take and their inverses give; ° and rad on a value hold in either. */
  angleUnit: AngleUnit;
  /** How numbers are written: as before (`auto`), Norm 1/2, Fix or Sci with 0–9 digits. */
  numberFormat: NumberFormat;
  /** Plain numbers with k, M, m, µ …: `4{,}7\,\mathrm{k}`. */
  decimalPrefixes: boolean;
  /** Thousands separated by a thin space. */
  digitGrouping: boolean;
  /** Which fraction comes first: 7/3 or 2 1/3. */
  fractionForm: FractionForm;
  /** Whether a recurring decimal is among a result's forms. */
  recurring: boolean;
  /** Complex results as a + bi or r∠θ. */
  complexForm: ComplexForm;
  /** The base the Basis-N mode reads and writes. */
  numberBase: NumberBase;
  /** The width of the Basis-N word. */
  wordSize: WordSize;
  /** Whether Basis-N reads a word as two's complement rather than unsigned. */
  signed: boolean;
  /** The id of the colour theme (`themes/`), or `system` for light or dark as the system is set. */
  theme: string;
  /** The Logic mode's gate symbols. */
  logicSymbols: LogicSymbols;
  /** How the Logic mode writes expressions: A ∧ ¬B or A · B̄. */
  logicNotation: LogicNotation;
  /** Whether the truth table and the KV diagram show the 0s. */
  logicZeros: boolean;
}

/** A theme on offer: built in, or a file in the user's themes folder. */
export interface ThemeInfo {
  id: string;
  /** In the language of the settings. */
  name: string;
  dark: boolean;
  builtIn: boolean;
  /** Why the file cannot be used; such a theme cannot be chosen. */
  error: string | null;
  /** Keys of the file that were ignored. */
  warnings: string[];
}

export interface Themes {
  /** The folder of the user's themes. */
  dir: string;
  themes: ThemeInfo[];
}

/** The colours of a theme as CSS variables. */
export interface ThemeColors {
  /** The theme shown: the one asked for, or `dark` if that cannot be used. */
  id: string;
  dark: boolean;
  vars: [string, string][];
  /** Why the theme asked for is not shown. */
  error: string | null;
}

/** A linear system as typed (`2x + y = 5; x - y = 1` or a `cases` block) or as the rows of `[A | b]`. */
export type LinearSystemRequest =
  | { equations: string }
  /** Entries in LaTeX, an empty one is 0; without `unknowns` the columns are named by `unknownNames`. */
  | { matrix: { unknowns?: string[]; rows: string[][] } };

/** What `quantus_core::api::LinearSystemResponse` serialises to. */
export interface LinearSystem {
  /** The unknowns in LaTeX, in the order of the columns: `x_{1}`. */
  unknowns: string[];
  /** `[A | b]` as LaTeX entries, one row per equation. */
  matrix: string[][];
  /** Each row as an equation in the unknowns, for the switch to the equations tab. */
  equations: string[];
  steps: Step[];
  /** Exact: `x_{1} = \frac{1}{2} \land x_{2} = 4`. */
  result: string;
  alignBlock: string;
}

/** A segment of the graph: points in order, broken at poles and gaps. */
export type Segment = [number, number][];

export interface AnalysisSection {
  id:
    | 'derivatives'
    | 'domain'
    | 'symmetry'
    | 'yIntercept'
    | 'zeros'
    | 'extrema'
    | 'inflection'
    | 'monotonicity'
    | 'curvature'
    | 'behaviour'
    | 'antiderivative';
  title: string;
  status: 'ok' | 'partial' | 'failed';
  message: string | null;
  steps: Step[];
  result: string | null;
}

export type PointKind =
  | 'zero'
  | 'yIntercept'
  | 'max'
  | 'min'
  | 'inflection'
  | 'saddle'
  | 'hole'
  | 'boundaryMax'
  | 'boundaryMin'
  | 'tangent'
  | 'intersection';

export interface MarkedPoint {
  kind: PointKind;
  name: string;
  x: number;
  y: number;
  latex: string;
  /** For a member of a periodic family: the distance to the next member. */
  period: number | null;
}

export interface Asymptote {
  kind: 'vertical' | 'horizontal' | 'oblique';
  side: 'plusInfinity' | 'minusInfinity' | 'both' | null;
  x: number | null;
  slope: number | null;
  intercept: number | null;
  latex: string;
  /** For the poles of a periodic family (tan): the distance to the next one. */
  period: number | null;
}

export interface PlotData {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  segments: Segment[];
  /** The ends of a given domain or of the pieces: filled where they belong to f, hollow where not. */
  ends: { x: number; y: number; closed: boolean }[];
}

/** What `quantus_core::api::IntersectionResponse` serialises to. */
export interface IntersectionResult {
  steps: Step[];
  points: MarkedPoint[];
  result: string;
}

/** How a curve through points ends, or that it is one polynomial. */
export type SplineEnds = 'natural' | 'clamped' | 'polynomial';

/** What `quantus_core::api::SplineResponse` serialises to. */
export interface SplineResult {
  /** The curve as a function to sketch: cases for a spline. */
  function: string;
  steps: Step[];
  points: [number, number][];
}

/** What `quantus_core::api::AnalysisResponse` serialises to. */
export interface Analysis {
  function: string;
  variable: string;
  sections: AnalysisSection[];
  points: MarkedPoint[];
  asymptotes: Asymptote[];
  period: string | null;
  plot: PlotData;
  /** The parameters of a family (`a` of `f_a`); empty for one function. */
  parameters: string[];
}

export interface Line {
  kind: 'line' | 'vertical';
  slope: number | null;
  intercept: number | null;
  x: number | null;
  latex: string;
}

export interface TangentResult {
  steps: Step[];
  point: MarkedPoint;
  tangent: Line;
  normal: Line;
}

export interface AreaResult {
  steps: Step[];
  area: string;
  signed: string;
  /** `lower`: the other curve, for an area between two curves; empty down to the axis. */
  regions: { from: number; to: number; positive: boolean; segments: Segment[]; lower: Segment[] }[];
}

export interface TableResult {
  /** `y` and `yValue` are null outside the domain. */
  rows: { x: string; y: string | null; xValue: number; yValue: number | null }[];
}

export interface EngineInfo {
  application: string;
  precision: number;
}

/** A stretch of the input, in characters (code points, not UTF-16 units): `end` is exclusive. */
export interface Span {
  start: number;
  end: number;
}

/**
 * An error the backend explained in words — [position] points into the input (F2), [span] is
 * the part of it the error is about, and [reason] the message without the position, for when
 * the input shows the span.
 */
export class ApiError extends Error {
  readonly reason: string;

  constructor(
    message: string,
    readonly position: number | null = null,
    readonly span: Span | null = null,
    reason?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.reason = reason || message;
  }
}

/** The open session; every call that reads or changes session state goes to it. */
let sessionId = '';

export function setSessionId(id: string): void {
  sessionId = id;
}

/** What `quantus_core::api::ApiError` serialises to. */
interface ErrorPayload {
  error?: string;
  position?: number | null;
  span?: Span | null;
  reason?: string;
}

/** As `inShell` in `shell.ts`, which imports this module. */
const inShell = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * In a plain browser, the web dev mode (`npm run web`): the same command over HTTP to
 * `quantus-web`, which Vite forwards `/api` to. A failure there carries the same payload as one
 * from `invoke`.
 */
async function overHttp<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const notRunning = 'The engine server is not running (npm run web).';
  const response = await fetch(`/api/${command}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args ?? {}),
  }).catch(() => {
    throw notRunning;
  });
  // Vite answers with an empty error of its own when it cannot reach the server.
  const body: unknown = await response.json().catch(() => {
    throw notRunning;
  });
  if (!response.ok) throw body;
  return body as T;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return inShell ? await invoke<T>(command, args) : await overHttp<T>(command, args);
  } catch (failure) {
    if (typeof failure === 'object' && failure !== null && 'error' in failure) {
      const { error, position, span, reason } = failure as ErrorPayload;
      throw new ApiError(error ?? 'Unknown error.', position ?? null, span ?? null, reason);
    }
    throw new ApiError(String(failure));
  }
}

export const api = {
  info: () => call<EngineInfo>('engine_info'),

  evaluate: (latex: string) => call<Calculation>('evaluate', { request: { latex, sessionId, at: Date.now() } }),

  /** One ENG (steps ≥ 0) or ←ENG (steps < 0) step of a result; 0 is the first press. */
  engineering: (calculation: Calculation, steps: number) =>
    call<{ latex: string }>('engineering', {
      request: { value: calculation.value, imaginary: calculation.imaginary ?? null, unitLatex: calculation.unitLatex, steps },
    }),

  /** The letters of an input that have no value in the session. */
  freeVariables: (latex: string) => call<FreeVariable[]>('free_variables', { request: { latex, sessionId } }),

  /** CALC: the values become session variables, then the input is evaluated. */
  calc: (latex: string, values: Assignment[]) => call<Calculation>('calc', { request: { latex, values, sessionId } }),

  /** SOLVE the input for one letter; the others from `values` or the session. */
  solveFor: (latex: string, variable: string, values: Assignment[], start: string | null) =>
    call<Calculation>('solve_for', { request: { latex, variable, values, start, sessionId } }),

  /** The physical constants by category, in the language of the settings. */
  constants: () => call<ConstantCategory[]>('constants'),

  /** The units `\blacktriangleright` can convert to, by category. */
  conversionUnits: () => call<UnitCategory[]>('conversion_units'),

  /** Constants and units that fit `query`, best first. */
  searchLibrary: (query: string, limit?: number) => call<LibraryHit[]>('search_library', { request: { query, limit } }),

  sessions: () => call<SessionInfo[]>('list_sessions'),

  /** A new session, named after the local time. */
  newSession: () =>
    call<SessionInfo>('new_session', { request: { now: Date.now(), utcOffsetMinutes: -new Date().getTimezoneOffset() } }),

  /** Marks a session as used now, so the next start opens it. */
  openSession: (id: string) => call<SessionInfo>('open_session', { id, now: Date.now() }),

  renameSession: (id: string, name: string) => call<SessionInfo>('rename_session', { id, name }),

  duplicateSession: (id: string) => call<SessionInfo>('duplicate_session', { id, now: Date.now() }),

  deleteSession: (id: string) => call<boolean>('delete_session', { id }),

  history: () => call<HistoryEntry[]>('history', { sessionId }),

  clearHistory: () => call<void>('clear_history', { sessionId }),

  /** What the modes of the open session hold. */
  modeInputs: () => call<ModeInputs>('get_mode_inputs', { sessionId }),

  saveModeInputs: (inputs: ModeInputs) => call<void>('set_mode_inputs', { sessionId, inputs }),

  solveCircuit: (request: CircuitRequest) => call<CircuitResponse>('solve_circuit', { request }),

  /** The frequency response of a circuit: the Bode curve and its marks. */
  sweepCircuit: (request: SweepRequest) => call<SweepResponse>('sweep_circuit', { request }),

  /** A resistor network by the junction and loop rules, with all the working. */
  solveKirchhoff: (request: KirchhoffRequest) => call<Kirchhoff>('solve_kirchhoff', { request }),

  /** Whether a typed equation is one of the equations that hold, or the term that is off. */
  checkEquation: (request: EquationCheckRequest) => call<EquationCheck>('check_equation', { request }),

  /** Builds a Geometry scene and answers its task, with the steps at the detail setting. */
  geometry: (request: GeometryRequest) => call<Geometry>('geometry', { request }),
  /** The scene projected for the 3D view. */
  geometryView: (request: GeometryViewRequest) => call<GeometryViewResponse>('geometry_view', { request }),

  /** A Logic scene worked out, and its task answered (`quantus_core::api::logic`). */
  logic: (request: LogicRequest) => call<LogicResponse>('logic', { request }),

  /** Reads a circuit file; a broken one is an `ApiError` and nothing is returned. */
  loadCircuit: (path: string) => call<unknown>('load_circuit', { path }),

  saveCircuit: (path: string, circuit: unknown) => call<void>('save_circuit', { path, circuit }),

  /** Reads a Logic scene file (`.quantus-logic.json`); a broken one is an `ApiError`. */
  loadLogic: (path: string) => call<LogicScene>('load_logic', { path }),
  saveLogic: (path: string, scene: LogicScene) => call<void>('save_logic', { path, scene }),

  /** Writes a file the frontend made (a picture, a scene) to a path from the save dialog. */
  saveFile: (path: string, bytes: Uint8Array) => call<void>('save_file', { path, bytes: Array.from(bytes) }),

  /** The curve sketch; the variable is read off the input (`f(t) = …`). `domain` restricts it (`[0, 3]`, `x > 0`). */
  /** `parameters`: values for a family's parameters, for one member of it. */
  analyze: (latex: string, domain: string | null = null, definitions: string[] = [], parameters: Record<string, string> = {}) =>
    call<Analysis>('analyze', { request: { latex, domain, definitions, parameters } }),

  /** Fresh curve segments for a panned or zoomed view; the y-range is for clipping. */
  sampleFunction: (
    latex: string,
    view: { xMin: number; xMax: number; yMin: number; yMax: number },
    samples: number,
    domain: string | null = null,
    definitions: string[] = [],
    parameters: Record<string, string> = {},
  ) => call<{ segments: Segment[] }>('sample_function', { request: { latex, domain, definitions, parameters, ...view, samples } }),

  tangent: (latex: string, x0: string, domain: string | null = null, definitions: string[] = [], parameters: Record<string, string> = {}) =>
    call<TangentResult>('tangent', { request: { latex, domain, definitions, parameters, x0 } }),

  /** Without bounds, the area between the outermost zeros. */
  areaUnderCurve: (
    latex: string,
    from: string | null,
    to: string | null,
    domain: string | null = null,
    definitions: string[] = [],
    other: string | null = null,
    parameters: Record<string, string> = {},
  ) => call<AreaResult>('area_under_curve', { request: { latex, domain, definitions, parameters, other, from, to } }),

  /** Where the analysed function meets another; both may use `definitions`. */
  intersections: (latex: string, other: string, definitions: string[] = []) =>
    call<IntersectionResult>('intersections', { request: { latex, other, definitions } }),

  /** The spline (`natural`, `clamped` with end slopes) or the polynomial (`polynomial`) through points. */
  spline: (points: string, ends: SplineEnds, startSlope: string | null = null, endSlope: string | null = null) =>
    call<SplineResult>('spline', { request: { points, ends, startSlope, endSlope } }),

  valueTable: (latex: string, from: string, to: string, step: string, domain: string | null = null, definitions: string[] = [], parameters: Record<string, string> = {}) =>
    call<TableResult>('value_table', { request: { latex, domain, definitions, parameters, from, to, step } }),

  /** Solves a linear system; it uses no session variables. */
  solveLinearSystem: (request: LinearSystemRequest) => call<LinearSystem>('solve_linear_system', { request }),

  variables: () => call<Variable[]>('list_variables', { sessionId }),

  /** The session's history written up as given, wanted and solution. */
  writeup: () => call<Writeup>('writeup', { sessionId }),

  forget: (key: string) => call<void>('delete_variable', { key, sessionId }),

  settings: () => call<Settings>('get_settings'),

  /** Checks and saves; returns what the engine now uses. */
  saveSettings: (settings: Settings) => call<Settings>('set_settings', { settings }),

  /** Every theme, read again from the themes folder. */
  themes: () => call<Themes>('themes'),

  theme: (id: string) => call<ThemeColors>('theme', { id }),

  openThemesFolder: () => call<void>('open_themes_folder'),
};
