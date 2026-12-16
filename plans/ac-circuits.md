# AC circuits

Electronics mode solves only DC circuits today (`crates/quantus-core/src/electro/solve.rs`:
exact MNA on `Value`). This plan adds AC in three stages; each is usable on its own:

| Stage | What | Arithmetic |
|---|---|---|
| A | Phasor analysis: C, L, Z, AC sources, the wire π-model | exact (`Value` with `I` and `Pi`) |
| B | Frequency response: Bode plot and its marks, phasor diagram, AC reverse solving, E series | f64 for the curves, exact solves for the marks |
| C | Transient: u(t) and i(t) after switching | f64 |

The spec (`design/electronics-module.md` §10 step 6) planned stage A. B and C cover idea 24 in
`feature-ideas.md`. Every numbered step below is one commit on `dev`. Tick its box when it lands.

## Decisions

- **Frequency per source.** A source without one is DC. The engine solves once per distinct
  frequency (a *harmonic*), with every other source switched off, and adds the results
  (superposition). A DC bias plus an AC signal works.
- **AC sources are their own parts** in the palette (`acVoltageSource`, `acCurrentSource`,
  with a sine symbol). In the engine they are the existing sources with an `Ac { frequency, phase }`.
- **RMS throughout.** Amplitudes are RMS values. Results are shown as RMS magnitude ∠ phase in
  degrees. Peak values appear only in stage C's time plots (û = √2·U).
- **Phase.** Every AC source has a phase, 0° by default; a plain number is in degrees.
- **Power per harmonic.** S = U·I\*, so P = Re S and Q = Im S.
- **Totals over several harmonics.**
  - U = √Σ|U_k|² and I = √Σ|I_k|²
  - P = ΣP_k and Q = ΣQ_k
  - S = U·I
- **One harmonic.** The results keep their phase.
- **A pure DC circuit** gives exactly the response it gives today. The current golden cases guard
  that.
- **ID prefixes.**
  - New parts: capacitor `C`, inductor `L`, impedance `Z`; AC sources use `V`/`I` like DC ones.
  - New power loads move from `L` to `PL`. Old files keep their IDs.
- **A PowerLoad next to an AC source** is an error, because superposition needs a linear
  network.
- **Kirchhoff mode** stays resistive. Its palette has no new parts, and its engine refuses AC
  sources, C, L and Z with a message.
- **The circuit file** keeps version 1. The new kinds are only added to the shell's list of known
  kinds; an older build refuses them as an unknown kind.
- **The handheld** has no circuit editor and is not affected.

---

## Stage A: phasor analysis

### A1 Spike: exact complex MNA
- [x] In a scratch test in `solve.rs`, build the MNA matrix by hand:
  - an RC low-pass with ω = 2π·50 exact: `Value::Pi.mul(&Value::int(100))`
  - a series RLC
  - a 4-section RC ladder
- [x] Solve with `linear::solve_square` (`linear.rs:273`). Record for each case:
  - whether `is_zero` finds the right pivots
  - the size of the results (`format!("{:?}")` length)
  - the time per solve in a release build. Target: under 20 ms for 10 nodes.
- [x] Check `real_part()`, `imaginary_part()`, `conjugate()`, `modulus()`, `argument()` and
  `is_negative()` on the results. Everything A3 and A5 relies on must give an exact answer.
- [x] If exact is too slow or too large: plan A3 so that `run_linear` rounds every phasor entry
  to working precision before solving, as the Newton loop does
  (`Value::from_decimal(v.decimal(precision + 8))`, for the real and the imaginary part). Results
  are then "converged", not exact, and `same` in `solve_at` uses the tolerance, as for a power load.
- [x] Write the result into `design/electronics-module.md` §6 ("Complex MNA"). Delete the scratch
  test. Commit: the spec note only.

### A2 Model: new kinds and source fields (`electro/circuit.rs`)
- [x] Add `pub struct Ac { pub frequency: Option<PhysicalQuantity>, pub phase: Option<PhysicalQuantity> }`.
- [x] `VoltageSource` and `CurrentSource` gain `ac: Option<Ac>` (`None` = DC). Fill `ac: None` at
  every construction: `interface.rs`, `reverse.rs`, the tests in `solve.rs`, and `kirchhoff/`.
- [x] Add `ElementKind::Capacitor { c }`, `Inductor { l }` and `Impedance { z }`, each an
  `Option<PhysicalQuantity>`. Document the sign convention (a → b) as for the others.
- [x] Make every exhaustive `match` on `ElementKind` compile:
  - `solve.rs`: `Model::new`, `Model::lower`
  - `interface.rs`: `resistance_of`
  - `reverse.rs`
  - `kirchhoff/interface.rs`: the new kinds and an `ac` source return a new error,
    `core.kirchhoff.interface.no_ac_parts`, in every file of `locales/`.
- [x] Temporarily, `Model::new` refuses the new kinds and `ac: Some` with
  `core.electro.solve.ac_not_yet`; A3 removes the refusal.
- [x] Check: `cargo test -p quantus-core --test electro`, `cargo test -p quantus-core kirchhoff`,
  `cargo test -p quantus-texts`.

### A3 Solver: admittance branches at a frequency (`electro/solve.rs`)
- [x] `BranchKind` gains:
  - `Capacitor(Value)`: C in F
  - `Inductor(Value)`: L in H
  - `Impedance(Value)`: Z in Ω, may be complex
  - `VoltageSource { u, r }` and `CurrentSource { i, g }`: `u` and `i` become phasors (`Value`,
    possibly complex). The type is unchanged.
- [x] `Model::new`:
  - `Capacitor`: `nonnegative(c, F)` in slot `which: 0`.
  - `Inductor`: `nonnegative(l, H)` in slot `which: 0`.
  - `Impedance`: converted to Ω. The check that Re z ≥ 0 uses `real_part()`, with the new error
    `core.electro.solve.impedance_negative_real`.
  - A source with `ac`: its frequency is converted to Hz, must be ≥ 0, and is kept in a new
    `Model.frequency: Vec<Option<Value>>`. Its phase is converted to rad (a plain number counts as
    degrees; that is done in A6), 0 if absent, and kept in `Model.phase: Vec<Value>`.
  - A missing frequency is **not** a slot. It is held in `Model.missing_frequency: Vec<usize>`.
