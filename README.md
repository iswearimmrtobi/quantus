<div align="center">

<img src="desktop/build/icon.svg" alt="Quantus icon" width="128" height="128">

# Quantus

### A calculator for physical quantities, with LaTeX in and LaTeX out

*Type a formula, press enter, and get the working: symbolic, substituted, solved.*

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Rust](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri-2-24c8db?logo=tauri&logoColor=white)
![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=black)
![Release](https://img.shields.io/github/v/release/iswearimmrtobi/quantus)

[Download](#-download) •
[Features](#-features) •
[Building](#-building) •
[Documentation](#-documentation)

</div>

---

Quantus is a desktop calculator for SI units and symbolic maths. You write in a
MathLive formula editor (or straight in LaTeX), evaluate with <kbd>⏎</kbd>, and
get the result together with its working. The engine is a Rust library that the
Tauri app calls directly: no server and no child process.

```
m_1 = 2kg                       →   m_1 = 2\,\mathrm{kg}
F = m_1 \cdot 9{,}81\frac{m}{s^2}
    SYMBOLIC     F = m_{1} \cdot 9{,}81\,\frac{\mathrm{m}}{\mathrm{s}^{2}}
    SUBSTITUTED  F = 2\,\mathrm{kg} \cdot 9{,}81\,\frac{\mathrm{m}}{\mathrm{s}^{2}}
    RESULT       F = 19{,}62\,\mathrm{N}
```

The interface is in English and German (Settings → Language).

## 📥 Download

Get the latest version from **[GitHub Releases](https://github.com/iswearimmrtobi/quantus/releases/latest)**:

| | |
|---|---|
| 🐧 **Linux** | `.AppImage`, runs on most distributions |
| 🪟 **Windows** | `.msi`; needs WebView2, which Windows 10 and 11 include |

What changed between versions is in [`CHANGELOG.md`](CHANGELOG.md).

## ✨ Features

### 🧭 Modes

The mode is chosen in the top bar. Each one decides how letters are read; an example
under the empty input shows what fits.

| Mode | What it is for |
|---|---|
| **Physics** *(default)* | Units and physical constants are known; results are checked, converted and named (`N`, `J`, …) |
| **Algebra** | Every letter is a variable: simplify, factor and solve, no units or constants |
| **Imaginary** | As Algebra, but `i` is the imaginary unit and results may be complex, shown as `a + bi` |
| **Analysis** | Enter `f(x) = …` and get the whole curve sketch beside an interactive graph |
| **Linear systems** | Type a system line by line or as a matrix and get it solved exactly with the Gauss steps |
| **Electronics** | Draw a DC or AC circuit and see every part's voltage, current, power and resistance, with Bode plots and phasor diagrams |
| **Kirchhoff** | Draw a resistor network and get the junction and loop rules, their Gauss steps, every current and a power balance |
| **Geometry** | Points, vectors, lines, planes, spheres and circles drawn in 3D, with their relations, intersections, distances and angles worked out exactly and step by step |
| **Base-N** | Whole numbers in decimal, hexadecimal, binary and octal, in 8 to 64 bits, signed or unsigned, with bitwise logic, shifts, rotations, the bits to click and IEEE 754; any base from 2 to 36, ones' complement and sign and magnitude, Gray code, BCD and written addition with their working |
| **Logic** | Combinational logic with up to 8 inputs, typed, as a truth table, a KV map or a drawn gate circuit: canonical and minimal forms (Quine–McCluskey, Tison), NAND and NOR forms and several outputs minimised together |
| **Verify** | Check an equation or comparison, also chained (`1 < 2 \le 2`): true or false |

### ✍️ Input

- **Formula editor** (MathLive): `/` makes a fraction, `*` a `\cdot`, `^` and `_`
  super- and subscripts, `2kg` a number with a unit
- **LaTeX source** for exact input, such as `\qty{12}{cm}` or `\sqrt[3]{27}`, with a
  live preview underneath that grows with the formula
- Switch between the two at any time with <kbd>\\</kbd>; the content carries over both ways
- **Session variables**: an indexed label such as `m_1 = 2kg` defines a variable for the session
- Parser errors report the **position** in the input

### 🧮 Calculation

- **Exact numbers** with arbitrary precision (`dashu`, `astro-float`)
- **Units and dimensions** are checked and converted, including common units outside the SI
- **Maths beyond arithmetic**: equations with one unknown, systems of linear equations, derivatives, integrals
  (also improper ones), limits (also one-sided and at infinity), sums, binomials and determinants
- **Algebra**: simplifying and factoring fractions, roots, powers, logarithms and the
  trigonometric identities, with the domain conditions that go with them
- **Exact roots and π**, a setting: `\sqrt{12}` is shown as `2\sqrt{3}` and `\pi/2`
  as `\frac{\pi}{2}` instead of a decimal (off by default)

### 🔌 Electronics

A circuit calculator for DC and AC circuits: DC and AC voltage and current sources, resistors,
potentiometers, capacitors, inductors, impedances, power loads and wires, drawn on a canvas. Every
part shows its values beside it as you draw, with the unit prefix that fits (`4 mA`). A wire gets a
resistance from its material, length, cross-section and temperature, so the voltage drop on a
cable is one drawing away. Nothing is guessed: a value that cannot be found says why, and a circuit
whose source has no value is solved relative to it.

- **AC**: a part's inspector draws its Bode plot and, at one frequency, a phasor diagram
- **Targets**: ask for `U = 9 V` at a part and a value left blank elsewhere is solved for so
  that it is met
- A resistor, capacitor or inductor shows the nearest value of the E12, E24 or E96 series
- A resistor can be given by its rating plate (voltage and power) instead of its resistance
- **Frames** group parts under a name; *Picture* saves the circuit as SVG or PNG
- Circuits are saved as JSON files, shared with the Kirchhoff mode

### ✏️ Drawing circuits

Electronics, Kirchhoff and Logic share one circuit editor, with undo and redo, copy and paste,
and the arrow keys to move parts. In Electronics and Kirchhoff you can draw with a pen: resistors, sources, capacitors, coils,
grounds and wires drawn by hand are recognised and placed on the grid, and marks drawn into a part
change it (a filled resistor becomes an inductor). The pen's eraser and a scribble delete, a loop
chooses. On a touch screen one finger pans and two fingers zoom.

### 📈 Analysis

Derivatives, domain, symmetry, zeros, extrema, inflection and saddle points,
monotonicity and curvature, behaviour at the edges and poles with asymptotes and
an antiderivative, each with its working. Tabs above the results add the tangent
and normal, the area under the curve and a value table.

- **Piecewise functions** typed as cases, with continuity at the joins
- **A given domain** (`f(x) = x^2, \ x \in [-1, 2]`) adds the global extrema
- **Several functions** in one graph, with their intersections and the area between two curves
- **Function families** (`f_a(x) = x^3 - ax`): the sketch in terms of the parameter, the loci of
  the extrema and inflection points, and a slider per parameter
- **A curve through points**: a cubic spline or the interpolating polynomial, with the working
- The graph in full screen

### 📋 Working and output

- **Step detail**, a setting from *None* (only the result) through *Brief* and
  *Standard* (what you would write in your notebook) to *Detailed* and *Maximal*
  (every intermediate line and the bookkeeping)
- Cancelled factors are struck through or shown in colour, as you prefer
- Copy a result as LaTeX, or the whole calculation as an `align*` block
- A variables panel and a history panel keep track of the session

### ⚙️ Settings

Precision, step detail, how results are written (binomial direction, completing
the square, denominator form, pq or abc formula), how letters are read,
the language and the theme, in a settings window (<kbd>Ctrl</kbd>+<kbd>.</kbd>). Settings are kept in the app's config directory.

- **Themes**: Dark, Light or *Like the system*, 27 built-in themes (among them colour-blind and
  high-contrast ones), and your own as small `.toml` files
- **Quick search** (<kbd>Ctrl</kbd>+<kbd>F</kbd>) finds functions and operations by name in either
  language or by alias (`wurz`, `sqrt`), and the metric prefixes

### 📱 Android

Quantus also builds as an Android app (`npm run android:build` in `desktop/`). Below 700 px the
window switches to a phone layout, with the panels' tabs at the bottom.

### 🖩 Handheld

[`firmware/`](firmware/) is a handheld calculator built on the same engine: an ESP32-P4 with a
keypad and a screen, its own UI with matrices, statistics and distributions, and apps and games as
Lua scripts on the SD card. The UI also runs in a window on the PC (`cd firmware/sim && cargo run`).
The hardware, flashing and setup are in [`firmware/docs/`](firmware/docs/README.md).

## 🔨 Building

**You need:**

| | |
|---|---|
| 🦀 **Rust** | stable, edition 2021 |
| 🟢 **Node** | 20 or newer |
| 🐧 **Linux** | WebKitGTK 4.1 and the usual GTK development packages, see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) |
| 🪟 **Windows** | the MSVC build tools and WebView2 (built into Windows 10 and 11), same link |

```sh
cargo test --workspace   # engine tests, golden files and Tauri IPC tests (see docs/docs/contributing/testing.md)
cargo clippy --workspace --all-targets

cd desktop
npm install              # once; also copies the MathLive fonts to public/fonts
npm run dev              # Vite dev server + Tauri window with hot reload
npm run typecheck        # check the TypeScript
npm test                 # Vitest: the editors' pure modules and the ink recognition
npm run bundle           # build the AppImage and .deb (on Windows: .exe and .msi)
npm run bundle:appimage  # only the AppImage (Linux)
npm run bundle:msi       # only the .msi (Windows)
npm run android:dev      # Android app (needs the SDK and NDK, see building.md)
```

> 💡 **Tip:** `npm install` has to run in `desktop/`, not in the repository root.

Besides about 1,700 Rust tests and 370 Vitest tests, a generated set of 112,540 cases
in `test/` checks the engine broadly; [`docs/docs/contributing/testing.md`](docs/docs/contributing/testing.md) explains both.

<details>
<summary><b>📦 Packaging</b></summary>

<br>

`npm run bundle` runs `tauri build` and puts the AppImage and the `.deb` in
`target/release/bundle/`. The AppImage (~100 MB) ships WebKitGTK; the `.deb`
(~6 MB) depends on the system's WebKitGTK. The desktop entry comes from
`desktop/src-tauri/packaging/quantus.desktop`, and the icons are generated from
`desktop/build/icon.svg` with `npx tauri icon`.

```sh
cd desktop && npm run bundle
../target/release/bundle/appimage/Quantus_0.3.0_amd64.AppImage
```

On Windows the same command builds an NSIS installer (`bundle/nsis/*.exe`) and an
`.msi` (`bundle/msi/`). If WebView2 is missing, the installer downloads it.

You don't need a Windows machine for this: the *Release build* workflow
(`.github/workflows/release.yml`, the packages in `packages.yml`) runs the desktop
tests and builds the AppImage on Linux and the `.msi` on Windows, for every release
or by hand from the Actions tab. The packages are attached to the run as the `quantus-linux` and
`quantus-windows` artifacts; for a release they also go into a draft GitHub release
(see [RELEASING.md](RELEASING.md)).

</details>

<details>
<summary><b>🧱 How the code is laid out</b></summary>

<br>

| Path | What it does |
|---|---|
| `crates/quantus-core/src/num.rs`, `quantity.rs` | Numbers and `PhysicalQuantity` |
| `crates/quantus-core/src/units/` | Unit table, dimensions, conversion, naming |
| `crates/quantus-core/src/latex/` | Lexer, parser, AST, serializer |
| `crates/quantus-core/src/eval/` | AST evaluation, substitution, steps |
| `crates/quantus-core/src/algebra/` | Simplifying, factoring and solving with working |
| `crates/quantus-core/src/analysis/` | The analysis mode: curve sketch, graph, tangent, area, table |
| `crates/quantus-core/src/electro/` | The electronics mode: materials, wires, circuit solver |
| `crates/quantus-core/src/kirchhoff/` | The Kirchhoff mode: drawing graph, branches, junction and loop rules |
| `crates/quantus-core/src/geometry/` | The Geometry mode: vectors, lines, planes, spheres and circles, their relations, and the shared 3D view |
| `crates/quantus-core/src/basen/`, `basen.rs`, `ieee754.rs` | The Base-N mode and its course tasks |
| `crates/quantus-core/src/logic/` | The Logic mode: expressions, truth tables, minimisation, KV maps, gate circuits, checks |
| `crates/quantus-core/src/stochastics/`, `matrix.rs` | Statistics, distributions and matrices (the handheld's modes) |
| `crates/quantus-core/src/settings.rs` | User settings and modes |
| `crates/quantus-core/src/session.rs`, `api.rs` | Session variables and the app's JSON types |
| `crates/quantus-core/tests/` | Golden tests, carried over from the Kotlin tests |
| `crates/quantus-texts/`, `locales/` | Every text, one JSON file per language, checked at compile time |
| `crates/quantus-themes/`, `themes/` | The built-in themes and the theme file format |
| `crates/quantus-search/` | The quick search's matching, shared by the desktop and the handheld |
| `desktop/src-tauri/` | Tauri shell: commands, menu, single instance, bundling |
| `desktop/src/` | React renderer: formula editor, LaTeX source, steps, panels |
| `desktop/src/schematic/`, `circuit/`, `logic/` | The one circuit editor, and the parts of the electronics and logic modes |
| `desktop/src/ink/`, `capture/` | Pen ink recognition, and the app that records handwriting to tune it |
| `firmware/` | The handheld: its UI, the PC simulator, the ESP32 firmwares |

Numbers, units and LaTeX I/O depend on each other in one direction only. The
Tauri commands know nothing but `api` and `SessionStore`.

</details>

## 📚 Documentation

The documentation is at **[quantus.tobifrosch.dev/docs](https://quantus.tobifrosch.dev/docs/)**,
built from [`docs/`](docs/) (run it locally with `cd docs && npm install && npm start`):

| | |
|---|---|
| 🚀 [Getting started](docs/docs/getting-started/) | Install, your first calculation, the concepts behind modes and variables |
| 🧮 [Using Quantus](docs/docs/basics/) | Entering formulas, working and output, variables and history, calculus |
| 🧭 [Modes](docs/docs/guides/) | A section per mode: Physics, Algebra, Imaginary, Analysis, Linear systems, Electronics, AC circuits, Kirchhoff, Geometry, Base-N, Logic, Verify |
| 📖 [Reference](docs/docs/reference/) | Syntax, units and constants, settings, keyboard shortcuts, known limits, FAQ |
| 🛠️ [Contributing](docs/docs/contributing/) | Architecture, building, the engine API, testing, translations |

Not on the site:

| | |
|---|---|
| 🗺️ [`plans/plans.md`](plans/plans.md) | Open work and plans |
| 📐 [`design/`](design/) | The specifications: the original one (German), the analysis and electronics modes, the step detail levels |
| 🎨 [`docs/static/mockups/quantus-ui-v2.html`](docs/static/mockups/quantus-ui-v2.html) | The UI mockup the desktop styles are based on |

**Languages.** Code, comments and documentation are in English; the specification in `design/`
is in German. The interface is available in English (the default) and German, see
[Translations](docs/docs/contributing/translations.md).

## 📜 License

Quantus is released under the [MIT license](LICENSE). The licenses of the libraries it is built
on are collected in [`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md), which ships with the app.

<div align="center">

---

<sub>Made with 🧮 for people who like to see the working.</sub>

</div>
