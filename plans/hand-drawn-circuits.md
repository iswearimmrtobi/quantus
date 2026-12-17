# Hand-drawn circuits

The electronics and Kirchhoff editors take a pen. About half a second after the pen lifts, the
strokes become parts, wires and values. `U = 12V` written next to a voltage source sets its U, and
`U = 5V` next to a resistor makes that voltage a target for reverse solving. Recognition is our own,
written in TypeScript with no dependency. It runs offline in the editor itself, with no engine call
and no native API, so it works wherever the editor runs: the Tauri app on Windows, Linux and
Android, and Quantus Learning in the browser (iPad with Apple Pencil included).

| Stage | What | Usable on its own |
|---|---|---|
| A | Foundations without a pen: values on the canvas, targets and the unknown in the inspector, ink notes in the file | yes, for every user |
| B | Ink capture: touch gestures, pen routing, strokes, batches, notes; the capture app and the first corpus | ink as notes; pinch zoom everywhere |
| C | Shapes: wires, parts, ground, terminals | drawing circuits |
| D | Text: glyph classifier, label grammar, values applied to parts | the full idea |
| E | Correction: alternatives, personal templates, eraser and scribble-delete, docs | polish |

**Order:**
- A and B can run in parallel. A comes first if only one is worked on.
- B7 (the corpus) has to be done before C7 and D1. C1–C6 are rule-based and may run before it,
  tested on `ink/synthetic.ts` and the sessions recorded so far; C7's report is built early, but
  its thresholds, and the tick of stage C, wait for B7.
- C has to be done before D6.
- E1 needs C5.

Every box is one commit on `dev`. Tick it when the commit lands. Boxes marked **(you)** are manual
work: recording, or a check on a device.

## Decisions

### Input

- **Pen** (`pointerType === 'pen'`) draws ink, everywhere on the canvas, including over parts.
  - **Tap** (up within 250 ms, moved less than 4 screen px): selects and inspects, as a click does
    today. Double tap as today.
  - **Hold** (still within 4 px for 400 ms):
    - On a part or a wire, it starts the `move` drag. The part is highlighted at 400 ms so the hold
      is felt.
    - On a pin, it starts the `draw` drag (a wire), as the mouse does.
    - On empty canvas, it starts a marquee.
  - **Pen down and moving at once:** ink, even when it starts on a part, so a label can be written
    across one.
  - **A closed loop around parts** (a lasso) chooses them and is not kept, when the arbiter reads
    no symbol in it. Around nothing it stays ink, as it may be a drawn circle.
  - **Eraser end** (`buttons & 32`) or a barrel button the spike finds: erases (E3).
- **Touch:**
  - One finger on a part, pin or wire works as the mouse does.
  - One finger on empty canvas pans. A finger hold of 400 ms on empty canvas starts a marquee.
  - Two fingers pan and zoom (pinch) in every editor, read-only ones included. Fitted views keep
    no gestures, as the wheel does today. This also covers Quantus Learning's open item "pinch to
    zoom and two fingers to pan a read-only figure".
  - A touch tap selects.
- **Palm rejection:** touches are ignored while the pen is down or hovering, and for 1 s after it
  lifts.
- **The mouse works as today.**
- **No ink tool:** only a pen draws; the mouse and fingers never do. A pen reported as a mouse works
  as the mouse. (B3 first had an ink tool, `D`; dropped after the first pen test.)
- **Logic editor:** it gets the touch gestures only. Pen ink comes only with a kit's
  `ink` adapter, which only `circuitKit` has.

### Live recognition

- Strokes drawn since the last read are **pending**. They are drawn in the ink colour and are not
  yet elements or history.
- The batch is read 500 ms (`InkParams.pause`) after the last pen-up, 1.5 s (`hoverPause`) while
  the pen hovers over the canvas and never while it is down, and at once when:
  - the mode or the file changes;
  - the file is saved;
  - the mouse or keyboard edits.
- `Ctrl+Z` while strokes are pending drops the last pending stroke and does not undo history.
- **Read again:** a batch whose strokes cluster with the last batch read (`continues`), while the
  drawing is still what that read made, is read together with it into the drawing before it, in
  place of its history step: a lead drawn first, read as a wire, becomes the part's once the body
  follows.
- A batch is clustered by space and time, and each cluster is recognised. All accepted results
  enter in **one history step** (`history.change` called once with the whole new element list).
- A cluster nothing reads with confidence becomes an **ink note**, so no ink is lost.
- **Ghost:** the recognised ink stays faded for 3 s. A tap on a fresh result or its ghost opens its
  alternatives (E1).
- **Undo** of a batch removes everything it made. To keep ink as a note, choose "keep as note" in E1.
- **Scale:** clustering distances and the tap and hold tolerances are in screen px, converted
  through `view.zoom`. Shapes are judged in drawing coordinates and snapped to the grid
  (`GRID = 20`), so the zoom does not change what is drawn.

### Recogniser layers

The layers live in `desktop/src/ink/`, with no imports from `circuit/` or `schematic/` and no Tauri.

1. **Strokes** (`ink/strokes.ts`):
   - points `{x, y, t, p}` in drawing coordinates;
   - resampling, smoothing, the bounding box, RDP and corners.

   Ported from RInk, which you wrote and relicense under MIT for this; each ported file says so in
   its header:
   - `crates/core/src/shape/fit.rs`: `simplify` (RDP), `convex_hull`, `min_area_rect`,
     `fit_ellipse`;
   - `geom/smooth.rs`: the `[¼,½,¼]` kernel;
   - the private `corners()` and the `RecognitionParams` thresholds in `shape/mod.rs`.

   Resampling is new; RInk has none.
2. **Primitives** (`ink/primitives.ts`):
   - line and polyline
   - circle and ellipse
   - rectangle
   - zigzag
   - coil (loops or arcs)
   - dot, arrow and scribble
3. **Symbols** (`ink/symbols.ts`): a part is an arrangement of primitives, defined in a table per
   kind and style and scored into an n-best list.
4. **Glyphs** (`ink/glyphs.ts`): single characters, nearest neighbour against templates. The method
   is chosen in D1.
5. **Labels** (`ink/label.ts`): a beam search over glyph segmentations against the label grammar,
   rescored by context from the caller.
6. **Arbiter** (`ink/recognize.ts`): wire, symbol, label, scribble or note per cluster.

