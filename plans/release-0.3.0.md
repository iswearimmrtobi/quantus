# Release 0.3.0

What has to happen before 0.3.0 can go out. v0.2.0 is from 2026-11-06; since then `dev` has about
700 commits (AC circuits, pen input and its recognition, Basis-N tasks, logic checks, 21 themes,
the Android build, the web dev mode) that no CI run has seen yet.

Scope: no new feature beyond a short user guide for the pen. Packages: the AppImage and the .msi,
as for 0.2.0. Hand-drawing stage E, AC stage C, the desktop's Matrizen and Stochastik, and the
nested-integral speed-up go to 0.4.

## 1. A full CI run

- [x] Push `dev`, start *Check* by hand with `bundle: true`
  (`gh workflow run ci.yml --ref dev -f bundle=true`).
- [x] Run the Vitest suite (`npm test`) in `ci.yml` and in the Linux job of `release.yml`, after
  the typecheck.
- [x] Fix what it finds (clippy, tests, typecheck, Vitest, the Windows bundle) until it is green.
  Done on 2026-12-16: four outdated tests, an unused text, the Vitest window guard, the .msi
  version of a `-dev` build; green in run 49847374548.

## 2. Known bugs

- [x] One finger on a part moves the canvas instead of the part
  ([hand-drawn-circuits.md](hand-drawn-circuits.md) B3a): a finger within the touch radius of a
  part or wire grabs it. Checked on a touch screen in §5 (B2).
- [x] What the manual run (§5) finds: nothing.

## 3. Docs

- [x] `docs/docs/guides/electronics/hand-drawing.md` (new, short): what the pen does (tap, hold, loop, eraser
  end, scribbling), the parts and marks it reads, labels and values, what stays a note and why,
  tips (part first, then its leads). Linked from `electronics.md` and `kirchhoff/index.md`.
- [x] The 21 new themes: all 27 of `themes/` are in `basics/themes.md`; `reference/themes.md` names
  the colour-blind ones beside the high-contrast ones.
- [x] `reference/shortcuts.md`: the touch and pen gestures.
- [x] The guides of Basis-N, Logic and AC circuits against the changelog, and Electronics and
  Kirchhoff: added a resistor's rating and the equivalent source between A and B (Kirchhoff said
  sources could not be in such a drawing). Tison and `base_n_task` are core only, without a page.
- [x] The site builds without broken links (`npm run build` in `docs/`).

## 4. Housekeeping

- [x] `npm run licenses` in `desktop/`: both `THIRD-PARTY-LICENSES.md` came out unchanged. The
  crates new since 0.2.0 are the web dev server's, the workspace's own or already in the
  handheld's file (mlua), and `vitest` is a dev dependency.
- [x] `plans.md`: §5 only what is left; what goes to 0.4 marked **0.4**.
- [x] Tick AC stages A and B in `plans.md` and the hand-drawing stages once §5 has passed.
- [x] `CHANGELOG.md`: a paragraph of highlights at the top; *Added* in areas; entries that fix or
  change what is new in this release folded into the entry that adds it.
- [ ] Delete the local branch `backup/dev-before-split` if it is not needed any more.

## 5. Manual run (you), on the AppImage and the .msi from CI

- [x] Every mode: Physik, Algebra, Analysis (graph and sketch), LGS, Geometry, Verify, Basis-N,
  Logic, Electronics, Kirchhoff; the settings, the theme *Like the system*, a session saved and
  restored, English and German. Looked through on 2026-12-16, nothing found.
- [x] Files from 0.2.0: circuit, logic and session files (a power load `L1` keeps its name), the
  files in `example_circuits/` and `test/circuits/`.
- [x] AC ([ac-circuits.md](ac-circuits.md) A8): an RC low-pass at 50 Hz with R = 1 kΩ and
  C = 1/(2π·50·1000) F shows U_C = U/√2 ∠ −45°; with a DC source added, the blocks "DC" and
  "50 Hz" and the totals. The four `test/circuits/ac-*.json`; Bode plot and phasor diagram of
  `ac-rlc-series.json`.
- [x] Hand-drawn A1: the room for the given values in the labels on the canvas.
- [x] B2, touch screen: pan, hold for a rectangle, pinch, a finger on a part, a read-only figure.
- [x] B3, pen on the Surface (Windows and Linux): ink over a part, tap, hold to move, hold on a
  pin, hold on empty canvas, the palm on the screen.
- [x] C4d and F: circuits drawn with the pen (part, wire, part, labels), labels read at their part.
- [x] Windows: the .msi on a clean system (WebView2 bootstrapper), and uninstalled.

Done on 2026-12-16, nothing found. What fails goes into §2, then CI again.

## 6. Release ([RELEASING.md](../RELEASING.md))

- [ ] Version `0.3.0` everywhere RELEASING.md lists; `## [0.3.0] - <date>`, a fresh
  `## [Unreleased]`, the compare links.
- [ ] `git config user.email` is the no-reply address; PR `dev` → `master`; a last look at the
  artifacts.
- [ ] Merge (merge commit) → tag `v0.3.0` and a draft release; published by hand.
- [ ] `dev` rebased onto `origin/master` and pushed; bumped to `0.4.0-dev`.

## Not in 0.3.0

Hand-drawing stage B's corpus and stage E, AC stage C, the desktop's Matrizen and Stochastik, the
nested-integral speed-up, the link and the updater, the handheld, an Android APK in CI, signing, a
CSP (`"csp": null` in `tauri.conf.json`), .deb and NSIS in CI.
