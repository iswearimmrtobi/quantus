# Hand-drawn circuits

The electronics and Kirchhoff editors take a pen. About half a second after the pen lifts, the
strokes become parts, wires and values. `U = 12V` written next to a voltage source sets its U, and
`U = 5V` next to a resistor makes that voltage a target for reverse solving. Recognition is our own,
written in TypeScript with no dependency. It runs offline in the editor itself, with no engine call
and no native API, so it works wherever the editor runs.

| Stage | What | Usable on its own |
|---|---|---|
| A | Foundations without a pen: values on the canvas, targets and the unknown typed in the inspector, ink notes in the file | yes, for every user |
| B | Ink capture: pen routing, touch gestures, strokes, notes, corpus capture | ink as notes |
| C | Shapes: wires, parts, ground, terminals | drawing circuits |
| D | Text: glyph classifier, label grammar, values applied to parts | the full idea |
| E | Correction, personal templates, eraser, docs | polish |

Every numbered step is one commit on `dev`. Tick its box when it lands.

## Decisions

- **Input routing.**
  - `pointerType === 'pen'` draws ink.
  - Touch pans with one finger and zooms with two. This is new, and it helps without a pen too.
  - The mouse works as today.
  - An ink tool in the palette (shortcut `D`) lets the mouse and a finger draw.
  - A short pen tap without movement still selects or inspects, as a click does today.
  - The pen's eraser end, or its barrel button, erases (E3).
  - While the pen is near or down, touches are ignored (palm rejection).
- **Live recognition.**
  - About 500 ms after the last pen-up, the strokes drawn since the last read form a batch, which
    is clustered by space and time.
  - Each cluster is recognised, and the accepted results replace their ink in one history step.
  - The ink stays as a faint ghost for a few seconds, so a wrong reading can be seen and fixed
    (E1).
- **Layers of the recogniser** (`desktop/src/ink/`, with no imports from `circuit/` or `schematic/`):
  1. **Strokes:** points `{x, y, t, p}` in drawing coordinates, resampled and smoothed, with RDP
     corners. The stroke fitting is ported from RInk's `core::shape::fit`, the author's own code,
     relicensed under MIT for this.
  2. **Primitives:**
     - lines and polylines
     - circles and ellipses
     - rectangles
     - zigzags
     - coils (loops or arcs)
     - dots, arrows and scribbles
  3. **Symbols:** a part is an arrangement of primitives, defined table-driven per kind and style,
     and scored to give an n-best list.
  4. **Glyphs:** single characters, classified by nearest neighbour on a normalised point cloud
     against templates. The method is chosen in D1.
  5. **Labels:** a beam search over glyph segmentations against the label grammar, rescored by
     context. The nearby part says which letters and units to expect.

  The editor adapter lives in `desktop/src/circuit/ink.ts`.
- **Training data.**
  - The data is our own MIT stroke corpus in `test/ink/`, recorded on the Surface under Windows
    (WebView2) and under Linux (WebKitGTK).
  - Built-in templates are generated from it into `desktop/src/ink/templates.json`.
  - A trained net comes in only if kNN misses the targets below.
- **Targets** (Vitest over a held-out part of the corpus):
  - glyph top-1 ≥ 95 %
  - label read exactly ≥ 90 %
  - symbol ≥ 95 %
  - handwriting read as a part < 1 %, and a part read as text < 1 %
  - recognition of one batch < 30 ms on the Surface, on the main thread. A Web Worker is used only
    if this is missed.
- **Symbols.**
  - IEC/DIN and ANSI are both recognised:
    - resistor as a box or a zigzag
    - inductor as a filled box or loops
    - voltage source as a circle with a line, with +/−, or as a battery
  - A recognised part is always drawn in the editor's style.
  - Sizes vary by hand. A part snaps to its 80 px body, and a symbol drawn larger keeps its drawn
    lead ends as wires.
- **Symbols drawn on a wire.** A part drawn across an existing wire cuts the wire and sits in it.
  People often draw the loop first and the parts on it afterwards. The editor's rule that a part
  may not be dropped onto a wire stays for dragging.
