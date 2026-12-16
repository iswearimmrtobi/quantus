# Quality of life before 0.3.0

Fixes and small features for the circuit editors and the app, asked for before the release.

## Done

- [x] Unit names and Greek words become symbols (`desktop/src/schematic/symbols.ts`). A part's value
  fields turn `10Ohm`, `\Omega` → Ω, `10uF`/`mu` → µ, `30deg` → ° and `pi`, `phi`, `omega`, … → π,
  φ, ω as they are typed. A Greek word right before the caret waits until something follows, as
  `pi` may still become `pint`. The canvas and the exported pictures show older values the same way
  (`shownLatex`). The engine reads typed Greek characters as their commands (`π` as `\pi`), except
  µ, μ and Ω, which are units.
- [x] The app zooms up to 350 % (`ZOOM_MAX` in `shell.rs`).
- [x] Wiring rules (`desktop/src/schematic/routing.ts`):
  - A wire leaves and reaches a pin outward or sideways, never back through its part
    (`pinOutward`, `legalEnds`).
  - A wire never runs along another one; crossing or meeting at a point is fine (`overlaps`).
  - `clearRoute` lays the usual shape where it keeps the rules. Otherwise it tries the other L,
    a shifted middle, a way round, and last a grid search.
  - A drawn wire with no clear way turns red and is not drawn. Moves, nudges and turns, and a
    pulled wire end, wait where they were (`faultsAdded`).
  - Pen-drawn wires keep only the pin rule. Overlap avoidance cost the ink corpus two nets,
    because the reader joins strokes drawn along a wire.

## Open

- [ ] Touch panning jumps on the Linux laptop. A recorder is in place (Ctrl+Shift+F12, then again
  to save; `pointerLog.ts`). Record a session where the canvas jumps, find the cause in the events,
  fix it, and make a replay test from the recording. Suspects:
  - a lost `pointerup` or `pointercancel`
  - `isPrimary` set on every touch (a second finger would then forget the first one)
  - WebKitGTK's emulated mouse events mixed in with touch
  - pointer ids reused
  - a stale view as the pinch's origin
- [ ] Manual run in the app: the symbols as typed, the 350 % zoom, drawing around a part and beside
  a wire, a refused wire, and moving parts with wires.
