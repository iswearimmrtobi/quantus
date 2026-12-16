# Ink corpus

Handwriting and hand-drawn symbols for the recogniser of the circuit editors
([plans/hand-drawn-circuits.md](../../plans/hand-drawn-circuits.md), stage B6/B7;
[design/ink.md](../../design/ink.md) §5). Recorded with the capture app, published under the MIT
licence with the rest of Quantus.

| Path | What |
|---|---|
| `generate.py` | Writes `scripts/`. Standard library only, deterministic (seed 20261208). |
| `render.py` | Draws a session as one SVG to check it by eye; short strokes (dots, pen bounces) in red. |
| `scripts/*.json` | What the writers are asked to draw: `glyphs`, `symbols`, `labels`, `circuits`, `live`. |
| `sessions/*.json` | The recordings, one file per writer, script and session. |
| `split.json` | Which sessions are templates and which are tests (B7). |

## Recording

```sh
cd desktop && npm run capture        # Vite with --host, port 5175: http://<host>:5175/capture.html
cd desktop && npm run capture:build  # a static site in desktop/dist-capture/, for any web server
```

In a development build of the app, **Ctrl+Alt+P** (or a tap with four fingers) opens the same page
in the app's webview. `capture.html#spike` is the pen spike of B1.

1. Enter a pseudonym (never a real name), tick the consent, pick a script, and start.
2. Each prompt is drawn into a box: a line to write on for glyphs and labels, a grid for symbols
   and circuits. **Next** (the button, `Enter`, or a pen tap on it) keeps the strokes, **Redo**
   clears them, **Undo stroke** (or `Ctrl+Z`) drops the last one, **Skip** goes on without any,
   **Back** takes the last answer back.
3. Everything is saved in the browser (`localStorage`) after each stroke, so a closed tab loses
   nothing: the start page offers to resume.
4. **Live circuits** (the `live` script): draw as in the editor; what you draw is read after a
   pause (never under the pen, longer while the pen hovers) and the circuit read is drawn over it.
   Enter reads now. In place of Next, answer **Read right** when the circuit read is the one shown,
   **Read wrong** when it is not, and **I drew it badly** when your drawing itself does not show it.
5. At the end, **Download** saves `<writer>-<yyyy-mm-dd>-<platform>-<script>.json`. **Download so
   far** saves an unfinished session.

Only a pen, a finger or the mouse draws; once a pen has drawn, touches are ignored (the palm).
On Linux, the app's webview passes the pen on as a mouse; the recorder asks the shell which tool it
is, as the editors do, but gets no pressure there (0.5). A pen that bounces as it lifts (a touch-down
of 8 to 15 ms right after a stroke) is joined onto that stroke.

**The first two sessions** (`tobifrosch-2026-12-08-linux-glyphs` and `-circuits`) were recorded
before the recorder asked the shell: their `device.pointerType` was `mouse` and `touch` and was set
to `pen` by hand, and they keep the pen's bounces as short extra strokes, which `strokesOf` joins
onto the stroke before them. No pressure.

**The iPad sessions** (`tobifrosch-2026-12-10-ios-*`, pen, Safari) have `device.platform` `ios`:
that Safari names the iPad in its user agent. Safari sends most points twice and the pen about every
8 ms. The `symbols` session is on the template side: the symbol rules were tuned on it.

**The second writer** (`james-2026-12-11-ios-*`, pen, Safari on the iPad): `glyphs`, `labels` and
`symbols`. Before tuning, the symbol rules read 81 of his 111 symbols (73 %, against 100 of 111 for
the sessions they were tuned on); his `symbols` then went to the template side for the tuning (106
of 111 after it), his `glyphs` and `labels` to the test side.

## Format

```json
{ "format": "quantus-ink", "version": 1,
  "writer": "writer-a", "session": "3f2c9a1e-5b7d", "date": "2026-12-08", "script": "glyphs",
  "device": { "pointerType": "pen", "platform": "windows", "browser": "tauri" },
  "samples": [
    { "prompt": { "type": "glyph", "text": "7" },
      "box": { "width": 320, "height": 260, "baseline": 182 },
      "strokes": [[[112.5, 60.1, 0, 0.41], [113, 61.4, 8.3, 0.47]]] },
    { "prompt": { "type": "symbol", "kind": "resistor", "style": "zigzag", "rotation": 45 },
      "box": { "width": 1200, "height": 540 }, "strokes": [], "skipped": true }
  ] }
```