The editor adapter is `desktop/src/circuit/ink.ts`. Thresholds are kept in one `InkParams` object
(modelled on RInk's `RecognitionParams`) and tuned against the corpus.

### Symbols

- IEC/DIN and ANSI are both read:
  - resistor as a box or a zigzag, also at 45°;
  - inductor as a filled box or loops;
  - voltage source as a circle with a line, a circle with +/−, or a battery;
  - AC source as a circle with a ~;
  - current source as a circle with an arrow or a line across;
  - capacitor as two plates;
  - impedance as a box with a Z inside;
  - potentiometer as a resistor with an arrow;
  - power load as a box with a P (the editor's own symbol);
  - ground;
  - terminal as a small open circle.
- A recognised part is always drawn in the editor's style.
- Sizes vary by hand. The part is placed on its 80 px pin span (`HALF = 40`), centred on the drawn
  body and snapped to the grid. A rotation of 0°, 90°, 180° or 270° is taken from the leads, and 45°
  only for resistors (`turnedBy`).
- Drawn lead ends that lie further out than the pins become wires.
- **Drawn across a wire:** the part cuts the wire and sits in it (`insertedIntoWire`, new). This only
  works on a straight segment that runs the same way as the part. Otherwise the part is placed as
  usual. The rule that a part may not be dragged onto a wire stays.
- **Collision:** if the body would overlap another part's body, the cluster stays a note, with the
  message "No room for the part here".
- **Pins** that land within 1 grid step of an existing pin or wire end snap to it and connect, the
  way the editor's shared points do.

### Wires

- A line or polyline whose segments are within 20° of horizontal or vertical becomes a wire, snapped
  to the grid. A slanted line becomes an L (`route`/`drawnPath` in `schematic/geometry.ts`).
- **Ends** within 1 grid step of a pin or wire end snap onto it. An end within 1 grid step of a wire's
  middle snaps to the nearest grid point on it: a T, as `joining`/`onPath` already connect.
- **A dot** drawn on a wire crossing joins the two wires: one is split at the point, so the end lies
  on the other.
- A wire starts at a part or a wire: one end must meet a pin or a wire; a line that meets nothing
  is a note (C4d).
- Written through `kit.newWire` and `withPath`, and tidied with `mergedWires` as on pointer-up.

### Labels

**Grammar:**

```
[name[_index]] = value
name[_index] = ?
value
name_index
```

- **A value** is a number with a metric prefix (p n µ/u m k M G) and a unit (V A W Ω F H Hz °), a
  complex number (`3+4j`, `5∠30°`) or a percentage. A decimal comma or point is accepted. The
  output is the inspector's LaTeX (`4{,}7k\Omega`, `{,}` for a comma).
- **The letter for a voltage** may be U, V or E. φ is a phase. `R_i` at a source is its internal
  resistance.

**Where a label goes:**
1. **A name with an index** whose letter is a kind's prefix (`R_3`) addresses the part with that
   id: the id has no `_`, so `R_3` is the part `R3`. If no part has that id, it goes to the nearest
   fitting part, which is renamed if the name is free.
2. **A quantity with an index** (`U_1`, `I_R2`):
   - with a number, the nearest part whose id ends in that number;
   - with a full name, that part.

  V, I and P are both quantity letters and prefixes (`PREFIX`: V source, I source,
  P potentiometer). If a part with the id letter + index exists, that part is meant, and the
  value's dimension decides what is set:
  - `V_1 = 12V` sets V1's `u`;
  - `P_1 = 5W` at potentiometer P1 is a power target.
3. **Without an index:** the nearest part within 3 grid steps (from the label's box to the part's
   body) whose letter or dimension fits.
4. **A plain value** (`12V`) is placed by its dimension.
5. **No fitting part, or a tie:** the label stays a note, with a message.

**What a label does:**
- **A parameter** (see `INK_FIELDS`) sets its field. A new value replaces the old one in the same
  step.
- **A result quantity** (U, I or P where it is not a parameter) becomes the circuit's target.
- **`X = ?` on a reversible parameter** clears the field and makes it the unknown.
- **`X = ?` on a result quantity** shows that result for the part (`shownAlso`).
- **A name alone** (`R_3`) renames the part, through the editor's rename, frames included.

**`INK_FIELDS`** sits next to `FIELDS` in `circuit/model.ts`:

| Kind | Parameters | Targets (DC, Electronics) |
|---|---|---|
| resistor | R→`r` | U, I, P |
| potentiometer | R→`rTotal` | U, I, P |
| voltageSource | U/V/E→`u`, R_i→`internalResistance` | I, P |
| currentSource | I→`i` | U, P |
| powerLoad | P→`p` | U, I |
| capacitor / inductor / impedance | C→`c` / L→`l` / Z→`z` | U, I, P (magnitude) |
| acVoltageSource | U→`u`, f→`f`, φ→`phase`, R_i | I, P (magnitude) |
| acCurrentSource | I→`i`, f→`f`, φ→`phase` | U, P (magnitude) |
| wire, ground, terminal | none (wire labels are Later) | none |

### Targets and the unknown

- **Editor fields** of an element, so they move, copy and undo with it:
  - `target?: { quantity: 'voltage' | 'current' | 'power'; value: string }`;
  - `unknown?: string`, the field key (`r`, `length`, …);
  - `shownAlso?: Quantity[]`.

  All three go into `EDITOR_FIELDS`, so `parametersOf` does not send them to the solver.
- **`REVERSIBLE`** (in `model.ts`) maps a field key to the engine's `ReverseParameter`:

  | Kind | Field → parameter |
  |---|---|
  | resistor | `r`→resistance |
  | wire | `rOverride`→resistance, `length`→length, `area`→area |
  | voltageSource | `u`→voltage |
  | currentSource | `i`→current |
  | powerLoad | `p`→power |
  | potentiometer | `rTotal`→totalResistance, `position`→position |
  | capacitor / inductor | `c`→capacitance / `l`→inductance |
  | acVoltageSource / acCurrentSource | `u`→voltage / `i`→current, `f`→frequency |

  At AC a target is met by the magnitude (ac-circuits B6, landed).
- **A copy** (paste, duplicate) has neither the target nor the unknown, since a circuit has one of
  each.
- **One target per circuit.** Setting one in the inspector or by ink clears any other target, in the
  same step. A file edited by hand with two targets gets a message.
- **`reverseOf(elements)`** returns a `ReverseRequest` (measure `voltage`, `current` or `power` at the
  element) or a reason:
  - **no unknown marked:** the circuit's only blank `REVERSIBLE` field becomes the unknown. Blank
    optional fields that are not reversible (`internalResistance`, `ratedU`, `temp`, …) do not
    count, nor do wires (an ideal one has all blank) or a resistor given by its rating.
  - **a marked unknown:** its typed value is ignored, by `parametersOf` and by the given values on
    the canvas, so marking needs no clearing.
  - **reasons** (`app.target.*`): `noBlank`, `severalBlank`, `several` (targets), `unknowns`
    (several marked), `notReversible`.
- **The found value** shows in the part's label and in the inspector, marked as found, with a
  **Use value** button. The button writes it into the field and clears the target and the unknown,
  in one step.
- **Kirchhoff** has no targets: `CircuitEditor` gets `targets={false}`. There, `U = 12V` at a source
  still sets the source, and `X = ?` shows the result.
- **The inspector does everything ink does**, so the pen and the keyboard can do the same things.

### Values on the canvas

- Every part's given values show in its canvas label (`U = 12 V`), typed or written alike, in
  `FIELDS` order and typeset with KaTeX like the results.
- A target is marked "target", and the found unknown "found".
- The new switch `given` (on by default) in the quantity control hides them. It is shared by
  Electronics and Kirchhoff, as `circuitShown` in `App.tsx` already is.

### Ink notes

- **The new editor kind `ink`:**
  - `x`, `y` is the centre of the strokes' box;
  - `strokes: number[][]` holds points relative to (`x`, `y`), as x, y pairs rounded to 0.1 px;
  - it rotates by quarter turns like a part.
- **It is an element**, so select, move, copy, paste, delete, undo and frames work unchanged.
- **The id** comes from the prefix `N` (`N1`, …). It is never in the palette.
- **Skipped by:**
  - `toRequest`, `toKirchhoffRequest`, `numberNodes`, `junctionPoint` and `junctionDots`;
  - the golden-file test.
- **Drawn** in a muted theme colour on the canvas and in SVG and PNG pictures. The plain-text export
  leaves it out.
- **In the file:** it stays version 1. `ink` joins `ELEMENT_KINDS` in `commands.rs` (now 14), so an
  older build refuses such a file as an unknown kind, as it does with AC parts. `strokes` is checked
  to be arrays of numbers.
- **Not in the file:** pending strokes, ghosts and the alternatives of a reading.

### Messages

The editor keeps a short-lived message of its own (`flash`, 5 s). It shows in the status bar's note
when the host gives none. Ink uses it:
- "No room for the part here"
- "Kirchhoff mode has no X: kept as a note"
- "Which part? Kept as a note"
- "Only two terminals"

### Kirchhoff mode

- It gets the same ink.
- A kind outside its palette (ground, AC parts, capacitor, …) becomes a note, with a message.
- A small open circle is a terminal, and an `A` or `B` beside it names it. `canAdd` limits terminals
  to two; a third becomes a note.

### Scribble to delete

- A scribble counts when it has at least 4 back-and-forth reversals, a dense hull and no zigzag
  regularity, and it covers an existing element: at least half a part's body, or a wire segment
  crossed twice.
- It deletes what it covers through `editing.remove` (wires merge afterwards).
- On pending strokes, it cancels them.
- On empty canvas, it is not a scribble: a zigzag there or on a wire is a resistor.
- It is a class in the corpus. The target for a false delete is < 1 %.

### Training data

- **The corpus** is our own, MIT, in `test/ink/<writer>/<session>.json`. The first version is your
  handwriting only.
- **The capture app** (`desktop/capture.html`, `desktop/src/capture/`) is a separate small page:
  - it shows one prompt at a time; you draw it, then press Next;
  - it runs in any browser, Safari on the iPad included;
  - `npm run capture` serves it on the LAN, and `npm run capture:build` makes a static folder that
    can be put anywhere for other writers;
  - it downloads its JSON through a Blob, with no Tauri;
  - its prompts are data (`test/ink/scripts/*.json`), so extending the corpus means adding a script.
- **The split** (`test/ink/split.json`) names sessions:
  - template sessions feed `templates.json`;
  - test sessions feed the Vitest report;
  - once other writers join, whole writers move to the test side.
- **Templates:** `desktop/src/ink/templates.json` is generated from the template split. Budget:
  ≤ 200 KB gzipped.
- **A trained net** comes in only if kNN misses the targets.

### Targets (Vitest over the test split)

- glyph top-1 ≥ 95 %
- label read exactly ≥ 90 %
- symbol ≥ 95 %
- wire ≥ 98 %
- handwriting read as a part < 1 %, and a part read as text < 1 %
- scribble false delete < 1 %
- one batch recognised in < 30 ms on the Surface (main thread). A Web Worker comes in only if this
  is missed.

### Personal templates

- A correction adds the glyph or symbol to templates in `localStorage` (`quantus.ink.templates`),
  capped at 20 per class, with the oldest dropped.
- They are added to the built-in ones at load.
- Nothing leaves the device.

### Runs anywhere

- No Tauri API in `ink/`, `circuit/ink.ts` or `capture/`. Templates are imported as JSON
  (`resolveJsonModule` is on).
- `CircuitEditor` gets an `ink` prop (on by default) so a host, such as Quantus Learning, can turn it
  off. `readOnly` and `preview` editors have no ink.
- **Safari:**
  - add `-webkit-touch-callout: none` and `-webkit-user-select: none` to `.schematic-canvas`;
  - the Apple Pencil has no eraser end, so scribble is the way to delete.
- **The handheld** has no circuit editor and is not affected.

## Questions and answers

**Input**
- *The pen goes down on a part and moves straight away?* It draws ink. Hold 400 ms to move.
- *How do I select several parts with a pen?* Draw a loop around them, or hold on empty canvas and
  drag a marquee.
- *How do I delete with an Apple Pencil?* Scribble over it, or tap the part and press delete in the inspector.
- *My hand rests on the screen while writing.* Touches are ignored while the pen is down or
  hovering, and for 1 s after.
- *The pen is reported as a mouse.* It works as the mouse and does not draw. B1 records how each
  platform reports it (WebKitGTK on the Surface: as a pen).

**Recognition**
- *I write slowly. Does the batch get read in the middle?* Each pen-down within 500 ms restarts the
  timer. A part read half-drawn can be fixed through its alternatives or by undo.
- *I draw a part and write its value right after, as one cluster.* The arbiter tries splits by
  stroke order: a symbol first, then text.
- *What if it reads nothing?* The cluster becomes a note. Nothing is thrown away.
- *Does zoom change recognition?* No. Shapes are judged in drawing coordinates, and only the
  tolerances follow the screen.
- *Does it run while I write?* Only at the pause. 30 ms per batch is the budget.

**Editor**
- *Undo after a batch?* One undo removes all of it.
- *Can I undo a single stroke?* Only while it is pending (`Ctrl+Z`).
- *A part drawn on top of another one?* It stays a note, with a message.
- *A part drawn where its pin touches another pin?* They connect.
- *Do ink notes affect solving?* No. Both solvers skip them.
- *Are notes in exported pictures?* In SVG and PNG, yes. In plain text, no.

**Labels and targets**
- *`R_1 = 10Ω`, but my part is called R1?* `R_1` means `R1`. Ids hold no underscore.
- *`U = 5V` at a resistor?* It becomes the target. One target per circuit; the old one is cleared.
- *Which value is solved for?* The one marked `= ?`, or else the only blank reversible field.
- *A target in an AC circuit?* It works: the magnitude of U, I or P is met; C, L and f can be found.
- *The found value?* It is shown as found. **Use value** writes it in and clears the target.
- *A target in Kirchhoff mode?* No. Labels set parameters and show results there.
- *A label far from every part?* It stays a note, with "Which part?".

**Files**
- *Can an older Quantus open a file with notes?* No. It reports the unknown kind `ink`, as it does
  with AC parts.
- *Is the file version bumped?* No. `target`, `unknown` and `shownAlso` are optional fields that older
  builds already pass through unread.
- *Are pending strokes saved?* No. The batch is read before saving.

**Corpus and privacy**
- *Whose handwriting?* Yours first. Others record through the capture app's static build and send
  their JSON. The page says the recording goes into the MIT corpus under a pseudonym.
- *Do personal templates leave the device?* No.
- *How big is the first corpus?* See B7.

**Platforms**
- *iPad?* Through Quantus Learning (the browser build with the editor from the submodule). Checked
  in E4, at lower priority.
- *Android?* The same app and editor. A stylus is `pen` in Android WebView; B1 confirms this.
- *Logic mode?* Touch gestures only. Gates by hand are Later.

---

## Stage A: foundations, typed first

### A1 Values on the canvas
- [x] `circuit/model.ts`:
  - `Shown` and `SHOWN` get `given: true`;
  - `EditorElement` gets `shownAlso?: Quantity[]`, which joins `EDITOR_FIELDS`.
  - Landed with `symbol` on every `Field` (`R`, `R_i`, `U_N`, `ϑ`, `L'`, …) and `givenValues`.
- [x] `circuit/CircuitEditor.tsx` (label content, l.144-177):
  - after the name, the given parameters in `FIELDS` order as `<Value>` (KaTeX), when
    `shown.given`;
  - then the results, as now, plus those in `shownAlso`.

  The plain form for pictures goes through `plainOf` (`schematic/plain`), because `plainValue`
  takes a `CircuitValue`.
  - Landed as `GivenValue` and `plainGiven` in `circuit/kit.tsx`, muted beside the results.
- [x] The `given` chip in the quantity control (`CircuitEditor.tsx:204-220`).
- [x] Locales: `app.circuit.given` and its hint in `en.json` and `de.json` (beside `circuit.show`,
  not under `result.`).
- [x] Update the `picture.test.tsx` snapshots (none changed: pictures label names only). Open every
  file in `test/circuits/` and check that `placeLabels` still finds room. **(you)** Look at `wheatstone` and `ac-rlc-series`.

### A2 Targets and the unknown in the model
- [x] `EditorElement` gets `target?` and `unknown?` (see Decisions), and both join `EDITOR_FIELDS`.
  Then `REVERSIBLE`.
- [x] `reverseOf(elements): { request: ReverseRequest } | { reason: TextKey }` in `model.ts`.
  - It covers the implicit unknown and two targets. No AC block: ac-circuits B6 has landed, so
    `REVERSIBLE` has `c`, `l` and `f` from the start. It returns null without a target.
  - The new texts `app.target.*` go into both locales.
- [x] `model.test.ts`:
  - one target with an explicit unknown;
  - an implicit unknown, and blanks that are not reversible ignored;
  - none or two blanks;
  - two targets;
  - AC;
  - ~~the target and unknown copied with `clipboard`~~: a copy drops both instead (`circuitKit`
    `pasted`, tested in `kit.test.tsx`).
- [x] `desktop/src-tauri/src/tests.rs`: `a_circuit_file_may_carry_a_target` loads, saves and
  compares, so the fields survive `validate_circuit`.
- [x] `plans/ac-circuits.md` l.174-175: correct the claim that `not_with_ac` was lifted in B5. The
  claim is wrong; B6 lifts it.

### A3 Target UI
- [x] `CircuitInspector` (`circuit/kit.tsx:288`):
  - a target row: a quantity select (U, I, P minus the part's own parameters) and a value field;
  - a "solve for this" toggle on blank `REVERSIBLE` fields.

  Setting a target clears the others, in one step.
- [x] `CircuitEditor` and `CircuitInspector` prop `targets?: boolean`. `KirchhoffView` passes
  `false`.
  - Landed with `change` in the editor's `InspectorActions`, so setting a target clears the others
    in one step of the history. Kirchhoff also keeps a value marked as the unknown
    (`toKirchhoffRequest`).
- [x] `ElectronicsView`: `reverseOf` → `request.reverse`, and its reason → `note`.
  `response.reverse` → `CircuitEditor` prop `found`.
- [x] The found value:
  - in the inspector, with **Use value**: one step that writes the field and clears `target` and
    `unknown`;
  - in the canvas label, marked "found";
  - the target marked "target".
- [x] Locales.
- [x] `test/circuits/target-divider.json`, and a row in its README. `tests.rs`:
  `a_target_in_a_circuit_file_is_solved_for` builds the `ReverseRequest` from the file's `target`
  and `unknown` in Rust and checks the found value.
- [x] Changelog: "Electronics: targets: set U, I or P at a part and solve for a blank value".
- [x] *(after ac-circuits B6)* `REVERSIBLE` gets `c`, `l` and `f`. `reverseOf` loses the AC
  reason. A test.
  - Done in A2, as B6 had landed.

### A4 The kind `ink`
- [x] `circuit/model.ts`:
  - `EditorKind` gets `ink`, and `strokes?: number[][]` joins `EDITOR_FIELDS`;
  - entries in `PREFIX` (`N`), `KIND_LABELS`, `LOCAL_TERMINALS` (none) and `FIELDS` (none);
  - `body()` returns the strokes' box;
  - `toRequest`, `toKirchhoffRequest`, `numberNodes`, `junctionPoint` and `junctionDots` skip it.
- [x] `circuit/kit.tsx`:
  - `symbol` draws the stroke paths (`.ink-note`, a muted theme colour);
  - `pins` is empty;
  - `obstacles` is the box, so labels avoid notes;
  - `partPlace` returns null;
  - `pasted` keeps it.
- [x] `circuit/picture.tsx` draws notes. `schematic/plain` leaves them out.
  - There is no plain-text export of a circuit yet; a note has no label, so no plain text either.
- [x] `commands.rs`: `ELEMENT_KINDS` gets `ink` (14 kinds), and `validate_circuit` checks
  `strokes`. A new error text goes into both locales.
- [x] `tests.rs`:
  - `a_circuit_file_may_hold_ink_notes`: loads, solves and saves unchanged;
  - the golden test's `retain` also drops `ink`;
  - a malformed `strokes` is refused.
- [x] `docs/docs/guides/circuit-files.md`: `ink` and `strokes`, `target`, `unknown` and
  `shownAlso`, and the new refusal.
  - Also *Solving for a value* in `electronics.md`.
- [x] Changelog. In `plans/plans.md`, tick stage A.

---

## Stage B: ink capture

### B1 Spike: pens on every device
- [x] `desktop/capture.html` and `desktop/src/capture/Spike.tsx`: a page that logs pointer events:
  - `pointerType`, pressure, tilt and `twist`;
  - `getCoalescedEvents` and `getPredictedEvents`;
  - `buttons` (eraser 32, barrel 2);
  - hover;
  - touch while the pen is down;
  - the latency from event to paint;
  - the event rate.

  Landed with the pure counting in `capture/spikeStats.ts` and its tests, and a JSON report (Copy
  report, Download report).
- [x] `vite.config.ts` and scripts:
  - `npm run capture` (Vite with `--host`, opens `/capture.html`);
  - `npm run capture:build` (`vite.capture.config.ts`, output `desktop/dist-capture/`).

  The release build does not include it.
- [x] A dev-only key in the app (`import.meta.env.DEV`) opens `/capture.html` inside the Tauri
  webview, so WebView2, WebKitGTK and Android WebView are measured, not only browsers.
  - Landed as Ctrl+Alt+P, and a tap with four fingers for tablets without a keyboard.
- [ ] **(you)** Run it on:
  - the Surface under Windows (WebView2);
  - the Surface under Linux (WebKitGTK);
  - the Android tablet (in the app and in Chrome);
  - the iPad (Safari).
- [x] `design/ink.md` (new spec, in the style of `electronics-module.md`), §1 Devices:
  - a table per platform;
  - how each platform reports the pen;
  - the eraser and barrel mapping.

  The tables hold the expected values; the measured column is filled in from the run above.

### B2 Touch gestures (`schematic/view.tsx`, `Editor.tsx`)
- [x] Track pointers by `pointerId` in `Editor.tsx`, as a `Map`.
- [x] The `Drag` variant `pinch` (`editing.ts`): it pans and zooms about the midpoint through
  `zoomedAbout` (exported).
- [x] One finger on empty canvas pans, and a finger hold of 400 ms starts a marquee. A finger on a
  part acts as the mouse does.
- [x] Two fingers in read-only editors. Fitted views stay as they are.
- [x] CSS: `-webkit-touch-callout` and `-webkit-user-select` on `.schematic-canvas`.
- [x] `editing.test.ts` or a pure `gestures.ts` with tests: the pinch maths.
  - Landed as `gestures.ts` (`pinched`, `withinSlop`, `TAP_SLOP`, `HOLD`). A second finger takes
    over only while the drag has changed nothing; any other pointer down meanwhile is ignored.
    Spec in `design/ink.md` §2.
- [x] Changelog: "Circuit and logic editors: pan with one finger, pinch to zoom". The palette's
  pan hint (`app.circuit.pan`) names the touch gestures.
- [x] **(you)** A manual run on a touch screen: pan, hold for a rectangle, pinch, a finger on a part,
  a read-only figure.

### B3 Pen routing, the live stroke
- [x] `schematic/kit.ts`: `PartKit.ink?: InkAdapter<E>`, which has:
  - `read(batch, elements, context) → { elements, flash?, ghosts }`;
  - `erase(points, elements) → ids`.
- [x] The `Drag` variant `ink` (`editing.ts`):
  - points with coalesced events where the platform gives them;
  - handled in `DragGhost` (a live `<path>`) and in `useLabelPlacements`' frozen check.
- [x] `Editor.tsx`: pen routing as under Decisions:
  - tap and hold timers, 250 and 400 ms;
  - the hold highlight;
  - palm rejection;
  - the eraser button routed to E3 (until then, ignored).
- [x] ~~The ink tool button in the palette and `D` in `editorKeys`~~: landed, then dropped after
  the first pen test (B3a).
- [x] `CircuitEditor` prop `ink` (default `true`) → `circuitKit`'s adapter. No ink when `readOnly`
  or `preview`.
- [x] Locales (`app.schematic.ink`, the hint, the key hint).
  - Landed with the starters deferring under a pen press (`editing.ts`: `startInk`, `penPress`), a
    finished stroke read at once by `circuitInk` into one note (B5 adds batches), `TAP_TIME` in
    `gestures.ts`, and tests for the adapter and the `D` key. Spec in `design/ink.md` §3. Changelog:
    "Electronics, Kirchhoff: draw with a pen".
- [x] **(you)** A manual run with a pen on the Surface: ink over a part, tap, hold to move, hold on a
  pin, hold on empty canvas, the palm on the screen.

### B3a Follow-ups from the first pen test (Surface, Linux)
- [x] A part held and let go without moving is only chosen; its inspector stays closed
  (`isTap` in `gestures.ts`, the press time in the `move` and `end` drags).
- [x] The ink tool and `D` dropped: only a pen draws.
- [x] A closed pen loop around parts selects them (a lasso) and is not kept; in stage C only when
  the arbiter reads no symbol.
- [x] The eraser end deletes what it touches (E3's first item, brought forward): the `erase` drag,
  `eraseAt` in `Editor.tsx` through `tapTarget`.
- [ ] **(you)** The B1 capture page under Linux with a finger, a finger hold and the eraser end;
  then fix one finger on a part, which moves the canvas instead of the part.
- [x] Linux: WebKitGTK passes the pen and its eraser end on as a mouse (ProArt PX13, Wayland,
  WebKitGTK 2.54), so the pen drew nothing. The shell reads the tool from GTK's events
  (`src-tauri/src/pen.rs`) and tells the page; `pointerTool` in `ink/device.ts` routes every press
  by it. Spec in `design/ink.md` §1.3.

### B4 Strokes (`ink/strokes.ts`)
- [x] The `Stroke` and `InkPoint` types, resampling to an equal spacing, smoothing, the box, the
  path length.
- [x] Ported from RInk:
  - `simplify` (RDP), `convex_hull`, `min_area_rect`, `fit_ellipse`;
  - the corners loop;
  - the header note: "Ported from RInk (GPL-3.0), relicensed under MIT by its author".
- [x] `ink/params.ts`: `InkParams` with its defaults.
- [x] `ink/synthetic.ts`: seeded, noisy generated lines, boxes, circles, zigzags, coils and
  scribbles for tests. RInk's `synthetic.rs` only makes handwriting, so this is new.
- [x] `ink/strokes.test.ts`: RDP keeps corners, the rectangle, the ellipse, resampling (the cases
  of RInk's tests).
  - Landed with `corners` returning `{ at, turn }` for closed strokes, `cubicRoots` exported for
    its test, and the synthetic shapes checked too (a box has four right angles at any start, gap
    and turn). Spec in `design/ink.md` §4.1.

### B5 Batches, notes and messages
- [x] `ink/batch.ts`, with tests:
  - the pending list;
  - the idle timer (`InkParams.pause`);
  - the flush triggers;
  - clustering by screen distance and time.
  - Landed as `InkBatch` (`add`, `dropLast`, `flush`, `clear`) and `clusters` (single linkage:
    within `clusterGap` screen px, point to point, and `clusterTime` ms); `InkParams` gets `pause`,
    `clusterGap` and `clusterTime`.
- [x] `circuit/ink.ts`: every cluster becomes an `ink` note (recognition stubbed). One
  `history.change` per batch.
- [x] `Editor.tsx`: the `flash` message state, shown in `StatusBar` when the host has no `status`.
- [x] Pending strokes are drawn. `Ctrl+Z` drops the last pending one. Mode switches and saving
  flush.
- [x] Changelog: "Electronics, Kirchhoff: draw with a pen; ink is kept as notes in the file".
  The entry landed with B3 (each stroke a note); B5 changes it to batches.
  - Landed with the flushes in `Editor.tsx`: a press of the mouse, a finger, or the pen off the
    canvas, and any key but `Ctrl+Z`, ask for a read after that event's render (a layout effect),
    so the batch reads into what the event changed; the palm and the undo button do not. Saving
    and loading are buttons in the editor's toolbar, so their press flushes; a new `fitKey` (a file
    loaded) forgets pending strokes; leaving the editor (another mode) reads them. The flash shows
    where the host's status has no note. Spec in `design/ink.md` §4.2.

### B6 The capture app
- [x] `desktop/src/capture/`:
  - a writer pseudonym, and the device filled in from the first pointer event;
  - the consent text: the recording goes into the MIT corpus;
  - a script picker.
- [x] Prompt flow:
  - a big drawing box with a baseline (or a grid, for symbols and circuits);
  - the prompt shown as text, or as the editor's symbol picture for a symbol prompt;
  - Next (button, `Enter`, or a pen tap on Next), Redo, Skip, and progress;
  - autosave in `localStorage`, so a closed tab loses nothing.
- [x] Download `<writer>-<yyyy-mm-dd>-<platform>.json` as a Blob.
- [x] The format (JSON, InkML-like):

  ```
  { format: 'quantus-ink', version: 1, writer, session, date,
    device: { pointerType, platform, browser },
    samples: [{ prompt: { type, text?, kind?, style?, rotation? }, strokes: [[x, y, t, p]...][] }] }
  ```

  Points in box px to 0.1, `t` in ms from the sample's start.
- [x] Scripts in `test/ink/scripts/`:
  - `glyphs.json`: `0–9`; the letters of `INK_FIELDS` and `PREFIX` (U V E I P R C L Z f j k M m µ
    u n p G A B N); `Ω φ ∠ ° = , . _ ? % + −`; 5 repetitions each, in random order;
  - `symbols.json`: each kind and style at 0° and 90° (resistor also at 45°), 3 each, plus ground,
    terminal, dot and scribble;
  - `labels.json`: 60 labels generated from the grammar with realistic values;
  - `circuits.json`: 8 small circuits drawn from a printed picture: divider, parallel, RC, two
    sources, Kirchhoff bridge.
- [x] `test/ink/README.md`: the format, the scripts, the split, the consent, how to add a writer. A
  row in `test/README.md`.
  - Landed as `Recorder.tsx` with the pure `corpus.ts` and its tests; `capture.html` is the
    recorder, `#spike` the B1 spike, `#recognise` a board that
    shows what the circuit ink reads (clusters, pieces, every reading with its score, the chosen ones,
    the circuit placed), and Ctrl+Alt+P in a development build opens the recorder.
    The file name gets the script (`<writer>-<date>-<platform>-<script>.json`), the file `script`,
    each sample its `box` (and `baseline`) and `skipped`. Buttons also Back and Undo stroke
    (`Ctrl+Z`); once a pen has drawn, touches are the palm. The scripts are written by
    `test/ink/generate.py` (seeded); `glyphs` also has F H W z i (the units and R_i), the
    symbols' styles follow Decisions → Symbols, `circuits` takes 8 files of `test/circuits/`
    (also current source, potentiometer, RLC series). Sessions go to `test/ink/sessions/`. Spec
    in `design/ink.md` §5.

### B7 The first corpus **(you)**
- [ ] 4 sessions of every script: 2 on the Surface under Windows, 2 under Linux. Optionally 1 on the
  iPad.
  - 2 of 16 recorded: `glyphs` and `circuits`, Linux (2026-12-08). They showed that the recorder
    took the pen for a mouse under WebKitGTK and that the pen bounces as it lifts; both fixed
    (`pointerTool` in the recorder, `debounced`, `isPenBounce` in the editor). Both sit on the
    template side of `split.json` until the second Linux sessions exist.
  - The optional iPad sessions (2026-12-10): `glyphs`, `labels` and `symbols`. `glyphs` and
    `labels` on the test side; `symbols` on the template side, as the symbol rules were tuned on it
    (100 of 111 read, `design/ink.md` §4.6).
  - A second writer, James (iPad, 2026-12-11): `glyphs`, `labels`, `symbols`. Unseen, the symbol
    rules read 81 of 111 (73 %); `symbols` on the template side to tune them, `glyphs` and `labels` on
    the test side. Tuned: 106 of his 111, 103 of tobifrosch's (`design/ink.md` §4.6).
- [ ] `test/ink/split.json`: one Windows and one Linux session for templates, the others for tests.
- [ ] Commit the JSON (expected size: a few MB, uncompressed).
- [ ] In `plans/plans.md`, tick stage B.

### B8 Live recording (`capture/live.ts`, `Recorder.tsx`)
Circuits drawn as in the editor, read as they are drawn, and judged by the writer: data on what the
recogniser does in use, not only on still drawings.
- [x] `capture/live.ts`: a batch read as the editor reads it (`circuitInk` of the circuit's mode,
  read again with the last batch where it goes on drawing it); a score against the circuit's file:
  the parts found and extra, and the nets matched (each net as the kinds of the parts on it).
  Tests.
- [x] The `live` script (`generate.py`): the circuits of `test/circuits/`. In the recorder, its
  strokes go through an `InkBatch` fed with the pen's state, as in the editor, and the circuit read
  is drawn over them. The writer answers with a verdict (read right, read wrong, drawn badly) in
  place of Next. The sample keeps the reads (which strokes each batch had), the verdict and the
  circuit read. Spec in `design/ink.md` §5 and `test/ink/README.md`.
- [x] `capture/live.test.ts` on the corpus: each live sample replayed, batch by batch, with today's
  recogniser; the score printed next to the verdict and the score at recording.
  - Also scores the still `circuits` drawings, read as one batch, and guards them: 34 of 38 parts,
    1 extra, 14 of 25 nets, 3 of 8 circuits right (divider, two sources, current source).
- [ ] **(you)** Live sessions, two writers at least.

---

## Stage C: shapes

### C1 Primitives (`ink/primitives.ts`)
- [x] Fitters, each returning a score from 0 to 1 and the fitted geometry:
  - line, polyline;
  - circle and ellipse (`fit_ellipse`);
  - rectangle (`min_area_rect`);
  - zigzag (period and amplitude regularity);
  - coil (loops or arcs, counted);
  - dot, arrow (a shaft and a head);
  - scribble (reversals and hull density).
- [x] All thresholds go into `InkParams`.
- [x] Tests on `synthetic.ts`, and on the corpus' symbol and scribble samples.
  - Landed before B7's `symbols` sessions: the corpus test is written and skipped until one exists.
    `synthetic.ts` gets `polyline`, `arrow`, `head` and `dot`; a head drawn apart is
    `headedArrow`; scribble is `isScratch`. The recorded circuits show boxes drawn as several
    strokes (the wire running on into one side), so C3 builds boxes from straight pieces. Spec in
    `design/ink.md` §4.4.

### C2 Wires (`circuit/ink.ts`, `schematic/wiring.ts`)
- [x] Line and polyline → a grid path. A slanted one → an L through `route`.
- [x] Ends snap to pins, wire ends and wire middles within 1 grid step.
- [x] `splitWireAt(wire, point)` in `wiring.ts` (new, with tests), used for a dot on a crossing.
- [x] Written through `kit.newWire`, `withPath` and `mergedWires`.
  - Landed in `schematic/inkWires.ts` (`wireEnd`, `gridPath`, `drawnWire`, `joinedAtCrossing`,
    `inkWires`) over a `WireKit`, the wire part of `PartKit`; `circuitInk(kit)` is now made by
    `circuitKit` from itself. A cluster that is not all lines, polylines and dots stays a note. Until
    D6 a lone letter of straight pieces (U, V, L) may become a short wire. Spec in `design/ink.md` §4.5.

### C3 Symbols (`ink/symbols.ts`)
- [x] A table per kind and style. Each entry lists the primitives it needs and where they sit
  relative to each other. The output is n-best
  `{ kind, style, centre, rotation, score, leads }`.
- [x] Entries:
  - resistor: IEC box, ANSI zigzag, also at 45°;
  - capacitor;
  - inductor: filled box or coil;
  - impedance: a box with a stroke cluster inside, which D confirms as Z;
  - potentiometer: a resistor with an arrow;
  - voltage sources: DC (circle with a line, +/−, or battery) and AC (circle with ~);
  - current sources: DC and AC;
  - power load;
  - ground;
  - terminal.
- [x] Tests on the corpus symbols.
  - Landed as rules over pieces, not over whole strokes: strokes are cut into straight pieces,
    ellipses, zigzags, coils, arrows and marks (`piecesOf`), collinear pieces joined into lines, and
    bodies found among them (boxes, circles, plates, grounds, zigzags, coils), each then dressed with
    its wiper, inner mark or fill, its leads and its rotation; `readSymbols` gives the n-best list and
    the chosen readings. Synthetic parts in every style and turn (`syntheticSymbols.ts`) all read;
    on the recorded circuits 36 of 38 parts, none extra (guarded, as they were tuned on); the
    `symbols` session test waits for B7. Missed: a coil drawn in two strokes, a loose small box.
    Tuned on the iPad `symbols` session (2026-12-10): zigzags drawn as a sawtooth or with long leads
    in one stroke, boxes with a side stopping short, sparse fills, a P told from a Z, small arrows in
    and beside circles drawn loosely, wipers with a cupped head; 100 of 111 symbols.
    Spec in `design/ink.md` §4.6.

### C4 Into the editor (`circuit/ink.ts`)
- [x] Parts through `kit.newPart`:
  - the rotation;
  - the centre snapped;
  - pins snapped to existing pins.
- [x] `insertedIntoWire(elements, part, pins)` in `schematic/wiring.ts` (new, with tests): split the
  straight wire under the part, drop the piece between the pins.
- [x] Drawn leads beyond the pins become wires.
- [x] Collision → a note, with a flash.
- [x] An open circle near a wire end or pin → a terminal, kept to two (`canAdd`).
  - Landed as `readCluster`: parts first (`placed`: grid, then moved up to a grid step onto a
    pin or wire; set into a wire under both pins), their leads and wiper drawn on beyond the pins
    as wires, then the leftover straight runs and other strokes as wires where they meet a pin or a
    wire, dots on crossings, the rest a note. A part with no room or a third terminal keeps the
    whole cluster as a note (`ink.noRoom`, `ink.twoTerminals`). The changelog entry went in here,
    as users see it now. The lasso now needs a part wholly inside the loop, so a box or circle
    drawn across a wire is ink (the D6 arbiter decides the rest). A kind outside the palette is a
    note without a message until C6.

### C4b Tidy wires (`circuit/inkTidy.ts`)
The recorded circuits read with 2 to 10 bends per circuit where the files have none, and up to 4
open ends. A wire lies on the grid line where it was drawn and a part's pin one or two lines off it,
so the wire steps over; a lead drawn into a body ends there, more than a grid step from the pin; a
part placed at its own size leaves wire ends short of its pins. A pass after each cluster, over the
wires and parts it made only:
- [x] Report: bends and open ends on the recorded circuits, printed and guarded against going back.
- [x] Ends to pins: an open end in or near a new part's body goes to the pin its wire passes
  nearest, the wire cut there; a new wire over both pins of a new part takes the part in.
  - Landed for any part, older ones too (a part read in an earlier cluster of the batch); only the
    new wires change. A pin already held is taken only where the wire passes it, so a lead drawn
    into a body from a wired pin is dropped. 7 open ends left, 6 of them at parts not read.
- [x] Straighten: a step of at most two grid lines between two runs the same way (a Z) is taken
  out by moving the run that nothing holds onto the other's line.
  - Landed for steps of one grid line (two are drawn on purpose: a wire drawn above the pins), as a
    Z, a hook at an end or a U's bottom, after merging, so a step where two wires meet is in one.
    The run moves only where it saves a bend and comes onto no pin, wire end, body or wire it did
    not touch. The report now reads each circuit in its own mode (the terminal is Kirchhoff's
    only) and counts the files' corners: 46 bends (16 in the files) and 15 open ends without the
    pass, 28 and 8 with it; the open ends left are at parts not read.
- [x] ~~Close or drop: an open end within two grid steps of a pin or wire joins it; a short stub
  still open is dropped.~~ (Open ends to open pins only came in C4c.)
  - Dropped: after the steps above, every open end in the recorded circuits lies at a part not
    read (the potentiometer, a small box, an AC source). Joining it would make a wrong contact and
    dropping it would lose a wire drawn; open, it shows where the part is missing.
- [x] Spec in `design/ink.md` §4.7, changelog.

### C4c Connections and tuning
The still circuits read 34 of 38 parts but only 14 of 25 nets, 3 of 8 circuits right: *parallel*
reads every part and misses a net. Most of the loss is in how parts and wires join, and the rules are
tuned by hand on two writers and eight circuits.
- [x] Net diff: `netDiff(read, target)` in `capture/live.ts`: each target net not matched, with the
  read nets that hold its kinds (split, merged, a part missing), and the open pins of the circuit
  read. `live.test.ts` prints it under each score and guards the open pins.
  - 13 open pins in the still circuits. *parallel* is split only by two open pins (R1.b, V1.b);
    *potentiometer* has five besides the missing potentiometer, *ac-rc-lowpass* and *ac-rlc-series*
    three each besides their missing AC source and coil; *kirchhoff-bridge* misses a resistor, so
    two nets run together. Open pins are the lever for the next two boxes; missing parts for the
    contact bonus.
- [x] Wires the diff found lost: a cluster with no part (wires with a label drawn beside them) reads
  its wires as one with parts does, each where it meets a pin or a wire, the rest a note; a hook at
  a stroke's end folds into the piece beside it only under `hookMax` (16 px) too, so a long wire's
  turn up to a pin is a turn. 15 of 25 nets, 4 of 8 right (*parallel*), 9 open pins; 35 bends.
- [x] Parts placed by their pins (`placed`): the grid offsets within `placeReach` of the snapped
  centre scored by the pins that land on pins and wires, and on the drawn leads' and wires' ends,
  less the distance from where it was drawn; a part drawn at the writer's size lands on the wires
  drawn to it.
  - Landed as `placeOf`: the reach stays one grid step (two pulled a part drawn 80 px off onto a
    neighbour's pin); across its axis a part goes halfway between its body and its drawn leads.
    The still circuits do not show it (V1 of *potentiometer* now sits on its leads, but the
    potentiometer is missing); 37 bends. The composed circuits are to measure it.
- [x] Plausibility: ~~a reading whose pins meet the drawing scores higher (`chosenSymbols` takes a
  bonus from the caller, `contactBonus` up to `contactBonusMax`);~~ an open end of a new wire near an
  open pin, one nothing holds, joins it (`openEndsToOpenPins`, see C4b's dropped box).
  - The open-pin half landed first: an older wire's end also joins a new part's open pin, and a
    cluster of wires alone is tidied too; a stroke counts as meeting an open pin where its end
    piece runs at it from outside the body. Composed: james 123 to 141 of 177 nets (19 to 31 of
    57 right), tobifrosch 124 to 139 (22 to 34); the still circuits unchanged.
  - The contact bonus dropped: no part missed has a reading to raise. In the composed circuits
    the parts missed (13 of 558) have none, or lose to a reading with the same pins (a capacitor
    read as a battery); in the still circuits the resistor, coil, AC source and potentiometer
    missed have no reading at all. The composed report now counts the nets missed by a part
    missing, split and merged (james 13, 6, 17; tobifrosch 19, 0, 19): merged nets lead.
- [x] Composed circuits (`capture/composed.ts`): the circuits of `test/circuits/` drawn from each
  writer's recorded symbols, at the writer's size, with hand-drawn wires whose ends stop short or
  run on; read, scored and guarded in `composed.test.ts`.
  - Brought before the plausibility box, to measure it. 19 circuits (those with a wire's
    resistance left out) × 3 seeds per writer: james 274/279 parts, 2 extra, 123/177 nets, 19/57
    right, 65 open pins; tobifrosch 269/279, 5 extra, 124/177, 22/57, 51. Seen failing: a lead
    drawn as a stroke of its own between a box and a wire is kept as a note; a capacitor whose
    leads run on as wires is not read.
- [x] Tuning: `params` passed through `circuitInk`, the tidy reaches into `InkParams`; a coordinate
  search over the recognition params (`capture/tune.test.ts`, only with `INK_TUNE=1`) on one
  writer, checked on the other; only what holds on both goes into `params.ts`.
  - One pass on tobifrosch (3 min) changed 11 params: 554 to 588 on his data, 519 to 534 on
    james's. Taken one by one on james, only `clusterGap` (40 to 50, +13), `smoothing` (+2) and
    `cornerMinTurn` (30° to 37.5°, +1) hold; the rest gain nothing there, and together raise the
    glyphs and labels read as a part from 141 to 189 of 855. Smoothing 2 breaks synthetic arrows
    and letters inside bodies and adds open ends: left out. Adopted `clusterGap` and
    `cornerMinTurn`: composed nets james 141 to 149, tobifrosch 139 to 150 (parts 278 and 276 of
    279); still circuits unchanged, 34 bends; text read as a part unchanged (141 of 855, for D6).

### C4d Drawing order
People draw a circuit in an order the reader can lean on: a part read is replaced by the editor's
own, so what is drawn next is drawn against it; a wire starts at a part or a wire and never comes
first (part, wire, part: its far end may wait for the next part); marks (a fill, an arrow, Z, P,
+/−, ~) come after their body; and drawing into a part changes it (a resistor filled is an
inductor, with an arrow a potentiometer, with Z an impedance, with P a power load; a bare circle
becomes a source by what is drawn into it). The composed circuits were read as one batch, so none
of this was measured.
- [x] Composed circuits drawn in order (`composedInOrder`): part by part, each a batch; after each
  part the wires that can be drawn from what is there, each its own batch from its end on a pin or
  a wire (with half the seeds once one end is there, else once both are); with half the seeds a
  box's or circle's marks (`marksOf`) drawn after its wires. Read batch by batch through
  `replayed`; `composed.test.ts` prints and guards both ways.
  - Read again first lost parts: a terminal, then a wire from it, were read again together, into
    a note. A read that placed a part is now settled (`InkReading.settled`): what is drawn next is
    read into the drawing it made, never again with it (the editor and `liveRead`). In order,
    marks never apart: james 157/177 nets (149 as one batch). With marks apart: james 276/279
    parts, 153/177 nets, 38/57 right; tobifrosch 275/279, 152/177, 41/57; the parts missed are
    mostly bodies whose marks came later. One batch and the still circuits unchanged.
- [x] Wires start somewhere: a wire needs one end on a pin or a wire (a stroke that meets nothing is
  a note, so nothing on an empty canvas is a wire); a wire-like stroke that starts on a pin or wire
  end there before the batch is taken out before the symbols are read.
  - Landed as the end of the shortcut for a cluster with no part (`inkWires`, removed): every
    cluster's wires are drawn only where they meet something, as with parts. A lead drawn first is
    a note until its body follows (read again). One batch: james 149 to 156 nets, tobifrosch 150
    to 149; in order unchanged (153, 152); the still circuits unchanged.
  - Wires first dropped: taking a stroke that starts on the drawing out of the symbols lost parts
    in order (james 153 to 145 nets, parts missed 8 to 16) and added bends (34 to 37): a part's
    own lead drawn from an open wire end is taken from it.
- [x] ~~Part, wire, part: an older wire's open end within `tidyReach` counts as a landing in
  `placeOf`; kept only if the in-order scores gain on both writers.~~
  - Dropped: a pin near an open end scored a quarter, half or a whole landing, in order james 153
    to 154 or 155 nets, tobifrosch 152 to 149 at each. A part drawn at a wire's open end already
    lands on it where the end is on its grid point, and `openEndsToOpenPins` joins the rest.
- [x] Marks change a part (`ink/marks.ts`): the dressing of `symbols.ts` over a given body (a box or
  zigzag: fill, wiper, Z, P; a circle: +/−, line along or across, ~, arrow); a cluster inside a
  part's body is tried on it first; the part swapped for the new kind at the same place.
  - Landed as `marked` in `symbols.ts` (the placed box handed to `dressed`; a placed circle as an
    ellipse piece with its two leads, and an AC source's ~, handed to `circles`) and `markedPart`
    in `circuit/ink.ts`, tried on each cluster before `readCluster`: a cluster wholly within a
    resistor (out to 80 px across, for a wiper drawn on), an AC voltage source or a current source
    (2.8 radii). A resistor becomes an inductor, potentiometer, impedance or power load; an AC
    voltage source with an arrow, or a current source with a ~, an AC current source. The new part
    is fresh (no values) at the same place and turn, so its wires stay joined; a wiper drawn out
    beyond its pin is a wire from it. Every stroke must be a mark's; an impedance needs a mark of
    some size that is no P, a power load a P (a dot is no Z). Marks are read at `markZoom` (2) times
    the zoom: the editor's parts are about half the size the writers draw symbols at (2.1, 3.2).
  - Measured on every recorded box and circle whose marks came last (`capture/marks.test.ts`):
    the body read alone at the editor's size, the marks drawn into the part read, the writer's box
    stretched onto the editor's. james 18 of 19, tobifrosch 19 of 22 (the rest: an arrow beside an
    AC source drawn round in one stroke, a body read as a voltage source). The composed circuits
    in order draw their marks apart the same way: james 278/279 parts, 156/177 nets; tobifrosch
    276/279, 154/177 (from 276, 153 and 275, 152). One batch and the still circuits unchanged.
- [x] The unfinished source: an editor-only kind `source`, a circle with two leads and nothing in
  it, drawn as a plain circle, not in the palette, refused by the solve with a message; marks make
  it a source.
  - Landed: `symbols.ts` reads a circle with leads on both sides and nothing in it as `source`
    (0.7, below every marked reading); it is placed where the mode has a source, drawn as a circle
    with its leads, left out of both requests, and while there is one neither mode solves and the
    message `ink.unfinishedSource` stands in the failure's place. +/−, a line, ~ or an arrow drawn
    into it make it a voltage, AC voltage, current or AC current source, turned by its signs or
    arrow. `marksOf` now takes the marks drawn after the body wherever they fall (the samples draw
    their leads last), so circles' marks are measured too: marks read james 39 of 41, tobifrosch
    44 of 53. Composed in order, now with circles' marks apart: james 156/177 nets, tobifrosch
    151/177 (145 and 112 without the unfinished source). One batch, still circuits unchanged.
- [x] Spec in `design/ink.md` §4.8, changelog.
- [x] The capture app's recognition page (`#recognise`) draws the parts and wires read in place of
  the ink, as the editor draws them, so wires and marks are drawn against them; it reads batches as
  the editor does (again only after a batch that placed no part), says per batch what it made and
  what went, and takes a batch back.
- [x] **(you)** Draw circuits in this order with the pen: part, wire, part, marks afterwards (a
  resistor filled or given an arrow, a bare circle given +/−, ~ or an arrow); in the editor, or on
  the capture app's `#recognise` page.

### C5 Ghosts
- [x] `schematic/`: a ghost layer that fades the recognised ink over 3 s, in drawing coordinates,
  next to `DragGhost`.
  - Landed as `InkGhosts` in `parts.tsx`, under the pending strokes, in the accent colour from half
    to nothing (`.ink-ghost`, 3 s, `GHOST` in `Editor.tsx`). A ghost whose elements are all gone
    (undone) goes with them; a batch read again replaces the ghosts of its strokes.
- [x] The adapter returns ghosts with the ids they became, for E1.
  - `InkReading.ghosts` is now `InkGhost[]`, one per cluster read: its strokes and the ids of the
    elements it made or changed (a part marked into another names the new part only).

### C6 Kirchhoff and the palette
- [x] A recognised kind outside `kit.palette` → a note, with a flash naming the kind.
  - Landed as `ink.notInMode` ("{kind}: not in this mode, kept as a note"); the reading carries the
    kind (`InkReading.flashKind`, `InkAdapter<E, K>`) and the editor names it through
    `kit.paletteLabel`. Marks that would make such a kind (a resistor filled in Kirchhoff) leave
    the part and are kept as a note with the same message.
- [x] Locales for every flash.
  - `ink.notInMode`, `ink.noRoom`, `ink.twoTerminals`, `ink.unfinishedSource` and
    `schematic.scribbled` in `en.json` and `de.json`. "Which part? Kept as a note" (Messages) has
    no reading to say it yet: a cluster nothing reads is a note without a message; it comes with
    the arbiter (D6) or the alternatives (E1).

### C7 Shape report
- [x] `ink/corpus.test.ts`: it reads `test/ink/split.json`, runs the test sessions and prints the
  precision and recall per class. It fails below the targets for symbol, wire and scribble. The
  composed circuits (C4c) join the report.
  - Landed as `capture/shapes.ts` and `shapes.test.ts` (the wires are read through the circuit
    editor's ink, which `ink/` may not import). The test split holds only glyphs and labels, so
    there only the scribble's false deletes meet a target (0 of 610); symbols and wires are
    measured on what was tuned on and guarded at today's numbers: symbols 210 of 222 read, 10
    wrong (inductors 19 of 24); scribbles 3 of 6, 5 false of 473 (1.1 %: battery plates, a box's
    fill); wires in the composed circuits in order james 423 of 450 (4 wrong), tobifrosch 444 of
    450 (7 wrong). Text read as a part (D6's): 157 of 610 on the test split. Spec in
    `design/ink.md` §5.4.
  - Open: a `symbols` session of a third writer on the test side, to measure symbols against the
    target; tobifrosch's scribbles (none of 3 read).
- [x] Changelog: "Electronics, Kirchhoff: drawn parts and wires are recognised" (done at C4). In
  `plans/plans.md`, tick stage C.

---

## Stage D: text

### D1 Spike: the glyph classifier
- [x] On the corpus, with 5, 10 and 20 templates per class, compare:
  - `$P` point-cloud distance;
  - Detexify-style features with DTW and kNN;
  - a mix of the two.
- [x] Measure top-1, top-3 and the time per glyph. Look at the confusions: 1/l/I, 0/O, u/µ/U, k/K,
  V/v, m/M, 5/S, 2/z/Z, Ω.
- [x] Choose the method. Write it into `design/ink.md` §2. The spike code is not committed.
  - Written into §6.1 (§2 holds the touch gestures). Chosen: a directional feature map (4 × 4 grid,
    8 directions and 8 orientations) with the line context (height, width, top and bottom over the
    baseline, in em), nearest template per class; 80.8 % top-1 and 93.3 % top-3 on the test split
    from the one template session, 0.25 ms a glyph. `$P` and DTW were 10 points worse and 50 to 100
    times slower. 95 % top-1 only on a writer with templates of their own: the grammar has to
    make up the rest.

### D2 Glyphs (`ink/glyphs.ts`)
- [x] The chosen classifier with an n-best list. Personal templates can be added at load (used in
  E2).
- [x] `desktop/scripts/ink-templates.mjs` (`npm run ink:templates`) builds `templates.json` from the
  template split, within the size budget.
- [x] Tests.
  - Landed as `glyphSet(templates, personal)` and `readGlyph(strokes, line, set, n)`, a `Line`
    being the baseline and the em; `InkParams` gets `glyphMinSize`, `glyphDirected` and
    `glyphContext`. Templates keep the strokes (hundredths of an em, from the left edge and the
    baseline), not the features, so a personal template is the same thing: 245 of 49 glyphs, 83 KB,
    28 KB gzipped. The script is plain Node and repeats `templateOf`; `capture/text.test.ts` checks
    the file against the TypeScript and guards the test split at 79.8 % top-1, 93.9 % top-3.

### D3 Labels (`ink/label.ts`)
- [x] Segmentation: 1–3 strokes per glyph, in x order. A subscript is found by size and baseline.
- [x] A beam search with the grammar (width in `InkParams`).
- [x] Context from the caller: the expected letters and units, which raise their scores.
- [x] Output: LaTeX, plus the parsed form `{ name?, index?, value? | unknown }`.
- [x] Tests with the corpus labels.
  - Landed as `readLabel(strokes, set, context)`: up to 4 strokes a glyph (`E`, `H`), the line
    estimated from the tall strokes, a grammar state machine, and costs for a glyph, a split
    through overlapping strokes, an index off its zone, and a unit that does not fit its name
    (`InkParams.label*`). The units and prefixes went into `ink/units.json` already (D4's first
    box). `latexOfText` turns a prompt into the LaTeX a reading is compared by. On the test split,
    without context: 65 of 120 read exactly, 97 among the first five (`capture/text.test.ts`, §6.2).

### D4 Agreement with the engine
- [x] `desktop/src/ink/units.json`: the grammar's units and prefixes, with their dimensions.
  - Landed with D3, which reads it.
- [x] `tests.rs` `ink_units_parse_in_the_engine`: every prefixed unit and the sample labels go
  through `quantus_core` with the dimension checked.
  - Through `solve_circuit`, as the editor's fields go: each value in the field of a small circuit
    that takes its dimension (`%` as a potentiometer's position, `°` as a phase, complex and polar
    values as an impedance), and a value of another dimension refused there. The labels are those
    of `test/ink/scripts/labels.json`, written as `valueOf` writes them.

### D5 Applying labels
- [x] `INK_FIELDS` in `model.ts`, typed against `FIELDS`.
- [x] Extract the rename (`Editor.tsx:534-541`) into `schematic/frames.ts` as
  `renamed(elements, frames, from, to)`, used by the inspector and by ink.
- [x] `circuit/ink.ts`:
  - placement, by rules 1–5;
  - the action: field, target (clearing other targets), unknown, `shownAlso` or rename;
  - all in the batch's one step.

  Frames change beside the step, as they do in the inspector today.
- [x] `circuit/ink.test.ts`: a table of label, circuit and expected change.
  - Landed as `circuit/inkLabel.ts` (`appliedLabel`, `labelContextOf`) with its table in
    `inkLabel.test.ts`, and `labelCluster` in `circuit/ink.ts`: a cluster nothing drawn reads in is
    read as a label, taken within `InkParams.labelMaxDistance`. `INK_FIELDS` lists names and
    dimensions per field, the targets are `TARGET_QUANTITIES`; `InkReading.renamed` tells the editor
    which frames to rename; `circuitKit(palette, { targets })` gives Kirchhoff's ink no targets.
    New messages `ink.whichPart` and `ink.noTargets`. Written labels still read as parts first
    (`=` as a capacitor): the arbiter is D6. Spec in `design/ink.md` §6.3.

### D6 Text or shape (`ink/recognize.ts`)
- [x] One scorer over the readings wire, symbol, label, scribble and note. Text near a part that
  starts with a letter is favoured.
- [x] Splits by stroke order inside a cluster: a symbol followed by its label.
- [x] The impedance box: a Z inside it, read as a glyph.
- [x] Corpus test: the false-positive targets (text as a part, part as text, false delete).
  - Landed as `arbitrate` and `isLabel` in `ink/recognize.ts`, used by `arbitratedCluster` in
    `circuit/ink.ts` (D5's fallback gone): written where a label reads and the parts in it explain
    under 80 % of the ink; else split after a part in drawing order where the rest reads as a label
    with its own parts under 50 %; a label needs two glyphs, a meaning, a handwriting em (≤ 120
    screen px) and no glyph longer than 1.6 em. Scribbles stay stroke by stroke before the batch.
    `letterIn` reads the box's letter as a glyph first. Measured in `shapes.test.ts`: labels taken
    for parts 9 of 120 (the < 1 % target is missed), parts taken for text 0 of 222, false deletes
    unchanged; the recorded circuits' names (`R_1` beside R1) now read as names, 32 bends (34).
    Spec in `design/ink.md` §6.4.

### D7 Label report
- [x] `corpus.test.ts`: the exact-read rate of labels and glyph top-1, against the targets. A
  timing check: a batch in under 30 ms, with the number of the machine it ran on printed.
  - Landed as `capture/text.test.ts` (the label report, beside C7's `shapes.test.ts`): glyph top-1
    79.8 % (target 95 %), labels read exactly 54.2 % (target 90 %), 80.8 % among the first five;
    both missed and guarded at today's numbers. A label of the test split read through the
    editor's ink beside a resistor: 12.5 ms in the median, 21.4 ms in nine of ten, 51.7 ms at most
    (AMD Ryzen AI 9 HX 370); the median is held under 30 ms. The Surface's number is E4's manual run.
  - Open: the targets. With one writer's glyph templates the other writer's glyphs read at 4 in 5;
    more `glyphs` sessions on the template side (B7) or the personal templates (E2) are the way,
    a trained net (Later) only if those miss.
- [x] Changelog: "Electronics, Kirchhoff: write values, targets and names next to parts". In
  `plans/plans.md`, tick stage D.

---

## Stage E: correction and docs

### E1 Alternatives
- [ ] A tap on a fresh result or its ghost, while its 3 s last, opens a popover with:
  - the n-best readings as KaTeX or symbol pictures;
  - "keep as note";
  - "erase".
- [ ] A choice replaces the reading in one step.
- [ ] Locales.

### E2 Personal templates
- [ ] A correction adds the glyph or symbol to `localStorage` (`quantus.ink.templates`), 20 per
  class at most.
- [ ] Settings dialog, category `input`:
  - "Recognise ink" (on; off keeps ink as notes);
  - "Forget my handwriting";
  - export and import as JSON.
- [ ] Locales.

### E3 Eraser and scribble
- [x] The pen's eraser end deletes the notes, parts and wires they
  touch, through `tapTarget` (`schematic/taps.ts`) and `editing.remove`. One step per erase stroke.
- [x] Scribble to delete, as under Decisions. A flash names what was deleted, so undo is
  discoverable.
  - Landed early (after B5), at the user's wish, as RInk's scratch-out (`ink/scratch.ts`) and the
    covering in `schematic/scribble.ts`; the flash says "Scribbled out; Ctrl+Z brings it back".
    Until stage C's arbiter there is no "zigzag on a wire is a resistor" question: a zigzag is no
    scratch by its axis. Spec in `design/ink.md` §4.3.
- [ ] Tests and the corpus' scribble class.
  - Tests on the synthetic shapes landed; the corpus class waits for recordings.

### E4 Docs, changelog, checks
- [ ] `docs/docs/guides/electronics/hand-drawing.md` (written for 0.3.0; stage E adds to it):
  - the symbols in both styles, with pictures;
  - the label rules and `INK_FIELDS`;
  - targets;
  - corrections, eraser and scribble;
  - devices.
- [ ] `design/ink.md`: the pipeline, `InkParams`, the corpus format, the spike results.
  `docs/docs/contributing/testing.md`: the corpus test and how to add a writer.
- [ ] **(you)** Manual run:
  - the Surface under Windows and under Linux;
  - the Android tablet;
  - the iPad through Quantus Learning's dev server, with the submodule on this commit.
- [ ] Changelog. In `plans/plans.md`, tick stage E and section 8.

---

## Stage F: what makes sense at the part

Many of D7's misses are readings no one writes: `L_1 = 8MH`, `2GV`, `070Ω`, `φ = −308` (no unit),
`R_i` read as `P_i`, `C_7` as `L_7` beside a capacitor, `V_5` where only `V4` exists. D3's context
was the union of the letters and units of every part in reach, with a flat bonus, so a resistor
beside a capacitor made `R = 10µF` cheaper too; the name and its unit were held against each other
only once a reading was done.

Hard rules where a reading can mean nothing; costs where it is only unlikely. A reading that fits
no part near is kept, dearer, so it becomes a note with `ink.whichPart` and is not misread as
something else. What the reader expects comes from `INK_FIELDS` and `TARGET_QUANTITIES`, the tables
`actionAt` applies a label by, so reading and applying agree.

### F1 The report with the part
- [x] `labelReport(files, set, { withPart })` (`capture/text.ts`): each label read beside the part it
  was meant for, built from its prompt (R → resistor, C → capacitor, L → inductor, Z or a complex
  value → impedance, U/V/E → voltage source, I → current source, P → power load, f/φ → AC voltage
  source; an index gives the id, `I_R2` a resistor `R2`, a plain value by its dimension), with a
  part of another kind within reach beside it.
- [x] `text.test.ts` prints and guards both: without context and with the part.
  - With D3's context (the union, a flat bonus), at their part: 71 of 120 exactly (james 31,
    tobifrosch 40), 97 among the first five; without: 65 and 97.

### F2 The grammar: out what can never be meant
- [x] A number has no leading zero but before its separator (`070` out, `0,5` in).
- [x] The index `i` only after `R`.
- [x] A value without a name has a unit or is complex; a named value without a unit costs
  `labelNoUnit`.
- [x] No negative resistance, capacitance, inductance or frequency (`R_i = −1Ω`).
  - Without context 68 of 120 exactly (65), 98 among the first five; at their part 73 (71) and
    100; labels read as a part by the arbiter 7 of 120 (9). A name's unit moved to F3: by its id
    (`V_1 = 0,5Ω`, `V_1 = 2A`) a letter takes every unit of its part, which the context knows.

### F3 Per part, not the union
- [x] `LabelContext`: `{ dimensions, fits }`, built by `labelContextOf` from `INK_FIELDS` and
  `TARGET_QUANTITIES`: per name (`R`, `R_i`, `U#` for an index, `''` for a plain value) the
  dimensions its value may have at a part it may mean; `fits` asks `appliedLabel` itself.
- [x] In the beam: a first letter no part takes costs `labelForeign`; a unit only where a part takes
  it after that name, cut off as soon as no such unit can start with it.
- [x] A finished reading that goes to no part costs `labelNowhere`.
- [x] `isLabel`'s `near`: the reading's name goes to a part. `labelContext`, `labelAgreement` and
  `NAME_UNITS` gone; without a context, each name's own dimensions stand in.
- [x] `inkLabel.test.ts`: at a part of each kind, what the context lets through `fits`, and nothing
  else.
  - An index takes what its name takes at the part it reaches (`V_1 = 12V`, `P_1 = 5W`); a part's
    id as a name (`V_1` where V1 is) all the part takes (`V_1 = 5mA`, its current). A letter index
    only after a quantity (`U_R2`; `R_R1` out). Without context 70 of 120 exactly (68), 100 among the
    first five; at their part 75 (73) and 101. The arbiter's numbers and the editor's time unchanged.

### F4 Magnitudes
- [x] A range per unit in SI, in `ink/units.json`: R 1 mΩ–100 MΩ, C 1 pF–100 mF, L 1 nH–10 H,
  U 1 µV–100 kV, I 1 nA–10 kA, P 1 µW–10 MW, f 10 mHz–1 GHz, angles to 360°.
- [x] Outside the range costs `labelDecade` a decade, at most three, as much a zero with a prefix
  (`0MH`) or a polar angle past 360°; a significant digit past two costs `labelMantissa`.
- [x] A test: the sample labels' values cost nothing (`sizeCostOf`).
  - Per unit, not per field as planned: the reader weighs a value without a drawing too, and a
    field's range (R_i against R) told nothing apart on the corpus. 0.3 and 0.15; 0.5 and 0.3 read
    the same. The priors are kept apart from the ink (`LabelReading.prior`), so the arbiter's
    `meanDistance` stays the glyphs'. A unit read to its end fits its name, not only its start
    (`f = 10uH` was let through, `uH` beginning `uHz`). An `f` or a `φ` may be a quarter taller than
    `labelMaxWidth` before the arbiter takes it for a wire. Without context 77 of 120 exactly (70),
    104 among the first five; at their part 82 (75) and 105; the arbiter unchanged at 7 and 0.

### F5 Indices from the drawing
- [x] An index naming a part of the drawing costs nothing: `V_4` with `V4`, `I_R2` with `R2`,
  `R_1 = ?` beside `R1`; one reaching a part by its number only (`P_1` at R1) half of
  `labelIndex`, one naming none (`V_5` where V4 is) all of it. `LabelContext.ids`.
  - `labelIndex` 0.4 (0.2 read 86, 0.8 read 86). The report's drawing gave `P_9` a power load
    (a `P` alone names a potentiometer) and its second part an id ending in 0 (`V_0` reached it):
    fixed. At their part 88 of 120 exactly (82), 106 among the first five; without context
    unchanged; the arbiter and the editor's time unchanged.

### F6 Tuning, docs
- [x] The new `InkParams` documented with what they were measured at; the other writer and
  `shapes.test.ts` (labels taken for parts 9/120, parts taken for text 0/222) no worse.
  - Both writers gained (beside their part james 31 → 40, tobifrosch 40 → 48); labels taken for
    parts 7 of 120, parts taken for text 0 of 222.
- [x] `design/ink.md` §6.6 (new), with §6.2 to §6.5 brought along.
- [x] Changelog. In `plans/plans.md`, tick stage F.
  - Open: the manual run in the editor (`C = 10µF` beside a capacitor next to a resistor; `U = 10A`
    beside a resistor). The rest of the misses are glyphs where both readings make sense
    (`2,5mH`/`2,5nH`, `U_R7`/`V_R7`): more writers' templates or E2's personal ones.

## Later

- Logic gates by hand: IEC boxes with `&`, `≥1`, `=1`, and the ANSI shapes.
- Lasso selection, and striking through a value to clear it.
- A small trained net, if kNN misses the targets.
- Wire labels: material, length and area (`Cu, 10 m, 1,5 mm²`).
- Potentiometer position (`x = 0,25`) and rated values by ink.
- Node-voltage targets (`φ_2 = 5V`) and relative-drop targets.
- Voltage and current arrows that set the direction that is measured.
- Reading a photo of a sketch on paper.
- Several targets at once (the engine solves one).
- Handwriting in the calculator's main input, reusing the glyph classifier.

## Verification for every step

- `cd desktop && npm run typecheck && npx vitest run src/ink src/circuit src/schematic src/capture`
- `cargo test -p quantus-texts` after locale changes.
- `cargo test -p quantus-desktop` for the circuit-file tests in
  `desktop/src-tauri/src/tests.rs`.
- Ink steps: a manual run with `npm run dev` on the Surface.
- Stages C and D: `ink/corpus.test.ts` must not fall below the targets.
