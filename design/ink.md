# Quantus – Ink (Specification)

Pen, touch and ink in the circuit editors: what the devices deliver, how the editor routes it, and
how strokes become notes, parts, wires and values. The plan and its checklist are in
[plans/hand-drawn-circuits.md](../plans/hand-drawn-circuits.md); this file records what is decided
and measured, section by section as the steps land.

| § | What | Step |
|---|---|---|
| 1 | Devices: what each platform's pointer events carry | B1 |
| 2 | Touch gestures | B2 |
| 3 | Pen routing | B3 |
| 4 | Strokes, batches and notes | B4, B5 |
| 5 | The capture app and the corpus format | B6, B7 |

---

## 1. Devices

### 1.1 How it is measured

The pen spike is a page of its own, `desktop/capture.html#spike` (`src/capture/Spike.tsx`); the
same page without `#spike` is the corpus recorder (§5). It logs every
pointer event on a drawing area and sums them up per `pointerType`:

- pressure (its range and the number of distinct levels), tilt, `twist`, Safari's `altitudeAngle`;
- `getCoalescedEvents()` and `getPredictedEvents()` (samples per event);
- `buttons` and `button` (tip 1, barrel 2, eraser 32);
- hover (moves with no button down);
- touches that go down while a pen is down or hovering, or within a second after;
- the time from an event to the next animation frame (median and 95th percentile);
- the event rate and the sample rate (coalesced samples counted) while pressed.

**Copy report** puts the numbers as JSON on the clipboard (or downloads them); they go into the
tables below.

Where it runs:

| Where | How |
|---|---|
| A browser on the same network | `cd desktop && npm run capture` (Vite with `--host`, port 5175), then `http://<host>:5175/capture.html` |
| The app's webview (WebView2, WebKitGTK, Android WebView) | `npm run dev` or `npm run android:dev`, then **Ctrl+Alt+P**, or a tap with four fingers, and *Pen spike*; only in a development build |
| Anywhere, without the dev server | `npm run capture:build`, then serve `desktop/dist-capture/` |

The release build of the app does not include the page.

### 1.2 Platforms

One table per platform. *Expected* is what the platform documents; *measured* is filled in from the
spike's report. A dash: not measured yet.

**Surface, Windows (WebView2)**

| What | Expected | Measured |
|---|---|---|
| Pen `pointerType` | `pen` | – |
| Pressure levels | 4096 | – |
| Tilt / twist | yes / no | – |
| Hover | yes | – |
| Coalesced events | yes | – |
| Predicted events | yes | – |
| Barrel button | `buttons & 2` | – |
| Eraser end | `buttons & 32` | – |
| Sample rate pressed | ~120–240 /s | – |
| Event to frame (median) | < 16 ms | – |
| Touch while the pen is down | delivered (palm rejection is ours) | – |

**Surface, Linux (WebKitGTK)**

| What | Expected | Measured |
|---|---|---|
| Pen `pointerType` | `pen`, or `mouse` on older WebKitGTK | `mouse` (ASUS ProArt PX13, ELAN stylus, Wayland, WebKitGTK 2.54); the shell names the tool (§1.3) |
| Pressure levels | – | – |
| Tilt / twist | – | – |
| Hover | – | – |
| Coalesced events | no (`getCoalescedEvents` missing) | – |
| Predicted events | no | – |
| Barrel button | – | – |
| Eraser end | – | `mouse` as well; GTK's eraser tool (§1.3) |
| Sample rate pressed | – | – |
| Event to frame (median) | – | – |
| Touch while the pen is down | – | – |

**Android tablet (Android WebView in the app; Chrome)**

| What | Expected | Measured (app) | Measured (Chrome) |
|---|---|---|---|
| Pen `pointerType` | `pen` | – | – |
| Pressure levels | many | – | – |
| Tilt / twist | yes / no | – | – |
| Hover | with an active stylus | – | – |
| Coalesced events | yes | – | – |
| Predicted events | yes | – | – |
| Barrel button | `buttons & 2` | – | – |
| Eraser end | rare | – | – |
| Sample rate pressed | ~120–240 /s | – | – |
| Event to frame (median) | < 16 ms | – | – |
| Touch while the pen is down | delivered | – | – |

**iPad (Safari, Apple Pencil)**

| What | Expected | Measured |
|---|---|---|
| Pen `pointerType` | `pen` | – |
| Pressure levels | many | – |
| Tilt / twist | yes (`altitudeAngle`, `azimuthAngle`) / no | – |
| Hover | Pencil hover on M2 iPads and later | – |
| Coalesced events | yes (Safari 17+) | – |
| Predicted events | no | – |
| Barrel button | none | – |
| Eraser end | none | – |
| Sample rate pressed | 240 /s | – |
| Event to frame (median) | < 16 ms | – |
| Touch while the pen is down | delivered | – |

