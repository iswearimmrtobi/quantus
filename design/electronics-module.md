# Quantus – Electronics Mode (Specification)

A fourth mode for Quantus ("Elektronik" in the UI): a graphical circuit calculator for passive linear circuits (no diodes): resistor networks, voltage drop, cable calculations, and AC circuits with capacitors, inductors and impedances (§6.6) and their frequency response (§6.7).

Target example: *100 m copper cable with 2.0 mm² and a 10 Ω load resistor – what is the voltage drop across the cable (material x)?*

---

## 1. Core Principles

1. **Nothing is guessed.** If an input is missing, the result is `Unknown(reason)`, e.g. "supply voltage missing". There are no silent defaults (exception: temperature, see 4.3).
2. **Wires are ideal (R = 0) by default.** As soon as material, length and cross-section are given, the wire resistance is applied automatically. There is no switch and no mode (not to be confused with the application mode of section 3).
3. **The return conductor emerges from the topology.** If the current path is source → wire → load → wire → source, there are two wires in the network. There is no "outbound and return" flag.
4. **L and C are 0 by default** (wire inductance and capacitance). They only take effect once specified, and only at a frequency above 0 Hz (§6.6).
5. **Units and exactness** go through the existing `PhysicalQuantity` / `Value` types of `quantus-core`. The linear solver is exact (rational arithmetic); decimals only appear at the output boundary, like everywhere else in Quantus.

---

## 2. Decisions

| Topic | Decision |
|---|---|
| Missing inputs | `Unknown(reason)` |
| Wire | R = 0 until material, length and cross-section are complete |
| L and C | 0 by default |
| Temperature | Optional; 20 °C if not given (with a note on the result) |
| Scope | DC, and AC by superposition: each frequency is solved on its own with the other sources switched off, and the results are added (§6.6) |
| Components | Resistor, wire, voltage source, current source, potentiometer, constant-power load; capacitor, inductor, impedance, AC voltage source, AC current source |
| Application mode | New `Mode::Electronics` in `Settings`, switched in the top bar next to Algebra / Physik / Imaginär |
| Input | Graphical schematic editor, hand-written SVG in React (no new frontend dependency) |
| Display | All values live on elements and nodes, `Unknown` greyed out |
| Reverse solving | One unknown, e.g. "max. 3 % drop" yields the required cross-section |
| Linear solver | Exact: Gaussian elimination on `Value` (no `nalgebra`, no floats) |
| Power load | Iterative (Newton-Raphson) in high-precision decimals |
| Code location | Module `quantus_core::electro` in the existing crate (no new crate) |
| Integration | Tauri commands calling `quantus_core`, circuit sent as JSON; no server |
| Units | Existing `PhysicalQuantity` / `Unit` (Ω, V, A, W, S, K and °C already exist) |
| Several unknowns | A result is `Known` only if it is exactly unchanged when each unknown is varied; otherwise `Unknown("hängt von R1, R2 ab")`. No partial or symbolic relations |
| Saving circuits | v1 has load and save of a circuit as a JSON file; no autosave |

---

## 3. Architecture

- **`quantus_core::electro`**, a module of the existing `quantus-core` crate. It is UI-independent, keeps no thread-local state, and depends only on the existing `num`, `quantity` and `units` modules. No new crate and no new Rust dependency.
- **Application mode:** `Mode::Electronics` is added to the `Mode` enum in `settings.rs` (serialised as `"electronics"`) and to the `Mode` type in `desktop/src/api.ts`. In the parser it behaves like `Physics` (units and constants known, `i` a variable), see `Settings::parse_options`. In the UI, selecting it replaces the calculator and history view by the schematic editor; the other modes are unchanged.
- **Interface to the frontend:** JSON in (circuit), JSON out (results per element/node ID), as serde structs in the style of `api.rs` (camelCase, absent values as `null`). `api.rs` gets a `solve_circuit` function that takes a `CircuitRequest` and returns a `CircuitResponse`.
- **Tauri command:** `solve_circuit` in `desktop/src-tauri/src/commands.rs` wraps `api::solve_circuit`. The circuit is recalculated on every change in the editor. The solver is stateless and does not touch the session store, so the command needs no lock; the precision setting is read from the store like in `evaluate`.
- The solver ignores editor data (positions); this is only passed through or kept by the frontend.
- Because the engine runs natively inside Tauri, a WASM build is not needed. If recalculation while dragging feels laggy, the command can be debounced in the frontend.