- **Labels and where they go.** The grammar is:

  ```
  [name[_index]] = value
  name[_index] = ?
  value
  name_index
  ```

  - A value is a number with a metric prefix and a unit, a complex number (`3+4j`, `5∠30°`) or a
    percentage. A decimal comma or point is accepted.
  - The output is the same LaTeX the inspector writes (`4{,}7k\Omega`).
  - **Where a label goes:**
    1. With an index, it goes to the part with that name, wherever the part is. Without such a
       part, it goes to the nearest fitting part, which is renamed if the name is free.
    2. Without an index, it goes to the nearest part within three grid steps whose letter or
       dimension fits.
    3. A plain value (`12V`) is placed by its dimension.
  - **What a label does:**
    - **A parameter** (U at a source, R at a resistor, C, L, f, φ …) sets its field.
    - **A result quantity** (U, I or P at a part where it is not a parameter) becomes the target.
    - **`X = ?`** on a parameter makes it the unknown. On a result quantity it shows that result on
      the canvas for that part.
    - **A name alone** (`R_3`) renames the part.
  - The letter for a voltage may be U, V or E.
  - The table of letters and indices per kind (`INK_FIELDS`) sits next to `FIELDS` in
    `circuit/model.ts`.
- **Targets.**
  - Targets and the unknown are editor fields of the element (`target`, `unknown`), so they move,
    copy and undo with the part.
  - `reverseOf(elements)` builds the engine's single `ReverseRequest`.
  - With one target and no unknown marked, the circuit's only blank reversible parameter becomes
    the unknown. Anything else (two targets, no unknown) is a message in the status bar.
  - The inspector does everything that ink does, so pen and keyboard can do the same things.
  - Kirchhoff mode has no targets.
  - Solving for C, L and f needs step B6 of `ac-circuits.md`.
- **Values on the canvas.**
  - Every part's given values show in its canvas label (`U = 12 V`), typed or written alike.
  - A target is marked, and the found unknown is marked as found.
  - A switch in the label quantities hides them.
- **Ink notes.**
  - The new editor kind `ink` holds `strokes: number[][]` (x, y pairs rounded to 0.1 px).
  - It is an element, so select, move, copy, delete and undo work unchanged.
  - The solver requests and node numbering skip it.
  - The file stays version 1. `ink` is added to the shell's list of known kinds, so an older build
    refuses such a file as an unknown kind, as with the AC parts.
- **Kirchhoff mode.**
  - It gets the same ink.
  - A part it has no use for becomes a note, with a message.
  - A small open circle is a terminal, and an `A` or `B` beside it names it.
- **Personal templates.**
  - A correction adds the glyph or symbol to templates kept in `localStorage`, capped per class
    with the oldest dropped.
  - Nothing leaves the device.
- **Runs anywhere.**
  - No Tauri API in `ink/` or `circuit/ink.ts`.
  - Templates are imported as JSON.
  - `CircuitEditor` gets an `ink` prop (on by default) so a host can turn it off.
- **The handheld** has no circuit editor and is not affected.

---

## Stage A: foundations, typed first

### A1 Values on the canvas
- [ ] `circuit/kit.tsx` `partPlace`: the label content gets the given parameters
  (`U = 12\,\mathrm{V}`), in `FIELDS` order, typeset like the results. `plainValue` does the same
  for the plain-text export.
- [ ] `circuit/model.ts`: `QUANTITIES`/`SHOWN` get `given` (on by default).
- [ ] Locales: the `result.given` text (or a better key) in every file.
- [ ] Update the `picture.test.tsx` snapshots. Check that `placeLabels` still finds room in the
  example circuits.

### A2 Targets and the unknown in the model
- [ ] `EditorElement` gains `target?: { quantity: 'voltage' | 'current' | 'power'; value: string }`
  and `unknown?: ReverseParameter`. Add both to `EDITOR_FIELDS`.
- [ ] `reverseOf(elements)` in `model.ts`: it returns a `ReverseRequest` with a `voltage`,
  `current` or `power` measure, or a reason (new texts).
- [ ] Check that `commands.rs` file validation and `ElementRequest` accept the new fields. Write a
  file test in `desktop/src-tauri/src/tests.rs`.
- [ ] `model.test.ts`: the cases described under Decisions.

### A3 Target UI
- [ ] `CircuitInspector`:
  - a target row: a quantity select and a value field
  - a "solve for this" choice on blank reversible parameters
- [ ] `ElectronicsView` passes `reverse` to `solveCircuit`. The response's found parameter shows
  in the inspector and in the canvas label.
