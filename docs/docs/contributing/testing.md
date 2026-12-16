---
sidebar_position: 4
---

# Testing

Quantus has two kinds of tests:

1. **`cargo test`**: about 1,100 tests that run in a few seconds. Run them before every commit.
2. **The generated test set** in `test/`: 112,540 cases run by a separate program, for broad
   coverage of the engine. A full run takes about 4 minutes, so run it when you change the engine's
   behaviour, not on every commit.

The frontend (`desktop/src/`) is checked by `npm run typecheck`; the pure modules of the schematic
editors (geometry, nets, label layout, the circuit models) have unit tests next to them
(`*.test.ts`, run by Vitest with `npm test`). The renderer's calls into the engine are covered by
the Tauri IPC tests below.

How many tests of each kind there are, file by file and category by category, is listed on
[Test inventory](test-set.md). The tables below describe the main files; their counts are older.

## Running

```sh
cargo test --workspace                          # everything below, about 10 s plus build time
cargo test -p quantus-core                      # only the engine
cargo test -p quantus-desktop                   # only the Tauri commands
cargo test -p quantus-core --test golden        # one integration test file
cargo test -p quantus-core binomial             # every test whose name contains "binomial"
cargo test -p quantus-core --test golden -- --nocapture   # show println! output

cd desktop && npm run typecheck                 # TypeScript of the renderer
cd desktop && npm test                          # the renderer's unit tests (Vitest)
```

The number crates are built with `opt-level = 3` even in debug builds (see the root `Cargo.toml`);
without that, the integral cases run several times slower.