- [x] `Model::frequencies()`: the distinct exact frequencies of all sources, DC (0) first, then
  ascending. A DC source counts as 0, and an AC source at `0 Hz` joins it.
- [x] `Model::lower(values, loads, active: f)`:
  - Lowers only the sources of frequency `f`. A source of another frequency is switched off: a
    V source becomes a `Resistor(r)`, or a `Short` if r = 0; an I source becomes a
    `Resistor(1/g)`, or nothing if g = 0.
  - At ω = 0 a C becomes nothing (open), an L becomes `Short`, and Z becomes
    `Resistor(Re z)`, or `Short` if Re z = 0.
  - At ω > 0: C gives `Capacitor(c)`, L gives `Inductor(l)`, Z gives `Impedance(z)` (with
    `Short` for z = 0).
  - An AC source's phasor is `U·(cos φ + i·sin φ)` (`Value::apply(MathFunction::Cos)`/`Sin`).
- [x] `run_linear(values, loads, f)`:
  - ω = 2π·f.
  - `stamp_conductance` becomes `stamp_admittance(y)`. The admittance of each branch is:
    - `Resistor(r)`: 1/r
    - `Capacitor(c)`: i·ω·c
    - `Inductor(l)`: 1/(i·ω·l)
    - `Impedance(z)`: 1/z
  - The current through a branch is `y·v`.
  - **Rounded solve at ω > 0** (A1: exact complex MNA is far too slow, see the spec §6.5). Every
    admittance and source phasor is rounded to `precision + 8` digits, the real and the imaginary
    part each (`Value::from_decimal(v.decimal(precision + 8))`), and the system goes to a new
    `linear::solve_square_rounded(matrix, size, digits)`: Gauss-Jordan with partial pivoting by
    |Re| + |Im| (rationals, no square root) that rounds every entry the same way after each row
    operation. A pivot whose |Re| + |Im| is below 10^−(precision + 4) of the largest entry in
    its column counts as zero, so a singular matrix (an LC loop at resonance across a source) is
    still found and goes to `diagnose`. Tests in `linear.rs`: a 2×2 complex system, a singular one.
  - At ω = 0 the exact `solve_square` runs as today.
- [x] The power per element becomes complex: `v.mul(&i.conjugate())`. At DC this equals `v·i`,
  so DC results do not change.
- [x] `Run` becomes `Run { harmonics: Vec<Harmonic> }` with
  `Harmonic { frequency, nodes, elements: Vec<[U, I, S]> }`. `flat()` chains every harmonic, so
  the unknowns logic in `solve_at` compares all of them without other changes.
- [x] `Model::run(values, precision)`:
  - Runs `run_linear` once for each frequency in `frequencies()`.
  - A PowerLoad together with any frequency > 0 is the error `core.electro.solve.load_with_ac`.
  - With DC only, the Newton loop runs as today, on the DC harmonic.
- [x] `diagnose`: C at DC is open, so a node behind it can float. The existing message names
  that node. Also report a floating node at ω > 0 (a node reached only through C/L/Z counts as
  reached, since they are branches).
- [x] Results:
  - `ElementResult` gains `reactive: Output`, `apparent: Output`, `harmonics: Vec<HarmonicResult>`,
    where `HarmonicResult { frequency: PhysicalQuantity, voltage, current, power, reactive: Output }`.
  - `NodeResult` gains `harmonics: Vec<(PhysicalQuantity, Output)>`.
  - `Solution` gains `frequencies: Vec<PhysicalQuantity>`.
- [x] Totals in `solve_at`:
  - **One harmonic.** The top-level values are its phasors: voltage, current, `power` = Re S and
    `reactive` = Im S (both real), and `apparent` = |U|·|I|. The `harmonics` list is empty.
  - **Several harmonics.**
    - voltage = √Σ|U_k|², current = √Σ|I_k|²
    - power = ΣRe S_k, reactive = ΣIm S_k
    - apparent = voltage·current
    - `harmonics` holds each harmonic.
  - **DC only.** `reactive` and `apparent` are `Output::Absent`, a new variant, so the response
    can leave them out.
  - The dependencies of a total are the union of those of its harmonics.
- [x] Relative results (`Output::Relative`): unchanged for a DC source. For a single AC source
  without a value they stay a complex ratio (shown as % ∠ φ in A6).
- [x] The "turned" rule (line ~238), for the total of one harmonic:
  - turned if `Re S < 0`
  - if `Re S = 0` (a pure C or L), as drawn
  - at DC exactly as today
  - Several harmonics: turned if `ΣRe S_k < 0`. The magnitudes have no sign anyway.
- [x] `magnitude()` and `at_most()` (the tolerance comparison) use `modulus()` for complex values.
- [x] `same` in `solve_at` uses the tolerance, as for a power load, as soon as a harmonic has
  ω > 0. Results there are "converged", not exact: a value that is 0 or real in theory carries a
  residue of about 10^−(precision + 8) (e.g. U_R − U at series resonance). Pure DC stays exact.
  Such residues are set to 0 when they are below the tolerance of the largest voltage, current or
  power of their harmonic (`settle`), so a pure C has P = 0.
- [x] Do not compare moduli with `==`: `modulus()` stays a `Pow(…, 1/2)` and is not normalised
  (115·√2 and √(115² + 115²) differ). `is_negative()` refuses a complex value (`NotReal`); the
  "turned" rule therefore asks `real_part()` of S first.
- [x] A missing frequency: `Reason::MissingFrequency(Vec<String>)` (new text
  `core.electro.solve.frequency_missing`). Every output except ground is Unknown with that reason,
  because no harmonic can be split off.