- [ ] Locales, and the `KirchhoffView` inspector without the rows.
- [ ] A golden file `test/circuits/target-divider.json`.

### A4 The kind `ink`
- [ ] `EditorKind` gets `ink`.
  - Its symbol is the stroke paths in a muted colour.
  - It has no pins.
  - Its body is the bounding box.
  - `toRequest`, `toKirchhoffRequest` and `numberNodes` skip it.
- [ ] `commands.rs` `ELEMENT_KINDS` gets `ink`, checked so its strokes are arrays of numbers.
- [ ] `docs/docs/guides/circuit-files.md`: `ink`, `target` and `unknown`.
- [ ] Tests: a file with notes loads, solves and saves unchanged.

---

## Stage B: ink capture

### B1 Spike: pens on the Surface
- [ ] A scratch page that logs pointer events. Run it in WebView2 (Windows) and WebKitGTK (Linux)
  and record:
  - `pointerType`
  - pressure and tilt
  - `getCoalescedEvents`
  - the eraser (`buttons & 32`)
  - hover
  - touch while the pen is down
  - the latency from event to paint
- [ ] If WebKitGTK reports the pen as a mouse, the ink tool is the way in on Linux. Write that
  down.
- [ ] Write the results into `design/ink.md` §1 (new spec). Commit only the spec.

### B2 Routing in the editor
- [ ] `schematic/kit.ts` `PartKit` gets an optional `ink` adapter.
- [ ] `schematic/editing.ts` gets the `Drag` variant `ink`.
- [ ] `Editor.tsx`:
  - routes the pen and the ink tool
  - draws the live stroke as an overlay `<path>`, with coalesced points where the platform
    gives them
  - ignores touch while the pen is active
- [ ] `schematic/view.tsx`: one-finger pan and two-finger pinch zoom.
- [ ] The ink tool in the palette of both modes, with shortcut `D` (`schematic/shortcuts.ts`).
- [ ] Locales.

### B3 Strokes (`ink/strokes.ts`)
- [ ] Port RInk's `core::shape::fit`:
  - the `Stroke` type
  - resampling, smoothing and the bounding box
  - RDP and corners
- [ ] `ink/synthetic.ts`: noisy generated strokes for tests, as in RInk's `synthetic.rs`.
- [ ] Vitest tests.

### B4 Batches and notes
- [ ] `ink/batch.ts`: the idle timer (`InkParams.pause`) and clustering by distance and time.
- [ ] `circuit/ink.ts`: every cluster becomes an `ink` element for now, so the pipeline works end
  to end with recognition stubbed. One history step per batch.

### B5 Corpus capture
- [ ] `desktop/src/ink/Capture.tsx`, in dev builds only (`import.meta.env.DEV`, behind a
  shortcut). It prompts for:
  - glyphs: `0–9`, the letters in use, `Ω µ φ ∠ = , . _ ? % + −`
  - each symbol in each style and rotation
  - whole labels
  - small circuits
- [ ] It saves JSON (InkML-like: strokes, label, writer, device, platform).
- [ ] `test/ink/README.md` documents the format and the split: templates from some sessions, tests
  from others.
- [ ] Record the first corpus under Windows and under Linux.

---

## Stage C: shapes

### C1 Primitives (`ink/primitives.ts`)
- [ ] Fitters and scores for:
  - line, polyline, circle/ellipse, rectangle
  - zigzag, coil
  - dot, arrow, scribble
- [ ] All thresholds go into `InkParams`.
- [ ] Tests on synthetic strokes and the corpus.

### C2 Wires
- [ ] A line or polyline close to horizontal or vertical becomes a wire snapped to the grid.
  - Its ends join pins and wires within a radius.
  - A slanted line becomes an L, using `geometry.ts` `route`/`drawnPath`.
  - T-junctions use the existing joining.
- [ ] `circuit/ink.ts` writes wires through `kit.newWire` and `withPath`.

### C3 Symbols (`ink/symbols.ts`)
- [ ] A table per kind and style that gives candidates
  `{ kind, centre, rotation, style, score, leads }`:
  - resistor: an IEC box or an ANSI zigzag, also at 45°
  - capacitor
  - inductor: a box or a coil
  - impedance: a box with a Z, finished in D
  - potentiometer
  - DC and AC voltage and current sources
  - power load
  - ground
  - terminal