---

## 4. Data Model

### 4.1 Circuit

- `Circuit { nodes, elements }`, node 0 = ground/reference potential.
- All elements and nodes have stable IDs (to map results back to the editor).
- Editor metadata (x, y, rotation) lives on the element but is irrelevant to the solver.

### 4.2 Elements

| Element | Parameters | Note |
|---|---|---|
| `Resistor` | R | Missing value → `Unknown` |
| `Wire` | material, length, area, temp, r_override, l_per_m, c_per_m | see 4.3 |
| `VoltageSource` | U, optional internal resistance, optional `Ac { frequency, phase }` | DC without `ac` |
| `CurrentSource` | I, optional internal conductance, optional `Ac { frequency, phase }` | DC without `ac` |
| `Potentiometer` | R_total, wiper position (0..1) | modelled as two partial resistors |
| `PowerLoad` | P | nonlinear, see 6.2; refused next to an AC source |
| `Capacitor` | C | open at 0 Hz, admittance iωC above |
| `Inductor` | L | short at 0 Hz, admittance 1/(iωL) above |
| `Impedance` | Z, complex (`3+4j`, `5\angle 30°`); Re Z ≥ 0 | Re Z at 0 Hz |

The AC sources are their own parts in the editor (`acVoltageSource`, `acCurrentSource`); in the
engine they are the DC sources with `ac` set. U and I are RMS values; the phase is 0° when absent,
and a plain number is in degrees. The sign convention is the same for every part: the voltage is
φ(a) − φ(b), the current flows from a to b.

The Kirchhoff mode stays resistive: it refuses AC sources, capacitors, inductors and impedances
with a message.

### 4.3 Wire

```rust
struct Wire {
    material:   Option<Material>,
    length:     Option<PhysicalQuantity>,   // dimension [L]
    area:       Option<PhysicalQuantity>,   // dimension [L]²
    temp:       Option<PhysicalQuantity>,   // °C or K; if absent: 20 °C
    r_override: Option<PhysicalQuantity>,   // Ω, e.g. from a datasheet
    l_per_m:    Option<PhysicalQuantity>,   // H/m, default 0
    c_per_m:    Option<PhysicalQuantity>,   // F/m, default 0
}
```

There are no dedicated `Length`, `Area` or `Resistance` types: every parameter is a `PhysicalQuantity`, and the dimension is checked on input (a length given in `V` is an error with the usual unit message). Units are converted through the existing unit system, so `2mm^2`, `2\,\mathrm{mm}^2` and `0{,}000002m^2` are the same cross-section.

Rules for the resistance:

- `r_override` set → this value applies.
- Material, length and cross-section complete → `R = ρ · (1 + α · (T − 20 °C)) · L / A`. Without `temp`, T = 20 °C and the result carries the note "at 20 °C". Only the temperature *difference* enters the formula, so `temp` in °C or K is converted to a difference to 20 °C before use (the unit system treats °C as an affine unit).
- Otherwise → R = 0. With partial input (e.g. length without material) a note is attached to the result ("wire W1 idealised: material missing"), so it is clear why the drop is 0.

```rust
fn resistance(&self) -> Result<(PhysicalQuantity, Vec<Warning>)>
```

`Result` is the crate's `quantus_core::Result` (a unit mismatch is a `QuantusError`).

L' and C' depend on geometry (spacing between outbound and return conductor), not on material, so they are never derived, only taken over if specified.

---

## 5. Material Database

Static table in Rust (a `const` array in `electro/materials.rs`, in the style of the unit registry), with resistivity ρ at 20 °C and temperature coefficient α. Both are stored as exact rationals (e.g. copper ρ = 172/10000 Ω·mm²/m), so they carry no rounding error into the exact solver.

Copper, aluminium, silver, gold, iron, constantan, brass, etc.

