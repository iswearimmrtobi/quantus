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
| 6 | Text: glyphs, labels, applying them, the arbiter, the report | D1–D7 |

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
| `pause` (500 ms) after the last pen-up, the pen out of range; `hoverPause` (1.5 s) while it hovers over the canvas; never while it is down | the batch is read; a stroke taking longer than the pause is not read under the pen, and a pause between two strokes of one part with the pen held over the drawing does not read the first alone (`InkBatch.pen`, fed by the editor's pen tracking, and on Linux by the shell's tool) |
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
- **Ghosts** (C5): a reading returns, per cluster, the strokes it read and the ids of the elements
  they made or changed (`InkGhost`); a note's strokes are none. The editor draws them in the
  accent colour over the drawing, fading from half to nothing over 3 s (`GHOST`, `.ink-ghost`),
  then drops them; a ghost whose elements are all gone (undone, deleted) goes with them, a batch
  read again replaces the ghosts of its strokes, and a file loaded clears them. The ids are for
  E1's alternatives.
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
| ellipse | closed (the ends within `closeGap`, 35 % of the diagonal: recorded circles stay open by 15 to 30 %; a stroke running on past its start is cut where it comes back closest); mean radial error under `ellipseError` (0.15); not boxy: a circle lies about 3.5 % of the diagonal off its `minAreaRect`'s outline, three sides of a box (a U, a C) on it, so under 2.2 % (3 % when the score is under 0.5) is no ellipse | `ellipse` (a circle when `rx ≈ ry`) |
| rectangle | closed; four corners turning the same way, each within `rectangleTurn` (30°) of a right angle; mean distance from `minAreaRect` under `rectangleError` (6 % of its diagonal) | `rect` |
| zigzag | open; swings measured from the least-squares line through the points (a zigzag begun at a peak has its ends off its middle); at least `zigzagMinPeaks` (3) to alternate sides, weak ones dropped only at the ends of the row; same-side peaks moving forward, a peak at most a quarter period behind the one before (a sawtooth's steep flank leans back); one end within half the reach of the middle line through the midpoints of neighbouring peaks (a coil's ends lie on its baseline); the period (peak to the next on the same side: a sawtooth's peaks come in pairs) and the peak-to-peak heights even (spread under `zigzagIrregularity`, 0.6) | `a`, `b`, the body `from`–`to`, `peaks`, `amplitude` |
| coil | open; at least `coilMinLoops` (3) swings to one side, coming back within `coilBack` (35 %) of the reach between them; spacing and height even | `a`, `b`, `from`–`to`, `loops`, `radius` |
| arrow | the longest piece is the shaft, first or last; every vertex past its tip is the tip again (within `arrowTipNear`, 12 % of the shaft) or a barb: back along the shaft within `arrowAngle` (70°), at most `arrowHead` (60 %) of it long. Barbs on both sides score 1, one barb `arrowOneBarb` (0.6) | `tail`, `tip` |
| scribble | `isScratch` (§4.3) | `box` |

- **Swings** (`swings`): the stroke measured along the line from its first point to its last and
  across it; it turns back across the line where it has moved back `swingRetreat` (half) of its
  widest reach, and has none when it never leaves the line by `swingMin` (6 % of its length).
- **A head drawn apart** (`headedArrow(shaft, head)`): a V (a tick at its point folded in) whose
  point lies within `arrowHeadGap` (30 % of the shaft) of one end of a line and whose arms are
  barbs of the arrow from the shaft's other end to that point.
- **Recorded circuits** (B7's first `circuits` session) show that a box is seldom one closed
  stroke: the wire runs on into one side, and the other three are a U or single lines. Symbols
  (§4.6) therefore build boxes from straight pieces across strokes, not from `rectangle` alone.

### 4.5 Wires (`src/schematic/inkWires.ts`, `circuitInk`)

A stroke that reads first as a line or a polyline (score at least `wireMinScore`, 0.3) becomes a
wire where one of its ends meets a pin or a wire, of the drawing or of a wire drawn before it in
the cluster (C4d: a wire starts at a part or a wire; a line that meets nothing stays a note, so on
an empty canvas nothing is a wire). A dot becomes a junction on a crossing.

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
- **The ghosts** of a reading are the strokes that became wires (§4.2).
- `circuitInk(kit)` is made by `circuitKit` from itself, so it knows the mode's pins and wires.
- **Until text (D6)** a letter of straight pieces drawn at a pin, such as U, V or L, may become a
  short wire.

### 4.6 Symbols (`src/ink/symbols.ts`)

Which parts the strokes of a cluster draw. `readSymbols(strokes, zoom)` returns the pieces, every
reading best first (`all`), and the best readings that share no piece of a body (`chosen`, each at
least `symbolMinScore`, 0.55). A reading is `{ kind, style, centre, rotation, score, length,
leads, pieces, leadPieces }`; kinds are named as the circuit editor's, rotations are its quarter
turns (the axis from pin a to pin b at rotation × 90°, y down), a resistor's may end in a half.

**Pieces** (`piecesOf`). A hand seldom draws a part in whole strokes: the recorded circuits show the
wire running on into a box's side, a box closed by a U, a side in two strokes, a coil drawn on in
the wire's stroke. So each stroke is cut into pieces first:

| Stroke reads as | Pieces |
|---|---|
| dot, ellipse, arrow | that, whole |
| scribble | a heavy bar (a straight piece end to end) when drawn back and forth along a line, at most a quarter as thick as long (a battery's short plate); else a mark |
| zigzag, coil | that, and its leads drawn on as straight pieces |
| else, with a zigzag or coil in one run between its big corners (RDP at 8, 12, 16 % of the diagonal), or once long straight leads at its ends are cut off (RDP at 2 %, end pieces of 15 % of the diagonal or more) | that, its leads, and the runs before and after as straight pieces |
| else | its straight pieces (`straightPieces`: RDP at most `pieceEpsilon`, 4 screen px, weak turns dropped; an end piece shorter than the join gap and a fifth of the next one, a flick as the pen lands or lifts, dropped; a closed stroke's first and last piece joined when they run on), or one mark when it is curvy (more than `pieceMaxSegments`, 12, or shorter than `pieceMinLength`, 6 px, on average) |

A stroke of one piece and a stroke of two or three (a V, with a tick at its point) near one of its
ends join into an arrow (`headedArrow`; the point within `arrowHeadGap`, 30 % of the shaft; the arms
may reach 80 % of a short shaft). An arrow in one stroke with a single barb shorter than a quarter of
its shaft is a hook (a plate's end), not an arrow.

**Lines.** Collinear straight pieces that meet or overlap join into lines, across a gap of up to
30 % of the shorter; they may lie off each other by half the join gap (`joinGap`, 8 screen px) and a
quarter of the shorter's length, so that bars a few px apart, and a wire leaving a thin box at
mid-height, stay apart.

**Bodies:**

- **Boxes:** two parallel lines (within `boxParallel`, 15°), apart 15 % to 130 % of their overlap.
  Each end is where pieces running across lie, the outermost within 30 % of the overlap of where it
  ends (one side may stop short or run on), and must be covered at least `boxCover` (half). Where
  that end covers less than 85 % (none, or a bar of a letter inside), it is looked for farther out,
  to where the longer side reaches but at most half the overlap (a long side may be a wire running
  on), and taken there when it covers better. A box
  holds nothing, a fill, or one small mark in its middle (at most 8 pieces): four wires around a gap
  make a rectangle too, with labels off its middle. A box inside a larger one about as good is made
  of its side and what is written in it.
- **What a box is:** a wiper makes it a potentiometer; a fill (a scribble, a zigzag, more ink than
  1.2 times round its outline) an inductor, and a zigzag that fills a box is no resistor of its own;
  a mark a power load or an impedance: a P (a bowl, or a stem drawn down and back up) or the
  editor's slash a power load, a Z (three long pieces, the first and last parallel) an impedance,
  else a square box a power load and a long one an impedance, which text (D) decides; nothing a
  resistor.
- **A wiper**, at a box or a zigzag that is not square: a piece across the body ending at the middle
  of a long side (within two join gaps, three with a head drawn at its end or an arrow) and running
  out at least 1.5 widths, 0.6 with a head or as an arrow; a piece of a longer stroke (a letter's, a wire's) only with a head, another stroke of
  two to five pieces (a V, or a cup drawn round) wholly within 40 % of the shaft of its tip, at the
  body; with a head, the gap is measured from the head's point nearest the body. Or an arrow drawn
  slantwise through the body.
- **Zigzags and coils:** resistors and inductors, as they are, at least `symbolMinSize` long. A
  coil's arcs are round and a zigzag's teeth sharp (`roundness`: the turn at each top over an eighth
  of the period, on the side the stroke swings farthest from its ends' line, and at the other
  turns; only for teeth ten resampling steps apart or more): a zigzag whose tops turn less than
  `roundTop` (40°) is no zigzag, a coil whose rounder side turns `sharpTooth` (60°) or more is no
  coil (a zigzag drawn to one side), and past round arcs a coil's cusps may overshoot the line by
  `coilCusp` (60 % of the reach).
- **Circles** (an ellipse, `ry/rx` at least 0.55), by what is inside:

  | Inside | Part |
  |---|---|
  | a straight piece through the middle (at least 1.25 radii long), reaching beyond the circle | voltage source, `circle-line` |
  | such a piece inside with an arrow's head drawn apart at one end, or an arrow inside beside it | current source, its axis the shaft's |
  | such a piece inside | the leads decide: along it a voltage source, across it a current source (`circle-line-across`); without leads both, low |
  | a sine (a stroke that is not one straight piece), and an arrow beside the circle | AC current source, its axis the arrow's |
  | a sine, and beside the circle a straight stroke of at most three pieces running round it (along the leads) with a barb, hook or tick at one end reaching back at most 75 % of it (a U's second stem reaches farther) | AC current source, its tip at that end |
  | an arrow | current source, its axis the arrow's |
  | a + (two short pieces crossing at their middles), and a − | voltage source, pin a at the + |
  | a straight shaft and the rest bunched at one end (a U cupped round it, a tick, a short hook drawn on; its middle in the front 30 %, unlike a +) | current source, its tip at that end |
  | a sine | AC voltage source, its axis the leads' |
  | nothing, at most one lead | terminal |
  | marks not read, leads on both sides | voltage source, its polarity unknown, low |

- **Plates:** two parallel lines with free ends (no line across meets an end), apart 10 % to 75 % of
  the longer, centred on each other: a capacitor when nearly equal, a battery (the long plate pin a)
  when one is shorter or heavy (a heavy bar, the other not).
- **Grounds:** a bar with free ends and two or more shorter bars (or dots) on one side, centred
  under it; a dot on another bar (within half the join gap and a tenth of the bar) is where its pen
  landed, not a bar; a short bar may lean as far as half the join gap over its length. A stem from the
  other side to its middle raises the score. Its centre is the pin: the stem's end, or a third of
  the top bar above it.

**Leads and rotation.** A lead is a straight piece leaving the body's end outwards within
`leadAngle` (30°); a square box or a circle without a drawn axis takes the axis with more leads. The
rotation comes from the axis (45° only for a resistor), from the wiper (local −y), or from a
ground's direction to its bars; kinds without polarity are turned by a half turn at most. A reading
loses up to 40 % off an axis (a resistor, which may be turned by 45° and is at most 22.5° off, up to
20 %: a hand draws 45° shallow or steep), and gains for each drawn lead.

**Measured** (`symbols.test.ts`): every kind and style of the capture script, at every quarter
turn, three sizes and three seeds (`syntheticSymbols.ts`), a box as the wire running into it and a U,
resistors at 45°, a coil drawn on in the wire's stroke. On the 8 recorded circuits, which the rules
were tuned on: 36 of 38 parts, one extra (the coil drawn in two strokes, its first stroke read as a
zigzag and the L beside it as a wiper); missed are that coil and a small box drawn loosely. On the
iPad `symbols` sessions (pen, Safari; tuned on too): 103 of 111 of tobifrosch's, and 106 of 111 of
James's, the second writer, who draws about two thirds as large (81 unseen, before the flicks, heavy
bars, hooks, short wipers, shafts through a circle, round arcs and shallow 45° were read). Missed
of James's: two filled boxes with the wire drawn through them, a Z read as a P, a sawtooth zigzag with a cupped head, and a
potentiometer drawn without its wiper. A whole circuit reads in 4 to 18 ms (on the development machine).

---

### 4.7 Into the editor (`src/circuit/ink.ts`)

`readCluster(cluster, elements, kit, zoom)` turns one cluster into elements, in this order:

1. **Parts.** Each chosen reading (§4.6) is placed (`placed`, `placeOf`): the kit's new part of
   its kind, turned as read; a ground's or a terminal's point snaps onto a pin or wire like a wire
   end. Other parts go to the grid point within `placeReach` (one grid step) of their snapped middle
   whose pins land on the most pins and wires (`placeLanding`, 40 px, each), then nearest to where
   they were drawn: along the axis at the body, across it halfway between the body and the mean of
   its drawn leads, since the wires run on from the leads (a lead's end may lie at a wire's corner,
   so the body counts too). Where both pins lie on one straight piece of a wire, the wire is cut there and the piece
   between the pins dropped (`insertedIntoWire`). A part is not placed where its body overlaps
   another part's (`ink.noRoom`), past two terminals (`canAdd`, `ink.twoTerminals`), or where the
   mode has no such kind (`ink.notInMode`, naming it: the reading's `flashKind`, which the editor
   names through `kit.paletteLabel`); then the whole cluster stays a note, with the message.
2. **Leads.** A lead drawn more than half a grid step beyond its pin, and a potentiometer's wiper
   drawn on, become wires from the pin, snapped at the far end as §4.5.
3. **Wires.** The straight runs left in the parts' strokes and the other strokes that read as
   lines become wires, each only where an end meets a pin or a wire, drawn before or in this
   cluster (so a letter's strokes do not); a dot on a crossing joins the two wires. A stroke at
   least a grid step long whose end piece runs at an open pin within `TIDY_REACH`, from outside
   that part's body, meets it too: a lead drawn as a stroke of its own, stopping short.
4. **Notes.** What is left is one note. A cluster with no part is wires alone (§4.5); failing
   that (a label drawn beside the wires), its strokes are read as in 3, and the rest is a note.

The strokes read are the ghosts. Wires meeting end to end merge as on pointer-up.

**Tidied** (`src/circuit/inkTidy.ts`, `tidied`), last, also after a cluster of wires alone: the
wires the cluster made, and none other but in 3.
A part sits at its own size on the grid and a wire on the grid line it was drawn along, so a lead
runs on into a body or steps over to a pin one line off.

1. **Through a part:** a new wire running straight over both pins of a part is cut there, the piece
   between dropped, as for a part drawn across a wire.
2. **Ends to pins:** an open end (on no pin and no wire) within `TIDY_REACH` (two grid steps) of a
   part's body goes to the pin of that part the wire passes nearest, within `TIDY_REACH`; the wire
   is cut at its nearest point to the pin and turns off there to it. A pin something else holds is
   taken only where the wire passes it, so a lead drawn into the body from a wired pin goes.
3. **Open ends to open pins** (`openEndsToOpenPins`): an open end within `TIDY_REACH` of an open
   pin (one nothing else holds) goes on to it, square; an older wire's end only to a new part's pin
   (the wire was read before the part at its end). Pins something holds are not joined, which could
   make a wrong contact.
4. **Merged**, so a step where two wires meet end to end lies in one wire; one that took a new wire
   in counts as new.
5. **Straightened:** a piece of at most `TIDY_STEP` (one grid step: two are drawn on purpose, a wire
   above the pins it runs between) goes where the run on one side of it can move across onto the
   line of the other side: a Z's step, a hook at an end, the bottom of a U. The shorter such run
   moves, and only where the wire then has fewer bends and neither it nor the pieces stretched to
   it are held by another element, run through a body or along another wire, or come onto a pin
   or wire end the wire did not touch.

Open ends left are not closed or dropped: on the recorded circuits each lies at a part not read, and
shows it. **Measured** (`circuit/ink.test.ts`, each circuit in its mode, as one batch): 46 bends,
16 of them the files' corners, and 15 open ends without the pass; 28 and 8 with it.

**The lasso.** A pen loop chooses parts only when one of them lies wholly inside it (its place and
every pin): a box or circle drawn across a wire or round a wire's end is ink. The rest of the
arbitration between a loop, a part and text is D6's.

### 4.8 Drawing order (C4d)

People draw a circuit in an order the reader leans on:

- **A part read is settled** (`InkReading.settled`): what is drawn next is read into the drawing
  it made, never again with it. Read again (§4.2) is only for a batch that placed no part: a lead
  drawn first, a note.
- **A wire starts at a part or a wire** (§4.5): one end must meet a pin or a wire, so a line on an
  empty canvas is a note; part, wire, part is the usual order, the far end waiting for the next
  part (`openEndsToOpenPins` joins it).
- **Marks come after their body, and change the part** (`marked` in `symbols.ts`, `markedPart` in
  `circuit/ink.ts`, tried on each cluster before `readCluster`). A cluster wholly within a part a
  mark changes is read against that part's body as the editor draws it: a resistor's box (out to
  80 px across, for a wiper drawn on beyond its pin) handed to the box dressing, a circle (out to
  2.8 radii) as an ellipse piece and its two leads, an AC source with its ~ too, handed to the
  circle reading. Every stroke must be a mark's; an impedance needs a mark of some size that is no
  P, a power load a P. Marks are read at `markZoom` (2) times the zoom, as the editor's parts are
  about half the size hands draw symbols at.

  | Part | Drawn into it | Becomes |
  |---|---|---|
  | resistor | a fill (scribble, zigzag, much ink) | inductor |
  | resistor | a wiper at the middle of a long side, or an arrow across | potentiometer |
  | resistor | a Z (a mark of some size, no P) | impedance |
  | resistor | a P | power load |
  | unfinished source | +/−, or a line along its axis | voltage source |
  | unfinished source | ~ | AC voltage source |
  | unfinished source | an arrow, or a line across | current source |
  | unfinished source | ~ and an arrow beside | AC current source |
  | AC voltage source | an arrow beside | AC current source |
  | current source | ~ | AC current source |

  The new part is fresh (no values) at the same place; its turn is the old one, or for a
  potentiometer and a source the one its wiper, signs or arrow give along the same axis, so the
  pins stay where they are and its wires stay joined. A wiper drawn out beyond its pin is a wire.
  Marks that make a kind the mode lacks (a fill in Kirchhoff, an inductor) leave the part as it is
  and are kept as a note, with `ink.notInMode` naming the kind.
- **The unfinished source** (kind `source`): a circle with leads on both sides and nothing in it
  (score 0.7, below every marked reading). It is placed where the mode has a source, drawn as a
  circle with its leads, offered by no palette, and left out of both requests; while the drawing has
  one, neither mode solves and `ink.unfinishedSource` stands in the failure's place.

**Measured.** The composed circuits are also drawn in order (`composedInOrder`, read batch by batch
with `readInOrder`): part by part, each wire from what is there, and with half the seeds a body's
marks after its wires, drawn into the part read, the writer's body stretched onto the editor's
(`marksInto`). Every recorded box and circle whose marks are apart is read the same way in
`capture/marks.test.ts`: james 39 of 41, tobifrosch 44 of 53. Tried and dropped: a wire drawn from
the drawing taken out of the symbols (it took a part's own lead), and open wire ends as landings in
`placeOf` (one writer lost nets at every weight).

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

### 5.3 Live recording (`src/capture/live.ts`, `LiveCircuit.tsx`)

The `live` script (`"live": true`) asks for the circuits of `test/circuits/` again, drawn as in the
editor: what is drawn is read as it is drawn, and the writer judges the result. It is data on the
recogniser in use (batches, pauses, a part's lead read before its body), not only on still drawings.

- **Reading:** each stroke waits in an `InkBatch` fed with the pen's state (§4.2: never read under
  the pen, `hoverPause` while it hovers, `pause` once it is away), and each batch is read by
  `circuitInk` of the circuit's mode (Kirchhoff's where the file has terminals, else the
  electronics editor's) as `SchematicEditor` reads it: again with the last batch where it goes on
  drawing it (`liveRead`). No scribble deletes and no history: **Redo** starts the drawing again,
  **Undo stroke** drops a stroke not read yet.
- **Shown:** the circuit read, drawn over the strokes in the box's coordinates (the editor's at
  zoom 1), with the editor's message of the last read.
- **The verdict** answers the prompt in place of Next: **Read right**, **Read wrong** or **I drew it
  badly**. Pending strokes are read first.
- **Kept** in the sample's `live`: the mode, the reads (`{ strokes, again }`, the strokes of each
  batch as indices into the sample's strokes), the verdict, the circuit read (`elements`) and its
  score then. The pending strokes and the reads are autosaved, so a resumed session reads on.
- **The score** (`scored`): the target's parts, those found (by kind) and those extra; the target's
  nets and those matched, each net named by the kinds of the parts on it (`netsOf`; ideal wires
  join their ends and what lies on them). `isRight`: every part, none extra, every net.
- **Replayed** (`replayed`): the reads applied again with today's recogniser; `live.test.ts`
  prints the score next to the verdict and the score at recording.

### 5.4 The shape report (`src/capture/shapes.ts`, `shapes.test.ts`)

Precision and recall per class, printed per side of `test/ink/split.json`:

- **Symbol** (`symbolReport`): each `symbol` and `shape` sample read alone, its first reading
  against its prompt's kind (a dot or scribble should read as none), per kind and in all. Texts
  (`glyph`, `label`) read as a part are counted apart, as the arbiter's (D6).
- **Scribble** (`scribbleReport`): a sample is one where a stroke is (`isScratch`); the `scribble`
  prompts against every other sample. The others read as one are the false deletes, an upper
  bound: the editor deletes only what a scribble covers.
- **Wire** (`wireReport`): the composed circuits drawn in order (§4.8) and read as the editor reads
  them, each stroke by what its cluster last made (the ghosts' ids, §4.2): a wire's stroke is read
  where its cluster made or changed a wire, and a part's counts against wires where its cluster
  made wires and no part.

The test split is held to the targets (symbol 95 %, wire 98 %, scribble false delete under 1 %) for
what it holds; it holds only texts so far, so only the false deletes are measured there (0 of 610).
The sessions tuned on and the composed circuits (drawn from them) are guarded at today's numbers:
symbols 94.6 % read, 95.5 % precise (inductors 79 %, the lowest); scribbles 3 of 6 read, 5 false
(battery plates drawn back and forth, a box's fill), none of the fills drawn into a resistor
covers enough of it to delete it; wires 94.0 % and 98.7 % read, 99.1 % and 98.4 % precise (james,
tobifrosch). A writer's `symbols` session on the test side is what will measure symbols.

---

## 6. Text

### 6.1 The glyph classifier (D1)

Three methods were compared on the corpus' `glyphs` sessions (49 classes, 5 samples a class and
session; tobifrosch Linux, tobifrosch iPad, james iPad), each glyph against the nearest template of
every class, for top-1, top-3 and the time per glyph (Node, the development machine):

| Method | Templates (writers) → tests | Top-1 | Top-3 | ms |
|---|---|---|---|---|
| `$P` point cloud (32 points) | 5 (tobifrosch Linux) → both iPad sessions | 68.4 % | 85.1 % | 19 |
| DTW on x, y and direction (32 points, band 6) | same | 69.2 % | 82.9 % | 3.3 |
| `$P` and DTW summed | same | 71.8 % | 84.7 % | 22 |
| **Directional map and line context** | same | **80.8 %** | **93.3 %** | **0.25** |
| `$P` | 10 (tobifrosch) → james, unseen | 67.8 % | 82.9 % | 38 |
| **Directional map and line context** | same | **78.8 %** | **94.7 %** | 0.26 |
| DTW | 10 (tobifrosch Linux, james) → tobifrosch iPad | 83.7 % | 97.1 % | 6.7 |
| **Directional map and line context** | same | **85.7 %** | 95.5 % | 0.25 |
| Directional map and line context | 20 (all, half of tobifrosch iPad held out) → that half | 95.2 % | 100 % | 0.18 |

**Chosen: the directional map with line context, nearest template per class.**

- **The map:** the strokes are scaled by their box's longer side (at least 0.15 em, so a dot stays
  a dot), cut into steps, and each step's length is spread over a 4 × 4 grid (bilinear) and over 8
  directions (with sign) and 8 orientations (without), the directed half weighted 0.5. The square
  root of each cell, of the share of the ink in it. 256 numbers.
- **The line context:** the glyph's height, width, and its bottom's and top's height over the
  baseline, in em (the line's letter height). It tells `−` from `_`, `P` from `p`, `I` from `,`,
  `u` from `U` and `z` from `Z`, which no shape can. Its distance (heights weighted 1, widths and
  tops 0.5) is added to the map's at 0.2. The glyph sessions give the baseline; their em is the
  median height of the writer's digits. In a label both come from the label (§6.3).
- **Why:** the most accurate on every split, by 10 points on the first two; 50 to 100 times faster
  than `$P` and DTW, so a label's segmentations (§6.3) fit the 30 ms budget; and it does not care in
  which order the strokes of a glyph come, nor (for the undirected half) which way they run, where
  writers differ most. Variants that lost: a 3 × 3 or 5 × 5 grid, directions only, orientations
  only, slanted copies of the templates.
- **What it misses:** with one writer's 5 templates the other writer gets 4 of 5 glyphs right;
  95 % top-1 is reached only on a writer whose own glyphs are among the templates (personal
  templates, E2). The confusions left are `Z`/`2`, `U`/`V`, `G`/`6`, `R`/`B`, `p`/`µ`, `f`/`I`,
  `C`/`L`: the label grammar and the context of the part (§6.3) decide most of them, which is why
  the n-best list matters more than its first entry. A trained net (Later) only if the label targets
  are missed.

### 6.2 Labels (`src/ink/label.ts`, D3)

A label is read as a whole, against its grammar:

```
[name[_index]] = value
name[_index] = ?
value
name_index
```

- **The line:** of the strokes at least half as tall as the tallest, the upper median of their
  bottoms is the baseline (subscripts and descenders sit lower, so a tie goes to the higher), and
  the em is the larger of the median top's distance to it and their median height. On the label
  sessions the baseline lands within 0.15 em of the drawn line in the median, 0.3 em in nine of ten.
- **Glyphs:** the strokes in x order (by their boxes' middles); a glyph is one to four strokes in a
  row (`labelMaxStrokes`) that overlap side to side or nearly (`labelJoin`, em) and, past one
  stroke, are at most `labelMaxWidth` em wide. Each is read against every template on the main line
  and, where it could be a subscript (its middle low, under 0.9 em tall), also on its own line
  (its bottom the baseline, its height the em).
- **The grammar** is a state machine over the characters: a name letter (`U V E I P R C L Z f φ`), an
  index (digits, a part's letter and digits, or `i`) written as a subscript, after `_`, or on the
  line, `=`, then `?` or a value. A value is a number (a sign, a decimal comma or point) with a
  prefix and unit from `units.json`, `%`, a complex number `a±bj` (with `Ω` after it, optionally) or
  `bj`, or a polar one `a∠b°`.
- **The search:** a beam (`labelBeam` hypotheses per stroke, one per grammar state) over the
  segmentations. A glyph costs its distance plus `labelGlyph` (−0.8: below zero, so a stroke read as
  a glyph of its own is not swallowed by its neighbour); ending a glyph where the next stroke lies
  over it side to side costs up to `labelSplit` (the two bars of `=`, the dot of `i`); an index read
  where it does not sit (a subscript on the line, or the other way) costs `labelZone` times how
  much. What makes sense at the parts (§6.6) prunes and weighs the rest.
- **The answer:** the finished readings, cheapest first, one per LaTeX: the text as written
  (`R_3 = 4,7kΩ`), the LaTeX (`R_{3}=4{,}7k\Omega`; the value as the inspector takes it), the
  parsed form (`name`, `index`, `value` with its unit and dimension, or `unknown`) and the glyphs with
  their strokes.
- **Measured** on the test split (`capture/text.test.ts`, no context): 65 of 120 labels read exactly
  (james 26 of 60, tobifrosch 39 of 60), 97 among the first five, 10 ms a label (Node); with §6.6,
  77 and 104, beside their part 88 and 106. `labelGlyph` and the priors were set on these sessions, as no label session is on the template side. The
  misses are mostly glyphs of one writer read with the other's templates: `R` as `P`, `C` as `L`,
  `U` as `V`, `µ` as `M`, `k` as `6`; the part the label is written at (§6.3) decides most of the
  letters.

**Units** (`src/ink/units.json`): the prefixes `p n µ u m k M G` (`u` is written as `\mu`) and the
units `V A W Ω F H Hz` (prefixed), `°` and `%` (not), each with its dimension. `tests.rs`
(`ink_units_parse_in_the_engine`) puts every one, with every prefix, and the values of the `labels`
script into the field of a circuit that takes its dimension and solves it (D4).

### 6.3 Applying labels (`src/circuit/inkLabel.ts`, D5)

**`INK_FIELDS`** (`circuit/model.ts`): per kind, the fields a label sets, each with the names it
goes by and the dimensions its value may have (resistor `R`→`r`; a source's `U`/`V`/`E`→`u` and
`R_i`→`internalResistance`; `f`, `φ` at AC sources; `Z`→`z` complex or in Ω; …). Its results a label
makes targets of are `TARGET_QUANTITIES`, as in the inspector.

**Where a label goes** (`appliedLabel`): the box of its strokes against the parts' bodies.
1. A name whose letter is a kind's id letter, with an index (`R_3`, `V_1`, `P_1`), is the part of
   that id; V, I and P are quantities too, and the part comes first. With no such part, the nearest
   of that kind within reach takes the name. The reach is 3 grid steps, or 1.5 times the label's
   height where that is more (big handwriting, or written zoomed out: a label is as big on the
   screen whatever the zoom).
2. A quantity with an index (`U_1`, `I_R2`): the part the index names, or, for a number, the
   nearest whose id ends in it.
3. Without an index, and 4. a plain value: the nearest part within reach at which it means something;
   of two as near its box (a quarter grid step), the one nearer its middle (a wide label reaches
   towards the next part).
5. Nothing, or two parts as near its box and its middle: the label stays a note, "Which part?".

**What it does** there: a field whose name and dimension fit takes the value (where the label named
the part by its id, the dimension alone decides: `V_1 = 2A` is no voltage); else a result whose letter
or dimension fits becomes the target (every other target cleared, `withTarget`); `X = ?` marks a
reversible field as the unknown (its value cleared, `withUnknown`), or shows a result
(`shownAlso`); a name alone renames the part (`renamed`, `schematic/frames.ts`, the inspector's
rename too). A value written into the field marked unknown makes it known. Kirchhoff has no
targets: a label that would make one, or mark the unknown, stays a note, "No targets in this mode".

**In the editor** (`circuitInk`, `labelCluster`): a cluster nothing drawn reads in is read as a
label, with what the drawing takes as context (`labelContextOf`, §6.6), and is
taken when its glyphs lie within `labelMaxDistance` (0.85) of their templates on average (labels
read rightly: 0.72 in the median; symbols: 1.10). The change is the batch's step; a new name comes
back as `InkReading.renamed`, and the editor renames it in the frames beside the step. Letters taken
for parts (`=` as a capacitor's plates, `0` as a terminal) are the arbiter's (§6.4).

### 6.4 The arbiter (`src/ink/recognize.ts`, D6)

Each cluster is read as drawn, as written, or as a part drawn and then its label written after it.
Marks drawn into a part already placed come first (§4.8); scribbles before that, stroke by stroke
(§4.3).

- **A label** (`isLabel`) has two glyphs at least and means something (a name, `= ?`, or a value
  with a unit); it is written at the size of handwriting (an em of at most `labelMaxEm`, 120 screen
  px: the writers' labels have 43 and 84 in the median, at most 113; no glyph longer than
  `labelMaxWidth` em, so a wire is no `_`); its glyphs lie within `labelMaxDistance` (0.9) of their
  templates on average (the ink alone: `meanDistance` leaves out §6.6's priors), 0.05 more
  (`labelNearPart`) where it starts with a name that goes to a part. An `f` and a `φ` may be a
  quarter longer than `labelMaxWidth`: they reach above and below the line.
- **Written** where the cluster reads as a label and the parts read in it explain less than
  `labelCover` (0.8) of its ink: in a written label a `=` reads as a capacitor's plates and a `0` as a
  terminal, but the rest as nothing (a quarter of the ink in the median; on drawn symbols all of it).
- **Split** where it is not: after the first part in drawing order, then after the next, the first
  place where the strokes left read as a label that the parts read in them explain less than
  `labelSplitCover` (0.5) of (a resistor's box drawn as big as the name beside it is no text). The
  part is read first, then the label, with the part now near it as context.
- **The letter in a box** (impedance `Z`, power load `P`) is read by the glyph classifier on its own
  line, within `glyphMarkDistance` of its templates; else its shape is guessed as before.
- **Measured** (`capture/shapes.test.ts`, each sample alone, no part near): of the test split's
  labels 7 of 120 are taken for parts (5.8 %, 9 before §6.6; the target is under 1 %: the labels of one writer read
  with the other's glyphs lie too far from their templates), of the symbols tuned on none of 222 is
  taken for text (target met); lone glyphs written alone are taken for parts 86 of 490 times (`°` and
  `%` as terminals, `=` and `H` as plates): written alone they are no label, and in the editor a
  small circle is a terminal. Scribbles' false deletes, wires and symbols are as in §5.4. Reading a
  cluster's symbols twice (the arbiter, then the editor) is saved by `readSymbols` keeping its last
  reading per list of strokes.

### 6.5 The label report (`src/capture/text.test.ts`, D7)

On the test split of `test/ink/split.json` (tobifrosch's iPad and james's `glyphs` and `labels`),
against the plan's targets, and guarded at today's numbers where they are missed:

| What | Today | Target |
|---|---|---|
| Glyph top-1 (top-3) | 79.8 % (93.9 %) | 95 % |
| Labels read exactly (among the first five), no context | 64.2 % (86.7 %) | 90 % |
| The same beside the part they were meant for (§6.6) | 73.3 % (88.3 %) | 90 % |
| Labels taken for parts (§6.4) | 5.8 % | under 1 % |
| Parts taken for text (§6.4) | 0 of 222 | under 1 % |
| A label read by the editor's ink, beside a resistor | 12.5 ms median, 21.4 ms p90, 51.7 ms max (AMD Ryzen AI 9 HX 370, Node) | 30 ms on the Surface |

The glyph templates are one writer's (tobifrosch, Linux): the text targets wait for more writers on
the template side or for personal templates (E2). The test checks too that `templates.json` is what
`npm run ink:templates` makes of the template sessions.

*Beside their part* (`labelReport(…, { withPart })`): each label read with the context of the
drawing its prompt names (`drawingFor`: `L_6 = 1mH` an inductor L6, `I_R2 = 2A` a resistor R2,
`24V` a voltage source, `P_9` a potentiometer), and a part of another kind on its other side, as
near nearly.

### 6.6 What makes sense at the part (stage F)

No one writes `R = 10µF` beside a capacitor, or `U = 10A`. The reader asks what the drawing takes,
from the same tables a label is applied by (`INK_FIELDS`, `TARGET_QUANTITIES`), so reading and
applying agree (`inkLabel.test.ts` checks it at a part of each kind).

- **Never** (the grammar, no drawing needed): a number with a leading zero before a digit (`070`;
  `0,5` is one); the index `i` after anything but `R`; a part's id as an index after anything but a
  quantity (`U_R2`; not `R_R1`); a value without a name and without a unit (`660,12`); a negative
  resistance, capacitance, inductance or frequency.
- **The context** (`LabelContext`, `labelContextOf`): per name, the dimensions its value may have
  at a part it may mean. Without an index the parts within reach (`R`, `U`, `R_i`; `''` for a
  plain value); with one any part of the drawing, by what that name takes there (`U#`: `U_1` at
  the part numbered 1), and a part's id as a name all the part takes (`V_1 = 2A`, V1's current).
  Without a context each name's own dimensions stand in.
- **In the beam:** a unit is cut off as soon as no unit the name takes can start with it, and a unit
  read to its end must be one (`uH` begins `uHz`); a first letter no part takes costs
  `labelForeign` (0.3).
- **A finished reading** costs, beside its ink: `labelNowhere` (0.6) where it goes to no part
  (`fits`, `appliedLabel` itself, two parts as near counted as a fit); `labelNoUnit` (0.3) for a
  named value without a unit; `labelDecade` (0.3) per decade outside its unit's range in
  `units.json` (R 1 mΩ–100 MΩ, C 1 pF–100 mF, L 1 nH–10 H, U 1 µV–100 kV, I 1 nA–10 kA, P 1 µW–
  10 MW, f 10 mHz–1 GHz), at most three, as much for a zero with a prefix or a polar angle past
  360°; `labelMantissa` (0.15) per significant digit past two (`606W` against `60kW`);
  `labelIndex` (0.4) for an index that names no part of the drawing (`V_5` where V4 is), half for
  one that reaches a part by its number only (`P_1` at R1).
- These costs are the reading's `prior`, kept apart from its ink: they rank the readings, and
  `meanDistance` (is it text at all?) leaves them out.
- **Measured** (§6.5): exactly read 65 → 77 of 120 without a drawing, 71 → 88 beside the part; the
  arbiter's labels taken for parts 9 → 7, parts taken for text still none. What is left are glyphs
  of one writer read with the other's templates where both readings make sense (`2,5mH` as `2,5nH`,
  `U_R7` as `V_R7`, `470Ω` as `670Ω`).