### 1.3 How the pen arrives

Only a pen draws; the mouse and a finger never do (the ink tool of the first B3 was dropped).
`pointerTool` (`src/ink/device.ts`) names the tool of an event: `pointerType` `pen` is the pen,
or its eraser end with `buttons & 32` (`button` 5). WebKitGTK passes a stylus and its eraser on
as `mouse`, so on Linux the shell watches GTK's events on the webview (`src-tauri/src/pen.rs`, as
RInk reads the tool) and, whenever the tool changes, sets `window.__quantusPointerTool` (`pen`,
`eraser` or `mouse`) and fires `quantus-pointer-tool` on `window`. GTK runs that handler before
WebKit's, and a pen hovers before it touches, so the page knows the tool before the press. A
`mouse` event is then the tool the shell names. A pen out of range is the mouse again; the event
also ends the editor's "pen hovering" for palm rejection, since the page sees no `pointerleave`.

| Platform | Pen arrives as | Eraser end arrives as |
|---|---|---|
| Windows (WebView2) | – | – |
| Linux (WebKitGTK) | `mouse`; GTK's tool `pen`, through the shell | `mouse`; GTK's tool `eraser`, through the shell |
| Android (WebView, Chrome) | – | – |
| iPad (Safari) | – | – |

### 1.4 Eraser and barrel

| Input | Detected by | Does |
|---|---|---|
| Eraser end | `pointerTool` is `eraser` (§1.3) | deletes the parts, wires and notes it touches (§3) |
| Barrel button | `pointerType === 'pen'` and `buttons & 2` | nothing yet; kept free for a later use |
| Apple Pencil | has neither | scribble over a thing (§4.3) |

---

## 2. Touch gestures

Every schematic editor (circuit, Kirchhoff and logic) takes touch as follows:

| Gesture | Does |
|---|---|
| One finger on a part, pin or wire | what the mouse's left button does: move, wire, pull an end |
| One finger on empty canvas | pans; a tap (less than 4 px moved) clears the selection, as a click does |
| One finger held still 400 ms on empty canvas | starts a selection rectangle at that point |
| Two fingers | pan and zoom about their midpoint, the drawing under the midpoint staying under it |

- Two fingers also work in read-only editors that are not fitted. Fitted views (a figure on a page)
  keep no gestures, as with the wheel.
- A second finger takes over from the first while nothing has changed yet: a pan, a selection
  rectangle, a wire being drawn, or a part pressed but not moved. A part already moved keeps
  moving with the first finger; the second one is ignored.
- When one of the two fingers lifts, the gesture ends; the other does nothing until it lifts too.
- The tolerances are in screen px, so the zoom does not change them.

---

## 3. Pen routing

Only an editor whose kit has an `ink` adapter takes ink: the electronics and Kirchhoff editors
(`circuitKit`), unless the host passes `ink={false}`. Read-only editors and previews take none. In
the logic editor a pen works as the mouse.

| Press | Does |
|---|---|
| Pen down and moving (more than 4 px) | a stroke, even over a part, so a label can be written across one |
| A stroke that closes on itself (end within 24 screen px of its start, at least 60 px and 3× that gap long) around parts or wires | a lasso: chooses the parts and wires with their place or a pin inside, and is not kept; around nothing it stays ink. From stage C only when the arbiter reads no symbol |
| Pen let go within 250 ms, moved less than 4 px | a tap: chooses and opens a part, as a click does |
| A press that is a pen bounce (§4.1) after the last stroke or tap, the gap in screen px (`isPenBounce`) | nothing: no tap, no stroke |
| Pen still within 4 px for 400 ms | a hold: on a part or a wire it moves it (the part is highlighted at once); on a pin it draws a wire; on empty canvas it draws a selection rectangle |
| Pen still for 250–400 ms, then let go | a dot of ink |
| Eraser end (`buttons & 32`) | deletes every part, wire and ink note it passes over (8 screen px, as a tap); lifted, all of them make one step of the history |

- **How:** the canvas sees the press first (`onPointerDownCapture`) and starts an `ink` drag. The
  part's own handler then calls its starter (`startMove`, `startEnd`, `startDraw`, `startCanvas`)
  as for the mouse, but under a pen press the starter only notes what a hold would start and what
  a tap does. Leaving the tolerance forgets both.