Reference for checking: copper ρ ≈ 0.0172 Ω·mm²/m.

---

## 6. Solver

All arithmetic uses `Value`, so the linear parts are exact. Results are formatted by the existing output pipeline (decimal at the user's precision; `exactRoots` and exact π apply as in the calculator).

### 6.1 Linear DC Solver (MNA)

- Modified Nodal Analysis: `A · x = z`, where x = node voltages plus currents through voltage sources. Solved by Gaussian elimination with pivoting on `Value` (`Value::add/mul/div` are exact; zero is detected exactly, so singular matrices are recognised without a tolerance).
- One stamp function per element (R, V, I).
- **Ideal wire (R = 0):** stamped as a 0 V source (equation `V_a − V_b = 0`, current as an extra variable). The current through the wire comes out directly.
- Results: node voltages, branch currents, power dissipation and voltage drop per element.
- Error cases with clear messages (as `QuantusError`, never NaN): floating nodes, short circuit (e.g. an ideal loop or an ideal wire in parallel with a voltage source), singular matrix.
- AC uses the same MNA with complex admittances, see §6.5 and §6.6.

### 6.2 Power Load (nonlinear)

- Newton-Raphson wrapped around the linear solver. In each iteration the load is linearised at the current operating point (equivalent conductance plus equivalent current) and one MNA solve is performed.
- The iteration runs on `Decimal` values at working precision (a few digits above the requested precision), because the iterates are generally irrational. The converged result is turned back into a `Value` at the boundary.
- Error cases: "no solution" (the load demands more than the network can deliver, voltage collapses) and "did not converge". Both with their own message.

### 6.3 Unknown Logic

- Every parameter is `Option<PhysicalQuantity>`, every result is `Known(q)` or `Unknown(reason)`.
- Pragmatic dependency check: the network is solved twice with different (exact rational) test values for the unknown parameter. If a quantity is exactly equal in both runs, it does not depend on it and is `Known`. Exact arithmetic means no tolerance is involved.
- **Exploiting linearity (purely linear networks only):** if the source is unknown, the solver internally uses 1 V and outputs ratios (e.g. relative voltage drop 14.7 % in the example). Absolute values stay `Unknown`. If any other quantity is specified (e.g. "10 A through the load"), it scales the whole network and all values become absolutely computable.
- **With a power load** the network no longer scales proportionally. In that case absolute values are `Unknown` and the scaling trick does not apply.

### 6.4 Reverse Solving

- Exactly one unknown plus one target value, e.g. "voltage drop ≤ 3 %" → required cross-section or maximum length.
- Implemented via bisection or secant method over the forward solver, on `Decimal` values. Robust, no special-case logic.
- Error cases: target not reachable, more than one unknown.
- **AC.** The unknown may also be a capacitance, an inductance or the frequency of an AC source. In a circuit with a frequency above 0 Hz a voltage or current target is met by its magnitude (RMS), a real one too, since its sign is only a phase; with several harmonics by the total √Σ|X_k|². A relative drop adds the phasors of its parts first and divides by |U| of the source (√Σ|ΣU_k|² over several harmonics). A missing frequency of another AC source counts as a second unknown.

### 6.5 Complex MNA (AC, spike result)

Measured in December 2026 (`plans/ac-circuits.md` A1) with a hand-built MNA at ω = 2π·50 = `100·Pi`, a
230 V source, release build. Cases: RC low-pass at its corner (π cancels in iωC) and with 10 µF, series
RLC (10 Ω, 100 mH, 100 µF) and at resonance, and RC ladders of 4 and 9 sections (5 and 10 nodes).

| Variant | 3 nodes | 5 nodes | 10 nodes | Size of a result |
|---|---|---|---|---|
| Exact (`Value` with `I` and `Pi`) | 120–156 ms | > 3 min (aborted) | – | 4–17 kB as `Debug` at 3 nodes |
| Inputs rounded to 58 digits, exact elimination | 0.4 ms | 5.6 ms | 54 ms | rationals of about 2000 digits |
| Inputs and every elimination step rounded to 58 digits | 1.3 ms | 2.8 ms | 11 ms | about 120 digits |

- **Exact does not work.** The simplifier does not cancel π across `Pi · (k·Pi)⁻¹`, so expressions
  grow with every elimination step. Values that are 0 or real in theory are not exactly so: at series
  resonance U − U_R is ≈ 10⁻⁵⁵ instead of 0, and the source node carries an imaginary residue. `is_zero`
  could therefore pick a zero pivot, and `==` cannot compare two runs. The decimals are right.
- **Rounded works.** At ω > 0 every admittance and source phasor is rounded to `precision + 8` digits
  (real and imaginary part each), and so is every entry after each row operation. Pivoting is partial,
  by |Re| + |Im| of the rational parts. Results are "converged", not exact, like those of a power
  load (§6.2), and the unknown logic compares them with the tolerance. DC (ω = 0) stays exact.
- **The helpers** on `a + b·i` with rational parts are exact: `real_part`, `imaginary_part` and
  `conjugate` give rationals, `argument` of 115 − 115i is exactly −π/4. `modulus` stays a
  `Pow(…, 1/2)` and is not normalised, so moduli are not compared with `==`. `is_negative` refuses a
  complex value (`NotReal`), and `argument(0)` is an error, so a zero phasor has no phase.

### 6.6 AC by superposition

- **Harmonics.** The engine collects the distinct frequencies of all sources, a DC source counting
  as 0 Hz, and solves once per frequency. In each solve the sources of the other frequencies are
  switched off: a voltage source becomes its internal resistance (a short without one), a current
  source its internal conductance (open without one).
- **Admittances** at ω = 2πf: R → 1/R, C → iωC, L → 1/(iωL), Z → 1/Z. At 0 Hz a capacitor is open,
  an inductor is a short and an impedance is Re Z, and the exact DC solver of §6.1 runs. Above 0 Hz
  the rounded complex solve of §6.5 runs.
- **Source phasors** are U·(cos φ + i·sin φ).
- **Wire π-model.** A wire with L′ or C′ (per metre, times its length) becomes R and L = L′·length
  in series, through an internal node the response leaves out, and C/2 from each end to ground
  (C = C′·length). C′ is therefore taken against ground, with a note. At 0 Hz only R remains.
- **Power per harmonic.** S = U·I\*; P = Re S, Q = Im S, and the apparent power is |U|·|I|.
- **One harmonic.** The results are its phasors: magnitude and phase.
- **Several harmonics.** U = √Σ|U_k|² and I = √Σ|I_k|² (RMS, no phase), P = ΣP_k, Q = ΣQ_k and
  S = U·I. Each harmonic is also reported on its own.
- **Impedance.** For a passive part in a circuit of one harmonic, U/I as a complex value.
- **Refusals.** A power load next to a source above 0 Hz is an error, because superposition needs a
  linear network. An AC source without a frequency leaves every result `Unknown`, naming the source.
- **A pure DC circuit** gives exactly the response it gave before AC existed.

### 6.7 Frequency response

The transfer function H(f) = output / input of one AC source over a range of frequencies, for the Bode plot (`electro/sweep.rs`, `plans/ac-circuits.md` stage B).

- **Float MNA.** The curve is computed in `f64`: the stamps of §6.1 are written once (`Model::assemble`) for `Value` and for a small complex type `C64`, and the system is solved by Gaussian elimination with partial pivoting by magnitude (`electro/float.rs`). `Value` converts to `f64` through 17 decimal digits. A singular matrix gives `None`.
- **Input and output.** The input source drives alone at 1 ∠ 0°; every other source is switched off as in §6.6, so the values, phases and frequencies of the sources are not needed. Every other parameter is: a missing one is an error naming the elements. The output is a node voltage, or the voltage or current of an element, so H is in V/V or A/V.
- **Grid.** `per_decade` points per decade (1 to 200) on a logarithmic grid from `from` to `to` (0 < from < to). Each point gives |H| in dB (20·log10, |H| = 0 is −400 dB) and the phase in degrees, unwrapped so it has no jumps of 360°. A singular point is retried at f·(1 + 10⁻⁹), then fails with the diagnosis of §6.1.
- **Resonances.** A local maximum of |H| inside the range, refined by golden-section search on the float solve (f_0 to about 10⁻⁸ relative for a flat peak), or the phase crossing 0° between two cutoffs.
- **Cutoffs.** Where |H| crosses max|H| − 10·log10 2 dB, the maximum taken over the range, so a low-pass needs a range starting well below its corner. Bracketed on the grid (with the refined resonances added to it) and refined by bisection to 10⁻⁹ relative.
- **Q and B.** For exactly one resonance with a cutoff on each side: B = f_hi − f_lo and Q = f_0/B.
- **Exact marks.** Every mark is solved again with the solver of §6.6 at its frequency, so its |H| and φ have the calculator's precision; the curve itself is only drawn.
- **Refusals.** A power load (not linear), an input that is not an AC source, a measure that is not a voltage or current.

**Phasor diagram.** Needs no engine work: it draws the `value` and `phaseValue` of the response (§7) of a circuit with one harmonic.

**Standard values** (`electro/eseries.rs`). The E12, E24 and E96 tables as exact integers. The nearest standard value of a given R, C or L is found across decades by ratio: between neighbours a and b the boundary is √(a·b), a value on it goes up. The deviation is standard / value − 1. Computed values get none.

---

## 7. Interface (JSON)

Same conventions as `api.rs`: camelCase field names, absent values as `null`, errors as `ApiError { error, position }`.

- **Input (`CircuitRequest`):** list of nodes and elements with IDs, parameters and connections; optionally a reverse-solve request (unknown, target quantity, target value). Parameters are given as the text the user typed (value plus unit, e.g. `"2mm^2"`) and parsed by the existing quantity parser, so the editor accepts exactly what the calculator accepts. `precision` is optional, as in `CalculationRequest`.
- **Output (`CircuitResponse`):** per element and node ID the computed values as `Known` or `Unknown(reason)`. A known value carries what a calculation response carries (`result` as LaTeX, plain `value`, `unit`). Plus notes (warnings) and errors.
- **AC fields.** An element may carry `c`, `l` and `z` (capacitor, inductor, impedance), `f` and `phase` (AC sources), and a wire `lPerM` and `cPerM`. A known value of an AC circuit carries `phase` (LaTeX, in degrees) and `phaseValue` (degrees, unformatted) when it is a phasor. An element result adds `reactive` (var), `apparent` (VA), `impedance` and, with several frequencies, `harmonics` (`frequency`, `voltage`, `current`, `power`, `reactive` per frequency); a node result adds `harmonics` (`frequency`, `voltage`), and the response `frequencies`. All of them are left out of a DC response.
- **Standard values.** A given resistance, capacitance or inductance carries `standard: { e12, e24, e96 }`, each `{ value, deviation }` (deviation in %).
- **Frequency response.** `sweep_circuit` takes `SweepRequest { circuit, input, output, from, to, perDecade }`, the range as text (`10Hz`, `1MHz`), and returns `SweepResponse { frequency, magnitude, phase, marks, quality, bandwidth }`: the curve as plain numbers (Hz, dB, degrees) and the marks (`cutoff` or `resonance`, with `frequency`, `magnitude` and `phase`) as known values.
- The frontend maps results to the corresponding element via its ID. The TypeScript types go to `desktop/src/api.ts`, next to `Calculation`.

---

## 8. Frontend (Tauri/React)

- Schematic editor as a hand-written SVG component under `desktop/src/components/` (no new dependency, in line with the small dependency list); the circuit is built purely by drag and drop:
  - Components are dragged from a palette onto the canvas, moved by dragging, rotated and deleted from the keyboard or a context menu.
  - Cables are drawn by dragging from a component's terminal to another terminal (or to an existing cable, which creates a junction node). A drawn cable is a `Wire` element, straight or with corners (`bends`); dragging its ends reconnects it, and its ends follow the terminals they sit on when a component moves.
  - Terminals snap to each other, so connections are made by dropping onto a terminal, never by typing node numbers. Nodes and their IDs are created by the editor.
  - Selecting an element opens its parameters for entry. The existing `MathField`/`LatexInput` can be reused for value entry.
- The mode switch in the top bar gets a fourth entry "Elektronik". The UI language is English by default or German (the `language` setting); labels come from `desktop/src/i18n/`, notes and error texts from the backend in the chosen language.
- **Live display:** every element and node immediately shows its computed values (rendered with `Katex`), `Unknown` is greyed out, notes (e.g. "idealised") are visible.
- Recalculation on every change via the `solve_circuit` Tauri command.
- **Load / save:** two buttons ("Laden", "Speichern") read and write the circuit as a `.json` file. The path comes from the native file dialog of `tauri-plugin-dialog` (the only new plugin; added in `Cargo.toml`, `main.rs`, `package.json` as `@tauri-apps/plugin-dialog`, and `dialog:allow-open` / `dialog:allow-save` in `capabilities/default.json`, like the clipboard plugin). The file itself is read and written by two Tauri commands (`load_circuit`, `save_circuit`) with `std::fs`, as `commands.rs` already does for `settings.json`, so `tauri-plugin-fs` and its path scopes are not needed. The file holds the circuit as the editor keeps it: nodes, elements with their parameter texts, and the editor metadata (x, y, rotation), in the same structure as the `CircuitRequest`, plus a `version` field for later format changes. Loading validates the file and reports a broken one as an error instead of replacing the circuit. There is no autosave; the circuit is lost when the app closes unless it was saved.
- **German texts** (labels, `Unknown` reasons, notes, errors):
  - Missing input: "Unbekannt: Versorgungsspannung fehlt"
  - Depends on an unknown: "Unbekannt: hängt von R1 ab"
  - Idealised wire: "Leitung W1 idealisiert: Material fehlt"
  - Default temperature: "bei 20 °C"
  - Ratio without a source: "relativ, 14,7 % (Spannung unbekannt)"
  - Solver errors: "Kurzschluss", "Knoten nicht verbunden", "keine Lösung: Last zu groß", "nicht konvergiert"

---

## 9. Tests

In the style of the existing test suites (unit tests in the module, integration tests and JSON golden files under `crates/quantus-core/tests/`):

- Analytical references: voltage divider, balanced Wheatstone bridge, series and parallel networks, copper cable by hand calculation. Because the solver is exact, these compare exactly (as rationals), not within a tolerance.
- Property tests: Kirchhoff (sum of currents at each node = 0), power balance (generated = consumed power). Both hold exactly.
- Unknown logic: partial inputs, missing source, ratio output, scaling via a specified quantity.
- Power load: convergence, "no solution" case, comparison with hand calculation (to the requested precision).
- Reverse solving: sanity check by feeding the result back through the forward solver.
- Golden file `electro.json` for the `CircuitRequest` → `CircuitResponse` JSON shape, plus a command test in `desktop/src-tauri/src/tests.rs`.

### Reference Example

Copper, 2 × 100 m (out and back), 2.0 mm², 10 Ω load, 230 V:

- R_wire = 0.0172 · 200 / 2 ≈ **1.72 Ω**
- I = 230 / 11.72 ≈ **19.6 A**
- Voltage drop across the wire ≈ **33.75 V** (≈ 14.7 %)

Without a supply voltage: the relative drop of 14.7 % is known, absolute values are `Unknown`.

---

## 10. Implementation Order

Each step is one commit on `master`, built and tested before the next.

1. Material table, `Wire` and integration with `PhysicalQuantity` (the example works without a solver).
2. Linear exact MNA with `Known/Unknown` logic and tests.
3. Power load (Newton) and reverse solving.
4. `Mode::Electronics`, JSON interface (`api.rs`) and Tauri command.
5. Schematic editor (React/SVG) with live display, then load and save as JSON.
6. AC (done, `plans/ac-circuits.md` stage A): complex admittances, capacitor, inductor and impedance, AC sources solved by superposition, the π-model of the wire with `R + jωL` in series and C/2 at both ends in shunt, output as magnitude and phase.
7. Frequency response (done, `plans/ac-circuits.md` stage B): the float MNA and the sweep with its marks (§6.7), the Bode plot and the phasor diagram, AC reverse solving with C, L and f (§6.4), and the standard values of the E series.

---

## 11. Open Points

None at the moment.