- **A point** is `[x, y, t, p]`: CSS px in the box from its top left corner, y down, to 0.1; `t` ms
  from the sample's first point, to 0.1; `p` the pressure from 0 to 1, to 0.001 (0.5 for a finger
  or the mouse).
- **`box`**: the drawing box's size; `baseline`, the line's height from the top, for glyphs and
  labels.
- **`prompt.type`**: `glyph` (`text`, one character), `label` (`text`, `_` starts a subscript, as in
  `R_3 = 4,7kΩ`), `symbol` (`kind` an editor kind, `style` how it is drawn, `rotation` 0, 45 or 90
  degrees), `shape` (`text`: `dot` or `scribble`), `circuit` (`text`: a file of `test/circuits/`,
  copied from its picture).
- **`skipped`**: the writer skipped the prompt; the sample has no strokes.
- **`live`** (the `live` script only, `design/ink.md` §5.3): the circuit was read as it was drawn.
  `mode` (`electronics` or `kirchhoff`), `reads` (one `{ "strokes": [0, 1], "again": false }` per
  batch read: the indices of its strokes, and whether it was read again with the batch before),
  `verdict` (`right`, `wrong` or `drawn-badly`: the writer's), `elements` (the circuit read, as the
  editor keeps it) and `score` (`parts`, `found`, `extra`, `nets`, `matched`, at recording).
- **`device.platform`**: `windows`, `linux`, `android`, `ios`, `ipados`, `macos`, `chromeos` or
  `other`; `browser`: `tauri` (the app's webview), `edge`, `chrome`, `firefox`, `safari` or `other`.

`desktop/src/capture/corpus.ts` defines the format; `readCorpus` and `strokesOf` read it back for
tests.

## Scripts

| Script | Box | Prompts | Asked |
|---|---|---|---|
| `glyphs` | line | `0–9`; the letters of `INK_FIELDS`, `PREFIX` and the units (U V E I P R C L Z f j k M m µ u n p G A B N F H W z i); `Ω φ ∠ ° = , . _ ? % + −` | 5 times each, shuffled |
| `symbols` | grid | each kind in each hand-drawn style at 0° and 90° (resistor also at 45°), a terminal, a dot, a scribble | 3 times each, shuffled |
| `labels` | line | 60 labels from the label grammar with realistic values | once each, shuffled |
| `circuits` | grid | 8 circuits of `test/circuits/`: divider, parallel, RC low-pass, two sources, Kirchhoff bridge, current source, potentiometer, RLC series | once each, in order |

The order is seeded by the session's id, so a resumed session keeps it. To change a script, edit
`generate.py` and run `python3 test/ink/generate.py`.

## Split

`split.json` (`{ "templates": [file…], "tests": [file…] }`, file names in `sessions/`) names the
sessions whose samples are templates (the glyph classifier's references, the
symbol table's tuning) and the sessions kept for tests. One Windows and one Linux session of every
script go to the templates, the others to the tests.
With more writers, a writer kept wholly on the test side
measures how well an unseen hand is read.

## Composed circuits

`desktop/src/capture/composed.ts` draws the circuits of `test/circuits/` from each writer's
`symbols` session: each part one of their samples of its kind, laid onto the part's axis (a
potentiometer mirrored so its wiper is on the file's side), the circuit scaled up to the writer's
size (the median length of their symbols, leads included, over a part's 80 px pin span), and the
wires drawn by hand from where the samples' leads end, their ends now and then short or run on. A
pin no wire ends at gets its lead drawn on to it. Circuits with wires that have a resistance are
left out, as no pen draws those yet. `composed.test.ts` reads each circuit with three seeds per
writer and scores it as the live samples are (`scored`), so a writer's symbols session also tests
how parts and wires join.

## Consent

Before recording, the writer agrees that the strokes with their timing and pressure, the
pseudonym, the date and the kind of device and browser go into this corpus, published under the
MIT licence. No name, no user agent string and no screen size is recorded. A writer who wants a
recording removed is taken out of `sessions/` and `split.json`.

## Adding a writer

1. Record every script (four sessions each for the first corpus: two on Windows, two on Linux).
2. Put the downloaded files into `sessions/` unchanged.
3. Add the sessions to `split.json`, on the test side unless the templates need them.
4. Commit them with the writer's pseudonym in the message.