### C4 Into the editor
- [ ] `circuit/ink.ts`:
  - parts through `kit.newPart` and a rotation
  - a part drawn across a wire cuts the wire (new `insertedIntoWire` in `schematic/wiring.ts`)
  - longer drawn leads become wires
- [ ] Ghost overlay in `schematic/` that fades.
- [ ] Kirchhoff: an unsupported kind becomes a note, with a message.

### C5 Shape report
- [ ] `ink/corpus.test.ts`: precision and recall per class. It fails below the targets.

---

## Stage D: text

### D1 Spike: the glyph classifier
- [ ] On the corpus, compare these methods with 5, 10 and 20 templates per class:
  - the `$P` point-cloud distance
  - Detexify-style features with DTW and kNN
  - a mix of the two
- [ ] Look at the confusions: 1/l/I, 0/O, u/µ/U, k/K, V/v, m/M, 5/S, 2/z, Ω.
- [ ] Choose the method. Record it in `design/ink.md` §2.

### D2 Glyphs (`ink/glyphs.ts`)
- [ ] The classifier with an n-best list.
- [ ] `desktop/scripts/ink-templates.mjs` (`npm run ink:templates`) generates `templates.json` from
  the template split.

### D3 Labels (`ink/label.ts`)
- [ ] Segmentation: 1–3 strokes per glyph, in x order. A subscript is found by size and baseline.
- [ ] A beam search with the grammar.
- [ ] Context comes in from the caller: the expected letters and units.
- [ ] The output is LaTeX.

### D4 Agreement with the engine
- [ ] `desktop/src/ink/units.json` holds the units and prefixes of the grammar.
- [ ] A Rust test (in `desktop/src-tauri/src/tests.rs`) parses every prefixed unit and the
  grammar's sample labels through `quantus_core`, and checks each dimension.

### D5 Applying labels
- [ ] `INK_FIELDS` in `model.ts`.
- [ ] `circuit/ink.ts` places a label as described under Decisions: field, target, unknown, shown
  result or rename (the editor's rename with frames). A new value replaces the old one in one
  history step.

### D6 Text or shape (`ink/recognize.ts`)
- [ ] One scorer over both readings. Text near a part that starts with a letter is favoured.
- [ ] The corpus test for the false-positive targets.

### D7 Label report
- [ ] Exact-read rate in `corpus.test.ts`.

---

## Stage E: correction and docs

### E1 Alternatives
- [ ] A tap on a fresh result or on its ghost shows its n-best readings in KaTeX, plus "keep as
  note" and "erase".
- [ ] A choice replaces the reading in one history step.

### E2 Personal templates
- [ ] A correction adds a template in `localStorage`.
- [ ] Settings dialog: "Forget my handwriting", and export or import as JSON.

### E3 Eraser
- [ ] The pen's eraser end, and the ink tool's erase mode, delete the notes, parts and wires they
  touch.

### E4 Docs and changelog
- [ ] `docs/docs/guides/hand-drawing.md` (new):
  - the symbols in both styles
  - the label rules
  - targets
  - corrections
  - devices
- [ ] `design/ink.md`: the pipeline, `InkParams`, the corpus format and the spike results.
- [ ] `CHANGELOG.md` `## [Unreleased]`, and tick the stages in `plans/plans.md`.

## Later

- Logic gates by hand: IEC boxes with `&`, `≥1`, `=1`, and the ANSI shapes.
- Edit gestures: scribble to delete, lasso, strike through a value.
- A small trained net, if kNN misses the targets.
- Wire material and length in words (`Cu, 10 m, 1,5 mm²`).
- Voltage and current arrows that set the direction that is measured.
- Reading a photo of a sketch on paper.
- Several targets at once (the engine solves one).
- Handwriting in the calculator's main input, reusing the glyph classifier.

## Verification for every step

- `cd desktop && npm run typecheck && npx vitest run src/ink src/circuit src/schematic`
- `cargo test -p quantus-texts` after locale changes. The circuit-file test in
  `desktop/src-tauri/src/tests.rs` is run by name.
- Ink steps: a manual run with `npm run dev` on the Surface, under Windows and under Linux.
- Stages C and D: the corpus report in `ink/corpus.test.ts`, which must not fall below the targets.