- **The live stroke** is drawn as `.ink-live`, from every coalesced sample where the platform gives
  them. Labels keep their places while it is drawn.
- **A finished stroke** joins the pending batch (§4.2); the batch goes to `kit.ink.read`, and what
  it returns enters the history as one step.
- **Palm rejection:** a touch is ignored while a pen is down or hovering over the canvas, and for 1 s
  after it was last seen.
- **No ink tool:** the mouse and fingers never draw (§1.3).

---

## 4. Strokes, batches and notes

### 4.1 Strokes (`src/ink/strokes.ts`)

A stroke is the samples from pen-down to pen-up: `{ x, y, t, p }`, in drawing coordinates, `t` the
event's `timeStamp` in ms, `p` the pressure (0.5 where the device has none). Nothing in `src/ink/`
imports the editors or Tauri.

| Function | Does |
|---|---|
| `resampled(stroke, spacing)` | points `spacing` apart along the path, `t` and `p` interpolated; both ends kept, the last step may be shorter |
| `smoothed(stroke, passes)` | the `[¼, ½, ¼]` kernel on the positions, the ends pinned |
| `boxOf`, `pathLength`, `diagonalOf` | the axis-aligned box, the length of the path, the box's diagonal |
| `simplify(points, ε)` | Ramer–Douglas–Peucker, both ends kept |
| `convexHull`, `minAreaRect` | the hull (monotone chain) and the smallest turned rectangle around it |
| `fitEllipse` | the direct least-squares ellipse (Fitzgibbon; Halíř and Flusser's stable form) |
| `corners(points, params)` | the corners of a closed stroke: RDP vertices taken as a loop, weak turns dropped, short edges merged, spikes where the pen doubled back removed |
| `isBounce(last, next, params)`, `debounced(strokes, params)` | a pen bounce: `next` starts within `bounceTime` and `bounceGap` of `last`'s end and lasts less than `bounceDuration`; `debounced` joins each onto the stroke before it |

The geometry is ported from RInk (`shape/fit.rs`, `shape/mod.rs`, `geom/smooth.rs`), which its
author relicensed under MIT for this; the file's header says so. Resampling is new.

Every threshold lives in `InkParams` (`src/ink/params.ts`), modelled on RInk's
`RecognitionParams`: fractions are relative to the size their field names; distances named
"screen" are screen px, divided by the view's zoom.

| Field | Default | What |
|---|---|---|
| `spacing` | 2 | resampling distance, drawing px |
| `smoothing` | 1 | passes of the kernel |
| `simplifyEpsilon` | 0.04 | RDP ε for corners, × the box's diagonal |
| `cornerMerge` | 0.1 | edges shorter than this × the diagonal (or 1.5 × the start–end gap) merge |
| `cornerMinTurn` | 30° | weaker turns are no corners |
| `bounceTime`, `bounceGap`, `bounceDuration` | 30 ms, 16 px, 20 ms | a pen bounce (see below) |

**Pen bounce.** On the Surface under Linux, about one stroke in ten is followed by a ghost: the pen
touches down again as it lifts, 11 or 12 ms after the end and within 13 px of it (the pen still moving), for 8 to 15 ms
and 2 or 3 samples. A dot drawn on purpose lasts 48 ms or more. Such a ghost belongs to the stroke
before it.

Tests generate strokes with `src/ink/synthetic.ts`: seeded lines, boxes, ellipses and circles,
zigzags, coils and scribbles with a slow wobble and jitter, closed shapes ending with the pen held
still, as RInk's test strokes do.

### 4.2 Batches and notes (`src/ink/batch.ts`, `SchematicEditor`)

A finished stroke that is no tap and no lasso is **pending**: drawn like the live stroke, not yet an
element, not in the history. `InkBatch` holds the pending strokes of one editor.

| When | Then |
|---|---|
| `pause` (500 ms) after the last pen-up | the batch is read |
| The mouse, a finger, or the pen off the canvas presses anywhere in the editor | the batch is read after that press's own change |
| A key other than `Ctrl+Z` (and the modifiers alone) | the same |
| `Ctrl+Z`, or the undo button, with strokes pending | the last pending stroke is dropped; the history is untouched |
| Save or Load (buttons in the editor's toolbar) | read by their press; a loaded file (a new `fitKey`) forgets what is still pending |
| The editor leaves (another mode) | the batch is read into the drawing it belonged to |

- **After, not before:** a flush is asked for during the event and runs in a layout effect after
  that event's render, so a part moved or deleted by the same press or key is moved or deleted in
  the drawing the strokes are read into.
- **The palm** (§2) reads nothing.
- **Reading:** `kit.ink.read(strokes, elements, { zoom })` returns the whole drawing afterwards; it
  enters the history as one step, so one undo takes back a whole batch.
- **Clusters** (`clusters(strokes, zoom)`): two strokes belong together when some point of one is
  within `clusterGap` (40 screen px) of some point of the other, and the second began at most
  `clusterTime` (3 s) after the first ended; a cluster is what this links, directly or through
  others. Clusters come in the order of their first strokes.
- **Until stage C** `circuitInk` keeps each cluster as an ink note.
- **The editor's message** (`flash`, 5 s): a reading may return a text key; it shows in the status
  bar's note when the host's status has none.

### 4.3 Scribble to delete (`src/ink/scratch.ts`, `src/schematic/scribble.ts`)

A finished stroke is checked before it goes into the batch. When it is a scribble and covers
something, it deletes that and is not kept; a scribble over nothing is ink.

- **A scribble** (`isScratch`, ported from RInk's `scratch.rs`): along the principal axis of its
  path, the pen turns back at least 4 times, each after travelling 40 % of the extent, and sharply
  (the path 15 % of the extent before and after a turn at least 140° apart); the extent is at least
  16 screen px. A resistor's zigzag goes back and forth across its axis, not along it, and circles,
  coils and letters such as W, M and Z turn back too few times or too softly.
- **What it covers** (`scribbled`, `scribbledStrokes`), within its convex hull: a part or a note
  with at least half its body (grown by 2 px, so a note that is a line has an area); a wire with
  one of its segments crossed at least twice by the stroke; a pending stroke with more than half
  of its points.
- **Then:** the parts, wires and notes go through `editing.remove`, one step of the history, and
  the status bar says *Scribbled out; Ctrl+Z brings it back*; the pending strokes it covers are
  dropped from the batch.

### 4.4 Primitives (`src/ink/primitives.ts`)

What one stroke looks like. `primitives(stroke, zoom)` resamples and smooths it (`prepared`), runs
every fitter and returns what fits, best first, each with a score from 0 to 1 and its geometry. A
dot is nothing else; the others are all kept, since a symbol may want a lower reading.

| Primitive | Fits when | Geometry |
|---|---|---|
| dot | the box's diagonal is within `dotSize` (6 screen px) | `at`, `size` |
| line | no point is farther than `lineDeviation` (12 %) of the chord from it, and the path is at most `lineDetour` (25 %) longer than the chord | `a`, `b` |
| polyline | open; 2 to `polylineMaxSegments` (4) straight pieces after RDP, turns under `cornerMinTurn` dropped, a short hook at either end folded in (`vertices`); no point farther than `polylineDeviation` (10 % of the diagonal) | `points` |
| ellipse | closed (the ends within `closeGap`, 20 % of the diagonal); mean radial error under `ellipseError` (0.15) | `ellipse` (a circle when `rx ≈ ry`) |
| rectangle | closed; four corners turning the same way, each within `rectangleTurn` (30°) of a right angle; mean distance from `minAreaRect` under `rectangleError` (6 % of its diagonal) | `rect` |
| zigzag | open; at least `zigzagMinPeaks` (3) swings across the line between its ends, to alternate sides, moving forward; spacing and reach even (spread under `zigzagIrregularity`, 0.6) | `a`, `b`, the body `from`–`to`, `peaks`, `amplitude` |
| coil | open; at least `coilMinLoops` (3) swings to one side, coming back within `coilBack` (35 %) of the reach between them; spacing and height even | `a`, `b`, `from`–`to`, `loops`, `radius` |
| arrow | the longest piece is the shaft, first or last; every vertex past its tip is the tip again (within `arrowTipNear`, 12 % of the shaft) or a barb: back along the shaft within `arrowAngle` (70°), at most `arrowHead` (60 %) of it long. Barbs on both sides score 1, one barb `arrowOneBarb` (0.6) | `tail`, `tip` |
| scribble | `isScratch` (§4.3) | `box` |

- **Swings** (`swings`): the stroke measured along the line from its first point to its last and
  across it; it turns back across the line where it has moved back `swingRetreat` (half) of its
  widest reach, and has none when it never leaves the line by `swingMin` (6 % of its length).
- **A head drawn apart** (`headedArrow(shaft, head)`): a V whose point lies within `arrowTipNear`
  of one end of a line and whose arms are barbs of it.
- **Recorded circuits** (B7's first `circuits` session) show that a box is seldom one closed
  stroke: the wire runs on into one side, and the other three are a U or single lines. Symbols
  (C3) therefore build boxes from straight pieces across strokes, not from `rectangle` alone.

### 4.5 Wires (`src/schematic/inkWires.ts`, `circuitInk`)

A cluster whose every stroke reads first as a line or a polyline (score at least `wireMinScore`,
0.3), or as a dot, becomes wires; any other cluster stays a note (until symbols, C3 and C4).

- **The ends** (`wireEnd`) snap onto the nearest pin or wire end within one grid step (20 px, in
  drawing coordinates); else onto the nearest grid point in the middle of a wire that joins, a T;
  else onto the grid. Each wire is added before the next stroke's ends are snapped, so strokes of
  one batch meet each other.
- **The path** (`gridPath`): a piece within `wireAxis` (20°) of an axis runs along it. Runs of
  pieces the same way lie on the grid line nearest the mean of their points, the first and last
  through the snapped ends. A single straight piece between ends out of line is laid by `route`;
  a single slanted one is an L with its corner at the far end, as a wire dragged into the open.
  A stroke whose ends snap to one point is no wire.
- **A dot on a crossing** (`joinedAtCrossing`): where an across piece and a down piece of two
  joining wires cross within one grid step of the dot, the first is cut there (`splitWireAt` in
  `wiring.ts`), so its two new ends lie in the middle of the other. A dot on no crossing makes the
  cluster a note.
- **Tidied** with `mergedWires`, as on pointer-up: a corner drawn as two strokes is one wire.
- **The ghosts** of a reading are the strokes that became wires (drawn in C5).
- `circuitInk(kit)` is made by `circuitKit` from itself, so it knows the mode's pins and wires.
- **Until text (D6)** a letter of straight pieces drawn alone, such as U, V or L, may become a short
  wire.

---

## 5. The capture app and the corpus

### 5.1 The recorder (`src/capture/Recorder.tsx`, `corpus.ts`)

`desktop/capture.html` records the ink corpus in `test/ink/`; it runs where the spike runs (§1.1),
in a browser or in the app's webview, and is not part of the app's release build. English only, as
a development tool.

- **Start:** a pseudonym (cleaned to `a–z0–9-`, remembered), the consent (the strokes, the
  pseudonym, the date and the device's kind go into the MIT corpus), and a script. The device's
  platform and browser come from the user agent (iPadOS: a Mac with touch points; the app's
  webview: `tauri`), its pointer type from the first stroke, as `pointerTool` names it (§1.3), so
  a pen under WebKitGTK is `pen`. GTK's stand-in mouse carries no pressure: there it is 0.5.
- **A prompt** is shown as text (a glyph with its name where it is ambiguous, a label with its
  subscripts set low), or as a picture: for a symbol, the part drawn in exactly the style asked
  for (`src/capture/styles.tsx`, since the editor draws one style per kind), turned as asked with
  its letters and signs upright, and the style also named in words; for a circuit, the editor's
  picture of a file of `test/circuits/`.
- **The box:** a line (baseline at 70 % of the height) for glyphs (320 × 260) and labels (up to
  1000 × 240); a 20 px grid filling the page for symbols and circuits.
- **Drawing:** pen, finger or mouse, coalesced events taken; after a pen has drawn on the page,
  touches are the palm and draw nothing; the eraser end draws nothing. A pen bounce (§4.1) is
  joined onto the stroke before it as it comes; `strokesOf` joins those of older recordings.
- **Buttons:** Next (`Enter`; only with strokes), Redo, Undo stroke (`Ctrl+Z`), Skip (a sample
  with `skipped` and no strokes), Back (takes the last answer back), Download so far, Pause.
- **Autosave:** the session after each answer and the pending strokes after each stroke, in
  `localStorage`; the start page offers to resume, download or discard it.
- **The order** of a script's prompts is expanded (`repeat`) and shuffled when the script says so,
  seeded by the session's id, and kept in the session.

### 5.2 The format

One JSON file per session, `<writer>-<yyyy-mm-dd>-<platform>-<script>.json` (the script's name
added to the plan's name, so that a day's sessions do not collide):

```
{ format: 'quantus-ink', version: 1, writer, session, date, script,
  device: { pointerType, platform, browser },
  samples: [{ prompt: { type, text?, kind?, style?, rotation? }, box: { width, height, baseline? },
              strokes: [[x, y, t, p]...][], skipped? }] }
```

Points in box px (y down) to 0.1, `t` in ms from the sample's first point to 0.1, `p` to 0.001.
`test/ink/README.md` lists the prompt types and the scripts; `test/ink/generate.py` writes the
scripts.