- [x] Reverse solving (`reverse.rs`) on a circuit with a frequency > 0: the error
  `core.electro.reverse.not_with_ac` (lifted in B6).
- [x] Remove the `ac_not_yet` refusal from A2.
- [x] Unit tests in `solve.rs` (named as sentences):
  - `a_capacitor_is_open_at_dc`, `an_inductor_is_a_short_at_dc`
  - `an_rc_lowpass_at_its_corner_has_half_the_power`: |U_C|² = U²/2, and φ = −45° via
    `argument()`
  - `kirchhoff_and_the_complex_power_balance_hold_per_harmonic`: ΣS = 0 per harmonic, exactly at
    DC and up to the rounding above 0 Hz
  - `a_dc_bias_and_a_signal_add_up`: coupling C, two harmonics, U_total = √(U_0² + U_1²)
  - `an_ac_source_without_a_frequency_leaves_everything_unknown`
  - `a_power_load_next_to_an_ac_source_is_refused`
  - `a_missing_capacitance_is_named`
  - `an_impedance_with_negative_resistance_is_refused`
- [x] Check: `cargo test -p quantus-core electro::`, `cargo test -p quantus-core --test electro`
  (golden DC unchanged), `cargo clippy -p quantus-core --all-targets`.

### A4 Wire π-model (`electro/solve.rs`, `electro/wire.rs`)
- [x] `Wire::per_metre()` returns `(L', C')` in H/m and F/m, or `None`. It reads `l_per_m` and
  `c_per_m`, which are already parsed.
- [x] Wire inductance L = L'·length and capacitance C = C'·length. A missing length means no
  L or C, and a note.
- [x] `Model` gets internal nodes. `index` gains IDs above the largest node, one per π-wire, kept
  in `Model.internal_nodes`. `run_linear` sizes its matrix from `index.len()`, and the response
  leaves internal nodes out.
- [x] `lower` at ω > 0 for a wire with L or C, with `m` its internal node:
  - `a → m`: `Resistor(R)`, or `Short` if R = 0
  - `m → b`: `Inductor(L)`, or a direct connection if L = 0 (then `m` is merged into `b`)
  - `a → GROUND` and `b → GROUND`: `Capacitor(C/2)` each, if C > 0
  - The element's current is the current into `a`: the series branch (the first, as for the
    potentiometer, `seen`) plus the C/2 at `a`, so Kirchhoff holds at `a`. The power is the sum.
- [x] At DC: unchanged (`R` only).
- [x] Note `core.electro.wire.capacitance_to_ground`: "C' is taken against ground".
- [x] Tests:
  - `a_cable_with_inductance_drops_more_at_50_hz`: compare with a hand calculation,
    |Z| = √(R² + (ωL)²)
  - `a_cable_capacitance_draws_current_without_a_load`: an open-ended cable carries
    I = U·ωC/2·…; check the current at the source against a hand formula
  - `a_pi_wire_is_plain_at_dc`
- [x] Check as in A3.

### A5 Interface: requests (`electro/interface.rs`)
- [x] `ElementRequest` gains `c`, `l`, `z`, `f` and `phase` (`Option<String>`). Update its doc
  comment's list of kinds.
- [x] In `element_of`:
  - `"capacitor"` → `Capacitor { c: given(&e.c, "C", "F") }`
  - `"inductor"` → `Inductor { l: given(&e.l, "L", "H") }`
  - `"impedance"` → `Impedance { z: complex(&e.z) }` (see below)
  - `"acVoltageSource"` → `VoltageSource { …, ac: Some(Ac { frequency: given(&e.f, "f", "Hz"), phase: given(&e.phase, "φ", "°") }) }`
  - `"acCurrentSource"` likewise
- [x] `complex(text)`, for Z only:
  - Parse with a calculator whose parse options set `imaginary_i: true` and keep units. Add
    `LatexCalculator::with_imaginary_unit()`, or a `Settings` override that only `complex()`
    reads, and test it.
  - `j` is accepted as the imaginary unit: before parsing, a standalone `j` (not inside
    `\mathrm{…}` and not part of a word) becomes `i`. Test that `j`, `3+4j`, `3+j4` and
    `5\angle30°` parse (the parser already knows `\angle`, `latex/parser.rs:464`).
  - A plain number is in Ω.
- [x] `ReverseRequest`: unchanged here (B5).
- [x] Engine texts for the field names (`core.electro.interface.capacitance`, `inductance`,
  `impedance`, `frequency`, `phase`) in every locale file.
- [x] `desktop/src-tauri/src/commands.rs`: `ELEMENT_KINDS` gets the five new kinds, so files with
  them load.
- [x] Golden cases in `crates/quantus-core/tests/golden/electro.json` that only check the parsing
  (errors and known values): `"3+4j"` Ω, `"5\\angle 30°"`, `"10\\mu F"`, `"2mH"`, `"50Hz"`,
  phase `"30"`, which is taken as degrees. Until A6 a response cannot show a complex value, so the
  cases use circuits with real results: C, L and Z at DC, an AC source on a resistor, and phase
  `"180"` (in radians it would give a complex result). A value in the wrong dimension is refused
  in the interface, naming the part and the field.
- [x] Check: `cargo test -p quantus-core --test electro`, `cargo test -p quantus-texts`.