No single test should take longer than a second. Today `tests/golden.rs` breaks that rule (about
5 s, see [plans.md](https://github.com/iswearimmrtobi/quantus/blob/master/plans/plans.md)); everything else finishes in under 0.2 s per file.

## Unit tests (270)

`#[cfg(test)] mod tests` blocks inside the source files. They test one module at a time and live
next to the code they test, so the file you change is also where its tests are.

| Where | Tests | What |
|---|---:|---|
| `crates/quantus-core/src/analysis/` | 80 | Analysis mode: expression tree, conversion from and to LaTeX, evaluation, simplifier, exact radicals and trig values, derivatives with working, intervals, polynomial division, equation solving, domains, limits and asymptotes, antiderivatives, input, tangent, area and value table, plot sampling, the time budget |
| `crates/quantus-core/src/electro/` | 36 | Circuit solver, wire resistance, reverse solving, material table |
| `crates/quantus-core/src/num.rs` | 15 | Exact numbers, rounding, powers, π and roots |
| `crates/quantus-core/src/quantity.rs` | 11 | `PhysicalQuantity`: arithmetic, conversion, dimension errors |
| `crates/quantus-core/src/api.rs` | 13 | The JSON shape the app receives (`CalculationResponse`, `AnalysisResponse` and the analysis tasks) |
| `crates/quantus-core/src/eval/` | 21 | Calculator steps and their detail levels, evaluator, substitution, numeric root scan |
| `crates/quantus-core/src/latex/` | 28 | Lexer, number formats, serializer, exact forms (`\frac{\sqrt{2}}{2}`, `\frac{\pi}{2}`) |
| `crates/quantus-core/src/units/` | 17 | Dimensions, unit lookup, conversions |
| `crates/quantus-core/src/` (rest) | 29 | Sessions, settings, error messages, message language, algebra pipeline, rational roots, steps merged and filtered by detail level |
| `desktop/src-tauri/src/tests.rs` | 20 | The Tauri commands through Tauri's own IPC layer with a mock runtime, as the renderer's `invoke` reaches them: evaluation, variables, error positions, settings and circuit files, the menu, the analysis commands at a set precision and with their errors |

## Integration tests (263)

`crates/quantus-core/tests/*.rs`. Each file is its own test binary and uses only the public API of
`quantus-core`.

### Golden tests: parity with the old Kotlin engine

The engine was ported from Kotlin. Before the Kotlin code was removed, its tests and the behaviour
of the libraries it used (Symja, Indriya) were dumped to JSON in `crates/quantus-core/tests/golden/`.
These files replay those dumps, so the Rust engine is checked against what the old program did.

| File | Data | What |
|---|---|---|
| `golden.rs` | `evaluate.json`, `sessions.json` | 254 stateless calculations (result, LaTeX, unit, value, warnings, errors) and session scenarios with variables |
| `latex_golden.rs` | `roundtrip.json`, `parse_errors.json` | LaTeX parse/serialise round trips, and parse errors with their position |
| `quantity_golden.rs` | `quantity_cases.json` | 81 `PhysicalQuantity` operations |
| `units_oracle.rs` | `units_symbols.json`, `units_format.json` | Every one- to three-character unit symbol (188,499 candidates) against Indriya: known or not, dimension, factor, offset, printed form; and 79 formatted units |
| `electro.rs` | `electro.json` | The circuit calculator's JSON interface: request in, the fields of the response that must match |

To add a case, add a line to the JSON file; the runner picks it up. `golden.rs`, `latex_golden.rs`
and `quantity_golden.rs` check every case and fail once at the end, listing each failing case with
how long it took (`tests/common/mod.rs`).

### Algebra

The symbolic simplification of rational expressions, built milestone by milestone:

| File | Tests | What |
|---|---:|---|
| `algebra_milestone1.rs` | 10 | Polynomials: monomial order, arithmetic, division with remainder, content, GCD and LCM |
| `algebra_milestone2.rs` | 11 | Finding the denominators of an expression, for domain restrictions |
| `algebra_milestone3.rs` | 14 | Binomial formulas, exact roots, factoring |
| `algebra_milestone4.rs` | 22 | Nested fractions, common denominators, expansion |
| `algebra_milestone5.rs` | 53 | The full simplification pipeline, checking that input and output are equivalent, that step texts name what the step changes, and the working each detail level shows (`design/step-detail.md`), chaining at every level |
| `algebra_milestone6.rs` | 4 | Wiring into parser, serializer, calculator and API |
| `algebra_reference_integration.rs` | 5 | One reference expression, `3 / ((x + 3)/(x - 2)) + ((x - 102)/(x - 4))/(x + 3)`, end to end |
| `algebra_simplification.rs` | 39 | The 14 categories of simplification the engine has to handle |
| `algebra_binomial_direction.rs` | 8 | When results are written as a binomial and when they are expanded |

### Other

| File | Tests | What |
|---|---:|---|
| `analysis.rs` | 43 | The analysis mode end to end: each section's result and the marked points for every case of `design/analysis-mode.md` §17, each expected antiderivative differentiated back, periodic families, constant functions, boundary points, German texts, the pq formula, input forms and errors, every solution having its step, no steps without a change, a time check, and the working each detail level adds |
| `basen_operators.rs` | 23 | Every operator of the Base-N mode on its own (`docs/docs/guides/base-n-operators.md`): `+ − · ÷`, `and`, `or`, `xor`, `xnor`, `<<`, `>>`, `shl`, `shr`, `sar`, `rol`, `ror` over every pair of 8-bit patterns (counts 0 to 10) and over the edge values of 16, 32 and 64 bits, signed and unsigned, against a reference, with the overflow note; `Not`, `Neg` and the sign; division truncating, MIN ÷ −1, multiplication past 128 bits; the identities between the operators (De Morgan, Neg and Not, the sum through xor and and, rotations undone); every spelling; prefixes in every base; the same operation typed in every base; precedence between every pair of levels and grouping from the left; `f32` and `f64`; refused inputs; the examples of the page; brackets as `\bigl( \bigr)`, `\mathopen{(}` and `\{ \}`, a negative shift count in an unsigned word, and a word command nested in another (`\operatorname{\mathrm{f32}}`, as MathLive writes the key). Run alone with `cargo test -p quantus-core --test basen_operators` |
| `complex.rs` | 10 | Complex results in imaginary mode |
| `geometry.rs` | 15 | The Geometry mode's points and vectors: their arithmetic, dot and cross product, length, unit vector, angle in both angle units, triple product, collinear and coplanar tests, areas and volumes, all exact; reading columns, `\vec{a}` and points `P(1\|2\|3)` or `(1;2;3)` (bars that separate coordinates against `\left\|…\right\|`, decimal commas, 2D input), and the operator each pair of types makes |
| `geometry_view.rs` | 24 | The shared 3D view of the Geometry mode: the camera's projection and depth (school view, view from above), the auto-fit box and the camera that fits it, the axes with round ticks and their numbers, points as markers with their names, lines clipped to the box, vectors as arrows from the origin, planes as the polygon of their cut with the box (square, hexagon, triangle, none) with an optional hatch inside it, spheres as an outline with rings of latitude and longitude (their far halves hidden), circles as rings of short segments; all of it far to near with the labels last, crossing planes split along their intersection line (parallel and identical ones not), lines and axes cut where they pass through a plane |
| `indefinite.rs` | 7 | Integrals without limits and derivatives without a point in the calculator: the antiderivative with `+ C`, derivatives of higher order and in prime notation, Physics mode, the working, a point taken from the session, and the errors for other letters, units, no elementary antiderivative and use inside a calculation |
| `logic.rs` | 122 | The Logic mode (`design/digital-logic.md` §11): the expression and minterm-list parser in every notation, precedence and errors, round trips through LaTeX; truth tables and canonical forms; the reference functions (majority, XOR of 3, full adder, segment *a* with don't cares, a cyclic chart with two solutions, constants) and the minimal DNF of all 256 functions of 3 variables and a sample of 4 against a brute force; KV layouts, bars and blocks; NAND and NOR forms; circuit checks, tracing, delay and the critical path; generated circuits and their layout; the checks of equivalence, KV blocks and forms; the working at every level in both languages; the API, its tasks and the LaTeX `tabular` exports. Run alone with `cargo test -p quantus-core --test logic` |
| `logic_operators.rs` | 37 | Every operator of the Logic mode on its own (`docs/docs/guides/logic/operators.md`): the truth tables of NOT, AND, OR, XOR, XNOR, NAND, NOR and the constants; every spelling (LaTeX, Unicode, ASCII, words, words in `\mathrm{}` and its kin, brackets including `\mathopen{(}`, spacing); AND, OR and XOR of 2 to 8 operands, chains of XNOR; precedence between every pair of levels; refused inputs (chains of NAND and NOR, implication, missing operands); writing in both notations and reading back; the laws of Boolean algebra and NAND and NOR as universal gates; every gate type over its input counts, traced back, with too few or too many inputs; the API's table for each operator typed and each gate drawn. Run alone with `cargo test -p quantus-core --test logic_operators` |
| `settings.rs` | 12 | Each user setting switches its reading or writing rule; the calculator's working by detail level |

## The generated test set (112,540 cases)

`test/` holds a large set of generated cases across arithmetic, functions, equations, derivatives,
integrals, limits, algebra, physics with units, complex numbers, syntax errors, and every mode:
linear systems, Verify, Base-N, Matrix, Statistics, Distributions, Analysis, Geometry, and a few
circuits for Electronics and Kirchhoff. A last category, `open-features`, holds the features that
were open in `plans/plans.md` until 2026-11-04, written as gaps first; new open features get gap
cases there, so the set shows when one lands. Every expected
value is computed by the Python generator, independently of the engine.

```sh
cargo run --release -p quantus-core --example run_cases                    # all cases, a few minutes
cargo run --release -p quantus-core --example run_cases -- --filter physics --fail-only
python3 test/generator/generate.py --check                                 # regenerate test/cases
```

The runner writes `test/results/summary.md` and `test/results/failures.jsonl`. Commit both after a
full run, so the repository records the last result. Case format, pass criteria, runner options and
the latest numbers are in [`test/README.md`](https://github.com/iswearimmrtobi/quantus/blob/master/test/README.md).

`test/algebra-simplification-cases.md` is a table of 2,500 hand-checked algebra cases. It is not run
directly; it defines the conventions the generator's algebra cases follow.

## Ink recognition

The pen's recogniser (`desktop/src/ink/`, `desktop/src/circuit/ink.ts`) is tested on the ink corpus
in `test/ink/` (see its README). Besides the unit tests, these Vitest files score it on recordings
and print what they read:

- `src/ink/symbols.test.ts`: the symbols sessions and the parts of the still circuit drawings;
- `src/capture/live.test.ts`: the still circuits and the live sessions, by parts and nets, with
  the nets read otherwise and the open pins under each;
- `src/capture/composed.test.ts`: the circuits of `test/circuits/` drawn from each writer's
  recorded symbols;
- `src/capture/shapes.test.ts`: the shape report, precision and recall of symbols (per kind),
  scribbles and wires; the test sessions of `test/ink/split.json` are held to the targets of the
  plan, the sessions tuned on and the composed circuits to today's numbers.

Each guards its totals, so a change may not read fewer. The thresholds in `src/ink/params.ts` can
be searched on one writer and checked on the others:

```sh
cd desktop && INK_TUNE=1 npx vitest run src/capture/tune.test.ts --pool=forks --poolOptions.forks.singleFork
```

`INK_TUNE_WRITER` names the writer tuned on (`tobifrosch`) and `INK_TUNE_MINUTES` the time budget
(10). It prints the changes it found and the scores before and after; take into `params.ts` only
what holds on the writers it was not tuned on.

## Touch and pointer recordings

On a device that pans, pinches or draws wrongly, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F12</kbd> in a
circuit editor starts recording every pointer and touch event the canvas gets, with the editor's
drag, the pointers it holds and the view at each one; pressed again, it saves them as
`quantus-pointer-log.json` (`desktop/src/schematic/pointerLog.ts`). A replay of such a file makes a
regression test for the gestures.

## Before committing

```sh
cargo test --workspace && (cd desktop && npm run typecheck && npm test)
```