### A6 Interface: responses
- [x] `ValueResponse` gains `phase: Option<String>` (LaTeX, e.g. `-45{,}0^{\circ}`) and
  `phase_value: Option<String>` (degrees, unformatted, for B3's diagram).
- [x] `known(calculator, q)` for a complex q:
  - The magnitude `modulus()` goes through `with_prefix` and `present`, exactly like a real
    value, so the unit prefix works.
  - The phase is `argument()` in degrees (`angles::to_degrees`) and goes through `present`, with
    the unit `°` appended. `argument()` of 0 is an error ("The argument of 0 is undefined"), and
    a rounded result can be a tiny residue instead of 0: a magnitude below the display precision
    gets no phase.
  - `value` is the magnitude.
  - A real value whose circuit has AC (the caller passes `ac: bool`) gets phase 0° or 180° (a
    negative value: magnitude −x, phase 180°). A DC circuit gets no phase, so its response is
    byte-for-byte the same as today.
  - Done as `phasor(calculator, q)` beside `known`. Only phasors get a phase: U, I, node
    voltages, per-harmonic U and I, the impedance. P, Q, S stay signed real values, and the RMS
    totals of several harmonics have none. An AC circuit is presented with `exact_roots` off.
- [x] Relative AC values: the percentage of the magnitude, plus the phase.
- [x] `ElementResponse` gains:
  - `reactive: Option<ValueResponse>` and `apparent: Option<ValueResponse>`, both `None` for a DC
    circuit, shown in var and VA (new display-only unit kinds; the parser does not read them)
  - `impedance: Option<ValueResponse>`: U/I as a complex value, for passive parts in an AC
    circuit with one harmonic
  - `harmonics: Vec<HarmonicResponse { frequency, voltage, current, power, reactive }>`, empty
    unless there are several harmonics; the 0 Hz harmonic shows its values without a phase
- [x] `resistance_of`:
  - Capacitor and inductor → `None` (the impedance shows their behaviour).
  - Impedance → `Re z`. Otherwise, as for a potentiometer without its value, `Re(U/I)`.
  - Wire → as today.
- [x] `NodeResponse` gains `harmonics: Vec<{ frequency, voltage }>`, and `CircuitResponse`
  gains `frequencies: Vec<ValueResponse>`. Both are empty in a DC circuit.
- [x] Every new field is `#[serde(skip_serializing_if = …)]` when empty or `None`, so DC JSON is
  unchanged. Check with the existing golden cases and `desktop/src-tauri/src/tests.rs`.
- [x] Golden cases (the full picture):
  - `rc lowpass at the corner`: |U_C| = U/√2, ∠ −45°, |U_R| = U/√2, ∠ +45°
  - `rl highpass`
  - `series rlc at resonance`: Z_total = R, |U_L| = |U_C| = Q·U
  - `parallel rlc at resonance`: the source current is U/R
  - `dc bias through a coupling capacitor`: two harmonics, totals
  - `pi cable at 50 Hz`
  - `impedance rectangular and polar give the same`
  - `ac source without frequency`: unknown with the reason text
  - `power load next to ac`: an error
  - `relative ac source`: % ∠ φ
- [x] Check: `cargo test -p quantus-core --test electro`, `cargo clippy -p quantus-core --all-targets`.

### A7 Frontend: types and model
- [x] `desktop/src/api.ts`:
  - `ElementKind` gets `capacitor | inductor | impedance | acVoltageSource | acCurrentSource`.
  - `CircuitElement` gets `c?`, `l?`, `z?`, `f?`, `phase?`.
  - `CircuitValue` gets `phase: string | null` and `phaseValue: string | null` (optional, since
    DC leaves them out).
  - Element results get `reactive?`, `apparent?`, `impedance?` and `harmonics?`; nodes get
    `harmonics?`; `CircuitResponse` gets `frequencies?`.
- [x] `desktop/src/circuit/model.ts`:
  - `PREFIX`: `capacitor: 'C'`, `inductor: 'L'`, `impedance: 'Z'`, `acVoltageSource: 'V'`,
    `acCurrentSource: 'I'`, and `powerLoad: 'PL'`.
  - `KIND_LABELS`: `kind.capacitor`, `kind.inductor`, `kind.impedance`, `kind.acVoltageSource`,
    `kind.acCurrentSource`.
  - `LOCAL_TERMINALS`: each new kind gets `a` and `b` at ±HALF, as for a resistor.
  - `FIELDS`:
    - capacitor `[{ c, '10\\mu F' }]`
    - inductor `[{ l, '10mH' }]`
    - impedance `[{ z, '3+4j\\,\\Omega' }]`
    - acVoltageSource `[{ u, '230V' }, { f, '50Hz' }, { phase, '0°' }, { internalResistance }]`
    - acCurrentSource `[{ i, '1A' }, { f, '50Hz' }, { phase, '0°' }, { internalConductance }]`
    - wire adds `{ lPerM, '0{,}8\\mu H/m' }` and `{ cPerM, '10pF/m' }`
  - `BODY`: capacitor `{ along: 6, across: 14 }`, inductor `{ along: 20, across: 7 }`,
    impedance as a resistor, AC sources as the DC ones.
  - `numberNodes`: the ground fallback ("the negative terminal of the first voltage source")
    also takes `acVoltageSource`.
  - `QUANTITIES` gets `reactive` (Q), `apparent` (S) and `impedance` (Z). `SHOWN` defaults them
    to `false`.
- [x] `desktop/src/circuit/CircuitEditor.tsx` `PALETTE`: add `acVoltageSource` after
  `currentSource`, `acCurrentSource` after that, and `capacitor`, `inductor`, `impedance` after
  `resistor`. `KirchhoffView`'s palette stays as it is.
- [x] `desktop/src/circuit/picture.tsx` `KINDS`: add the new kinds.
- [x] Locales, `app.*` in every file:
  - `kind.capacitor`, `kind.inductor`, `kind.impedance`, `kind.acVoltageSource`,
    `kind.acCurrentSource`
  - `field.c`, `field.l`, `field.z`, `field.f`, `field.phase`, `field.lPerM`, `field.cPerM`
  - `result.reactive`, `result.apparent`, `result.impedance`
  - `result.frequency` and `result.total` moved to A8, which first uses them
    (`every_text_is_used` refuses a text nobody reads).
- [x] `model.test.ts`:
  - `toRequest` carries `c`, `l`, `z`, `f` and `phase`.
  - A new power load gets `PL1`, a new inductor `L1`.
  - A drawing with only an AC source takes ground from its negative terminal.
  - Update the snapshots.
- [x] Check: `npm run typecheck`, `npx vitest run src/circuit`, `cargo test -p quantus-texts`.

### A8 Frontend: symbols, labels, inspector (`desktop/src/circuit/kit.tsx`)
- [x] `Symbol` gets these cases:
  - **capacitor**: leads to ±6, two plates at x = ±6, 28 high
  - **inductor**: four semicircle arcs from −20 to 20, leads beyond
  - **impedance**: the resistor box with a small "Z" inside
  - **acVoltageSource** and **acCurrentSource**: the circle of the DC source with a sine wave
    inside instead of the line or arrow; the current source keeps its arrow beside the circle
- [x] `Value` (the canvas label): with `value.phase`, show `result ∠ phase` in KaTeX
  (`${result}\\angle ${phase}`). Several harmonics give totals with no phase; show "eff" after
  the label: `U_eff =`. Done as the text `result.rms` ("rms" in English, "eff" in German), for U,
  I and the potentials only: P and Q are sums and S = U·I, not RMS values.
- [x] `plainValue`: the same rules in plain text (`U = 162.6 V ∠ −45°`).
- [x] `CircuitInspector`:
  - Result rows for the totals: voltage, current, power, then `reactive`, `apparent` and
    `impedance` when present.
  - `ResultRow` shows the phase.
  - With `result.harmonics`, a block per harmonic: a heading `f = 50 Hz`, then U, I, P and Q
    rows. The DC harmonic is headed "DC" (`result.dc`, new key).
  - New keys `result.frequency` and `result.total` (from A7), where they are used: "Total"
    heads the totals when there are several frequencies, "Frequency f = 50 Hz" each harmonic.
- [x] Node labels in the editor (`voltages` in `ElectronicsView.tsx`) pass the whole
  `CircuitValue`, so the phase shows there too. Check that `nodePlace` still finds room for the
  longer label.
- [x] `desktop/src/circuit/picture.test.tsx`: a picture with a C, an L and an AC source renders
  and contains `∠`.
- [x] Check: `npm run typecheck`, `npx vitest run src/circuit src/schematic`, and a manual run
  with `npm run dev`:
  - An RC low-pass with R = 1 kΩ, C = 1/(2π·50·1000) F at 50 Hz shows U_C = U/√2 ∠ −45°.
  - Adding a DC source shows "DC" and "50 Hz" blocks and the eff totals.

### A9 Examples, docs, changelog
- [x] `test/circuits/`: `ac-rc-lowpass.json`, `ac-rlc-series.json`, `ac-coupling.json`,
  `ac-cable.json`. Save them from the running app so they carry positions, and add them to
  `test/circuits/README.md`. `desktop/src-tauri/src/tests.rs` solves every file in the folder.
- [x] `design/electronics-module.md`: §2 scope (AC by superposition), §4.2 the parts, §6 complex
  MNA (with the A1 result), §7 the new JSON fields, §10 step 6 done.
- [x] `docs/docs/guides/ac-circuits.md` (new; link it from `electronics.md`):
  - the parts
  - RMS, phase and the ∠ notation
  - several frequencies and the eff totals
  - the π-model (L' and C' per metre, C against ground)
  - what is refused (power load, Kirchhoff)
- [x] `docs/docs/guides/circuit-files.md`: the new kinds and fields.
- [x] `CHANGELOG.md` `## [Unreleased]`: one entry for AC circuits.
- [x] Tick stage A in `plans/plans.md`. Waits for A8's manual check, which also loads the four `ac-*.json` files
  (written with the editor's `toFile`, not saved from the running app).

---

## Stage B: frequency response

### B1 Float MNA (`electro/float.rs`, new)
- [x] A `C64 { re: f64, im: f64 }` with `add`, `sub`, `mul`, `div`, `conj`, `abs` and `arg`. Small
  and with no dependency.
- [x] `solve_dense<T: FloatScalar>(matrix, size) -> Option<Vec<T>>`: Gaussian elimination with
  partial pivoting by magnitude. `FloatScalar` is implemented for `f64` (used in C) and `C64`.
- [x] Refactor `solve.rs` so that stamping is written once: a
  `fn assemble<T>(branches, ω, admittance: impl Fn(&BranchKind, ω) -> T, …)` builds the matrix
  for either number type. `Value → f64` goes through `decimal(17)`.
  - Landed as `Model::assemble<T: Stamp>(branches, admittance, number)`: ω is captured by the
    `admittance` closure, `number` converts the source values, and `Stamp` is implemented for
    `Value` and every `FloatScalar`. `Model::solve_float(branches, f)` gives the node voltages
    in `C64` (`None` if singular); B2 drops its `allow(dead_code)`. `C64::from_value` converts.
- [x] Tests:
  - The float RC low-pass agrees with the exact solve to 1e-12.
  - A singular matrix gives `None`.

### B2 Sweep in the engine (`electro/sweep.rs`, new)
- [x] `pub struct Sweep { input: String, output: Measure, from: f64, to: f64, per_decade: usize }`,
  reusing `Measure` from `reverse.rs` (`NodeVoltage`, `Voltage`, `Current`).
  - Landed with `Response { frequency, magnitude, phase, marks, quality, bandwidth }` and
    `Mark { kind: Cutoff | Resonance, frequency, magnitude, phase }`;
    `pub fn sweep(circuit, &Sweep, precision)`.
- [x] Validate:
  - every parameter is given (a missing one is the error `core.electro.sweep.needs_all_values`)
    — except the values, phases and frequencies of the sources, which H does not depend on
  - the input is an AC source
  - there is no PowerLoad
  - 0 < from < to
  - per_decade is between 1 and 200
- [x] For each f on the logarithmic grid:
  - Lower with only the input source active (amplitude 1 ∠ 0°), assemble in `C64`, solve.
  - H = output / 1: in V/V for a voltage measure, A/V for a current one.
  - Record `|H|` in dB (20·log10) and the phase in degrees, unwrapped (no jumps of 360°).
  - Landed as `lower(…, only: Some(input))` (that source drives alone, no phase) once per
    sweep, and `solve_float` now gives a `FloatHarmonic` with each element's voltage and current.
    A singular point is retried at f·(1 + 10⁻⁹), then fails with `diagnose`; |H| = 0 is −400 dB
    (`FLOOR`).
- [x] Marks:
  - **Cutoffs**: where |H| crosses max|H| − 3.0103 dB, bracketed on the grid and then refined
    by bisection on the float solve to 1e-9 relative.
  - **Resonance f_0**: a local maximum of |H| inside the range (golden-section search on the
    float solve), or the phase crossing 0° between two cutoffs.
  - **Quality factor and bandwidth**: with two cutoffs around f_0, B = f_hi − f_lo and Q = f_0/B.
  - Landed with the level max|H| − 10·log10 2 over the range (so a low-pass needs a range
    starting well below its corner), refined resonances joining the grid before the cutoffs are
    bracketed, and Q and B only for exactly one framed resonance. A flat peak gives f_0 to
    about 1e-8 (√ε of the float solve), not 1e-9.
- [x] Refine every mark once with the exact solver of stage A at the found frequency, to report
  |H| and φ there at the calculator's precision.
- [x] Tests:
  - RC low-pass: f_c = 1/(2πRC) to 1e-9, −45° at f_c, −20 dB/decade well above it.
  - Series RLC band-pass: f_0 = 1/(2π√(LC)) and Q = (1/R)·√(L/C).
  - Validation errors.
  - Also: a current measure, another source switched off, a notch at the floor, a singular
    frequency.

### B3 Sweep through the API and the shell
- [x] `electro/interface.rs`:
  - `SweepRequest { circuit: CircuitRequest, input, output: MeasureRequest, from, to, perDecade }`
    (from and to as text, so `10Hz` and `1MHz` work)
  - `SweepResponse { frequency: Vec<f64>, magnitude: Vec<f64>, phase: Vec<f64>, marks: Vec<Mark { kind: "cutoff" | "resonance", frequency: ValueResponse, magnitude: ValueResponse, phase: ValueResponse }>, quality: Option<ValueResponse>, bandwidth: Option<ValueResponse> }`
  - `pub fn sweep_circuit(settings, request)`
  - Landed with `MarkResponse`; the circuit's `precision` is that of the marks, its `reverse` is
    not read. |H| and φ are plain numbers with `\,\mathrm{dB}` and `^{\circ}` appended (units
    `dB` and `°`); mark frequencies and B get a metric prefix (kHz), only here.
- [x] `crates/quantus-core/src/api.rs`: re-export as for `solve_circuit`.
- [x] `desktop/src-tauri/src/commands.rs`: the command `sweep_circuit`, registered in `lib.rs`
  like `solve_circuit`.
- [x] Golden test file `crates/quantus-core/tests/golden/sweep.json` with a runner in
  `tests/electro.rs`: the marks of RC, RL and RLC.
  - Also three errors (a missing end, a range not in Hz, a DC input). The RC range starts at
    0.1 Hz: from 1 Hz the level is 2·10⁻⁶ dB low, which moves f_c to 1591.5500 Hz and its fifth
    digit up. The phase at the RLC resonance is not checked: f_0 is good to about 10⁻⁸, so φ is
    about 2·10⁻⁶° there, not 0.
- [x] Locale texts for the errors: `sweep_from`, `sweep_to`, `sweep_lacks_range` (with the interface).

### B4 Bode view (frontend)
- [x] `desktop/src/plot/axes.ts` (new): the tick logic pulled out of
  `components/FunctionPlot.tsx` (`magnitude = 10 ** floor(log10)` and so on), plus logarithmic
  ticks (1-2-5 per decade). `FunctionPlot` uses it, with no visible change; check by hand and with
  its tests if it has any.
  - Landed with `tickStep`, `ticks`, `logTicks` (only powers of ten, then every second or fifth,
    when 1-2-5 would crowd) and `prefixed` (`2k`, `1.5M`) for tick labels. `FunctionPlot` has no
    tests; its ticks are the moved code unchanged.
- [x] `desktop/src/components/BodePlot.tsx` (new):
  - An SVG with two stacked panels, magnitude (dB) and phase (°), and a shared logarithmic f
    axis.
  - Mark lines for cutoffs and resonance, labelled with their values in KaTeX.
  - A cursor line on hover, with a readout of f, |H| and φ.
  - Theme colours as in `FunctionPlot`.
  - Landed with |H| drawn down to 120 dB under its maximum (a notch at the floor would flatten
    the rest), phase ticks at multiples of 15°, 45° or 90°, the marks with |H| and φ and Q and B
    in the footer, and `hertz` turning a mark's prefixed frequency (kHz) back into Hz.
- [x] `api.ts`: `sweepCircuit(request)` and the types.
- [x] `CircuitInspector`: for a passive part or wire in a circuit with an AC source, a "Bode
  plot" button and a select for the output (voltage or current of this part).
  - Landed as `onBode(element, output)` on `CircuitEditor`, for a resistor, capacitor, inductor,
    impedance or wire (not a potentiometer, which has three terminals); Kirchhoff passes none.
- [x] `ElectronicsView.tsx`:
  - The state `bode: { output, input } | null`.
  - A panel under the editor with the BodePlot, from/to fields (defaults 1 Hz and 1 MHz), an
    input select if there is more than one AC source, and close.
  - It re-sweeps on a circuit change, debounced.
  - Landed with 50 points per decade and 200 ms; the panel closes when its part or the last AC
    source is gone, and a removed input gives way to the first AC source left. A sweep's error
    shows in the panel. The panel is not saved with the circuit.
- [x] Locales: `bode.title`, `bode.output`, `bode.input`, `bode.from`, `bode.to`, `bode.cutoff`,
  `bode.resonance`, `bode.quality`, `bode.bandwidth`, `bode.magnitude`, `bode.phase`.
  - Landed with each step that first uses them, since `quantus-texts` refuses an unused text.
- [x] Vitest for the log ticks in `plot/axes.ts`.

### B5 Phasor diagram
- [x] `desktop/src/components/PhasorDiagram.tsx` (new, with no circuit imports):
  - Props `{ phasors: { label, magnitude, degrees, kind: 'voltage' | 'current' }[] }`.
  - An SVG complex plane. Voltages and currents each have their own scale, and their own colour
    and arrowhead, with labels at the tips.
  - A legend gives the scale of each.
  - Landed with the geometry in `plot/phasor.ts` (`place`, `reach`, `division`, with tests): four
    1-2-5 divisions per kind from the origin to the edge, filled heads for U and open ones for I,
    labels in KaTeX. Props `chained` and `height` besides; a phasor can be `fixed`.
- [x] Inspector of a part in a circuit with exactly one AC harmonic: a small diagram of its U
  and I. In `ElectronicsView`, a "Phasor diagram" toggle that shows the U of every part (or of
  the selected ones) in one diagram, so mesh rules can be seen (U_R + U_L + U_C = U).
  - Landed with the toggle in the palette column (only with one AC frequency) and the panel above
    the Bode panel. The selection counts from two parts on, since one chosen part has its own
    diagram in its inspector; `SchematicEditor` gained `onSelectionChange` for it. *Head to tail*
    chains the parts' voltages in drawing order while the sources stay at the origin, so a mesh
    ends on its source's tip.
- [x] It uses `phaseValue` and `value` from the response (A6), so it needs no new engine work.
  - Landed as `circuit/phasors.ts` (with tests): `value` in its prefixed unit goes to V or A
    through `unprefixed` in `plot/axes.ts`, which the Bode plot's `hertz` now uses too. Unknown
    and relative values and those of 0 (no phase) are left out.
- [x] Locales: `phasor.title`, `phasor.voltageScale`, `phasor.currentScale`.
  - Also `phasor.chain`, `phasor.chainHint` and `phasor.hint`.

### B6 AC reverse solving (`electro/reverse.rs`)
- [x] `Parameter` gains `Capacitance`, `Inductance` and `Frequency` (the frequency of an AC
  source). `with_parameter` and `parameter_of` get the new cases.
  - Landed with F, H and Hz as their units; `frequency` of a DC source does not fit it.
- [x] Targets compare the magnitude: in `deviation`, use `modulus()` of a complex output.
  - Landed in `read`, with `solve::magnitude`: in a circuit with a frequency above 0 Hz every
    voltage and current target counts by its size, a real one too (its sign is only a phase). A
    relative drop adds its parts' phasors first, and divides by |U| of the source. DC keeps the sign.
- [x] Lift `not_with_ac`. A circuit with several harmonics uses the totals.
  - Landed with the text removed. A relative drop over several harmonics is √Σ|ΣU_k|², summed
    per harmonic. A missing frequency of another AC source counts as an unknown in
    `missing_parameters` ("more than one unknown").
- [x] Interface: the new parameter names in `ReverseRequest` and in `api.ts` `ReverseParameter`.
  The reverse UI (wherever `reverse` is built in the frontend) offers C, L and f for the new
  parts.
  - Landed as `capacitance`, `inductance` and `frequency`. The frontend has no reverse UI yet, so
    only the type changed.
- [x] Tests:
  - C for |U_C| = 5 V at 50 Hz in an RC divider, fed back.
  - f for |I| = 1 A in an RL series circuit.
  - Also a DC and an AC source in series (a voltage and a relative drop against their total), f
    of a DC source refused, and a golden case `reverse: the frequency for 1 A in an RL circuit`
    through the interface.

### B7 Standard values (E series)
- [x] `crates/quantus-core/src/electro/eseries.rs` (new): the E12, E24 and E96 tables as exact
  integers. `nearest(value: &Value, series) -> (Value, Value)` gives the nearest standard value
  across decades and the deviation as a fraction. Tests at decade boundaries: 9.9 → 10 and
  0.97 → 1.0 in E12.
  - Landed as `nearest(value, Series) -> Result<Option<(Value, Value)>>`: `None` for a value that
    is not a positive real. Nearness is by ratio (between a and b the boundary is √(a·b), and a
    value on it goes up); the deviation is standard / value − 1.
- [x] `ElementResponse.standard: Option<{ e12, e24, e96: ValueResponse, deviation }>` for a given
  R, C or L (not for computed values).
  - Landed as `StandardResponse { e12, e24, e96 }`, each a `StandardValueResponse { value,
    deviation }`, since every series has its own deviation: a percentage to two significant
    digits. The value has a metric prefix in F and H too. The Kirchhoff mode gives none.
- [x] Inspector: a row "E24: 4.7 kΩ (−2.1 %)", with a select for the series kept in the editor
  state.
- [x] Locales: `result.standard`, `result.series`.
  - Landed with the inspector step, since `quantus-texts` refuses an unused text. The row is
    "Standard value [E24 ▾] 4.7 kΩ (−2.1 %)" under the resistance, the select in its label; the
    series lives in `CircuitEditor` (E24 at first) and is not saved. A positive deviation has a +.

### B8 Docs and changelog for B
- [x] `docs/docs/guides/ac-circuits.md`: Bode plot, marks, phasor diagram, reverse solving with
  C, L and f, E series.
  - Landed with the golden marks of RC, RL and RLC as examples. Reverse solving is a short note
    pointing to `docs/docs/contributing/api.md`, since the app has no reverse input; that page got
    the new parameters, `sweep_circuit` with its types, and `standard` of a response.
- [x] Spec: a new section "Frequency response" in `design/electronics-module.md`.
  - Landed as §6.7, with the phasor diagram and the standard values in it; §6.4 gained AC reverse
    solving (and §6.6 lost its refusal), §7 `sweep_circuit` and `standard`, §10 step 7.
- [x] `CHANGELOG.md`; tick stage B in `plans/plans.md`.
  - The changelog has an entry per step (B3 to B7) and one for these docs. Stage B stays unticked
    until the Bode plot, the phasor diagram and the standard values are checked by hand in the app.

---

## Stage C: transient

### C1 Switch and pulse source (model and DC/AC)
- [ ] `ElementKind::Switch { before: bool, after: bool }`: closed is `Short`, open is no branch.
  The phasor and DC solves of stages A and B use the state `after`; this is the steady state.
- [ ] `ElementKind::PulseVoltageSource { low, high, f, duty: Option<…> }`. In the phasor solve
  it is its DC mean, low + (high − low)·duty, with a note that only the mean is shown there.
- [ ] Interface:
  - kinds `switch` (fields `before`, `after` as `"open"`/`"closed"`) and `pulseVoltageSource`
    (`low`, `high`, `f`, `duty`)
  - `commands.rs` `ELEMENT_KINDS`
  - Kirchhoff refuses both.
- [ ] Frontend:
  - `PREFIX` `S` and `V`; symbols (an open switch with its lever; a circle with a square wave).
  - The switch inspector uses two `SelectField`s. A click on a switch while the circuit runs
    does nothing for now.
  - Locales.
- [ ] Tests: a switch open or closed in a DC solve; the mean of a pulse source.

### C2 Transient engine (`electro/transient.rs`, new)
- [ ] `pub struct Transient { end: Option<f64>, step: Option<f64>, probes: Vec<Measure> }`.
- [ ] Validate: every parameter given, no PowerLoad (refused, as in stage A).
- [ ] Initial state at t = 0⁻:
  - Use the exact DC solve of stage A on the circuit with the switches in `before`, AC sources at
    0 and pulse sources at `low`.
  - Read u_C of every capacitor and i_L of every inductor, and convert them to f64.
- [ ] Time constants:
  - For each C (and each L), the Thevenin resistance seen from its terminals at t = 0⁺: an exact
    DC solve with the part replaced by a 1 A current source, all sources off, switches `after`.
  - τ = R_th·C or L/R_th.
  - With exactly one storage element, report τ as an exact `ValueResponse` (a first-order
    circuit).
- [ ] Defaults:
  - end = 5·τ_max, or 5 periods of the lowest source frequency if that is longer.
  - step = min(τ_min, T_min)/50, but at least end/100 000 (with a note if the step was capped).
- [ ] Integration on `float.rs` with f64:
  - C: trapezoidal companion G = 2C/h with I_eq from the last u and i.
  - L: G = h/(2L), likewise.
  - The first step after t = 0 and after every pulse edge uses backward Euler (G = C/h, h/L),
    which avoids trapezoidal ringing.
  - Pulse edges are hit exactly: the step is shortened to land on them.
  - Sine sources: û·sin(ωt + φ), with û = √2·U.
- [ ] Output: `t: Vec<f64>`, one series per probe in V or A, and `tau: Vec<(id, ValueResponse)>`.
- [ ] Tests (a tolerance of 1e-6 relative unless noted):
  - `an_rc_charges_to_63_percent_in_one_tau`: u(τ) = U·(1 − 1/e)
  - `an_rl_current_decays_after_switching_off`
  - `an_underdamped_rlc_rings_at_its_damped_frequency`: zero crossings at
    ω_d = √(1/LC − (R/2L)²), decay e^(−Rt/2L)
  - `energy_is_conserved_up_to_the_integration_error`: ½CU² + ½LI² + ∫i²R dt is constant to 1e-4
  - `a_sine_source_reaches_the_phasor_steady_state`: after 10 τ the amplitude and phase match
    stage A's phasor to 1e-4
  - `the_step_lands_on_pulse_edges`

### C3 Transient through the API and the shell
- [ ] `TransientRequest { circuit, end, step, probes: Vec<MeasureRequest> }`, with end and step
  as text (`10ms`).
- [ ] `TransientResponse { t: Vec<f64>, series: Vec<{ label, unit, values }>, tau: Vec<{ id, value: ValueResponse }>, notes }`.
- [ ] `api.rs`, plus a Tauri command `simulate_circuit` registered in `lib.rs`.
- [ ] Golden file `tests/golden/transient.json`: τ of RC and RL, and checkpoints u(τ) and u(5τ).

### C4 Time view (frontend)
- [ ] `desktop/src/components/TimePlot.tsx` (new), on `plot/axes.ts` from B4:
  - linear t axis with metric prefixes (ms, µs)
  - one or two y axes (V on the left, A on the right)
  - a curve per probe, a cursor readout, and marks at τ, 5τ and the switching moments
- [ ] Inspector: "Show in time plot" for U and I of a part (or a node voltage). The selection
  lives in the `ElectronicsView` state.
- [ ] `ElectronicsView`: a time-plot panel (like the Bode panel; only one of the two is open at a
  time) with end and step fields, which runs `simulateCircuit` debounced.
- [ ] Locales: `transient.title`, `transient.end`, `transient.step`, `transient.tau`,
  `transient.show`.

### C5 Docs and changelog for C
- [ ] `docs/docs/guides/electronics/ac-circuits.md`, or a new `transient.md`: switches, pulse sources, the
  time plot, τ, and the limits (the step size, no power load).
- [ ] Spec: a section "Transient" in `design/electronics-module.md`.
- [ ] `CHANGELOG.md`; tick stage C in `plans/plans.md`.

---

## Later (not planned in detail)

- Three-phase systems: star and delta, phase and line voltages, P/Q/S.
- Op-amp: ideal, then with gain and bandwidth.
- Transformer and coupled inductors.
- Diode and transistor: nonlinear, with Newton iteration on C's float path.
- The transfer function H(s) as an exact rational function, if `Value` can carry a variable s.
- A switch that can be clicked during the time simulation.

## Verification for every step (targeted, no full runs)

- Engine: `cargo test -p quantus-core electro::`, `cargo test -p quantus-core --test electro`,
  and `cargo test -p quantus-core kirchhoff` when the Kirchhoff code changed.
- `cargo test -p quantus-texts` after locale changes, and
  `cargo clippy -p quantus-core --all-targets`.
- Frontend: `cd desktop && npm run typecheck && npx vitest run src/circuit src/schematic`.
- Circuit files: the test in `desktop/src-tauri/src/tests.rs`, run by name.
- UI steps: a manual run with `npm run dev`.
