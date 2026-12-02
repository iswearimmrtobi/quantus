# AC circuits

Electronics mode solves only DC circuits today (`crates/quantus-core/src/electro/solve.rs`: exact MNA on `Value`). This plan adds AC in three stages, each one usable on its own:

| Stage | What | Arithmetic |
|---|---|---|
| A | Phasor analysis: C, L, Z, AC sources, wire π-model | exact (`Value` with `I` and `Pi`) |
| B | Frequency response: Bode plot, characteristic frequencies, phasor diagram | decimal, exact where closed-form |
| C | Transient: u(t) and i(t) after switching | numerical (f64) |

The spec (`design/electronics-module.md` §10 step 6) planned stage A. B and C cover idea 24 in `feature-ideas.md` (filters with a Bode plot, phasor diagram).

## Decisions

- **Frequency per source.** No frequency means DC. The engine solves once per distinct frequency, with the other sources switched off, and adds the results together. A DC bias plus an AC signal therefore works.
- **Values are RMS.** Source amplitudes are entered as RMS values, and results are shown as RMS magnitude ∠ phase in degrees. Peak values only appear in stage C's time plots.
- **Phase reference.** The phase is absolute: each source has a phase field, 0° by default. With one source at a frequency, everything is relative to that source.
- **Power.** P = Re(U·I\*), Q = Im(U·I\*), S = |U|·|I|. Totals: P and Q are summed over the frequencies; U and I are combined as √Σ|X_k|².
- **Nonlinear parts.** A PowerLoad breaks superposition, so it is only allowed in a pure DC circuit; with AC sources it is an error with a clear message.
- **Kirchhoff teaching mode** stays resistive and refuses the new parts with a note.
- **Handheld.** It has no circuit editor, so it is not affected.

## Stage A: phasor analysis

### A1: complex MNA spike
- [ ] Generalise `run_linear` (`solve.rs` ~482): `stamp_conductance` becomes `stamp_admittance`, with complex `Value` entries solved by `linear::solve_square`.
- [ ] Measure RC, RLC and a ladder of 4 RC sections with ω = 2π·f kept exact:
  - whether `is_zero` stays a reliable pivot test
  - expression size
  - time per solve (target: under 20 ms for 10 nodes in a release build)
- [ ] If exact is too slow or too large, keep the matrix exact but solve it as decimal complex at working precision, as the PowerLoad Newton loop already does. Results go back to `Value` at the boundary. Record the choice in the spec, §6.

### A2: model (`electro/circuit.rs`)
- [ ] `ElementKind::Capacitor{c}`, `Inductor{l}`, `Impedance{z}` (complex, in Ω).
- [ ] `VoltageSource` and `CurrentSource` gain `frequency` and `phase` (`Option<PhysicalQuantity>`).
- [ ] Checks: C, L and f must be ≥ 0, and Z must have Re ≥ 0. A missing C, L, Z or f is an unknown like any other: it gets test values, and dependent outputs report `DependsOn`.

### A3: solver
- [ ] Group the sources by exact frequency in Hz, so `50Hz` and `0.05kHz` count as the same frequency.
- [ ] For each group, switch the other sources off: a V source becomes a short (keeping its internal R), an I source is left open.
- [ ] Map each part to a branch:
  - ω = 0: C is open (no branch), L is `Short`, Z uses its real part.
  - ω > 0: Y_C = jωC, Y_L = 1/(jωL), Y_Z = 1/Z.
- [ ] Sources: an AC source becomes the phasor U·e^{jφ}, with the RMS value as its magnitude.
- [ ] Results:
  - `Solution.harmonics: Vec<Harmonic{frequency, nodes, elements}>`.
  - The existing top-level fields hold the totals; `ElementResult` gains `reactive` (Q), `apparent` (S) and `impedance`.
- [ ] Code that relies on real signs uses real power instead: the "turned" rule (line 238) and `magnitude` go through Re(U·I\*).
- [ ] Unknowns, `Relative` (a source without a value) and `without_source` work per harmonic.
- [ ] A circuit that has AC and a PowerLoad is an error; so is AC with a reverse request (reverse solving on AC comes in B4).

### A4: wire π-model
- [ ] When ω > 0 and `l_per_m`/`c_per_m` are set (`wire.rs`; they are parsed today but unused), `Model::lower` (~374) expands the wire: R + jωL in series, plus C/2 to ground at each end.
  - This needs internal nodes that are not reported.
  - Ground is the reference node. Without one, the C/2 branches are left out and a note says so.
- [ ] At DC the wire is unchanged.

### A5: interface (`electro/interface.rs`)
- [ ] `ElementRequest` gains `c`, `l`, `z`, `f` and `phase`. The new kind strings are `capacitor`, `inductor`, `impedance`, `acVoltageSource` and `acCurrentSource`; the AC kinds map to the sources with a frequency set.
- [ ] The response:
  - `CircuitResponse.harmonics`
  - `ValueResponse.phase` (LaTeX, in degrees)
  - `ElementResponse`: `reactive`, `apparent`, `impedance`
- [ ] Extract the polar branch of `LatexCalculator::present` (`eval/calculator.rs` ~925–975) into a helper that electro calls directly. Electronics mode keeps `imaginary_i` off, so the calculator path would not show the polar form.
- [ ] Input of Z: `3+4j Ω`, `3+4i Ω`, `5∠30° Ω`. Parse it with complex parse options for the `z` field only (`Settings::parse_options`).
- [ ] Engine texts `core.electro.*` in every file of `locales/`.
- [ ] The Kirchhoff interface (`kirchhoff/interface.rs`) refuses the new kinds.

### A6: engine tests
- [ ] Unit tests in `solve.rs`:
  - Kirchhoff's current law and the complex power balance (ΣS = 0) hold exactly for each harmonic.
  - At DC, C is open and L is a short.
- [ ] Golden cases in `tests/golden/electro.json`:
  - RC low-pass at f_c: |U_C| = U/√2 ∠ −45°
  - RL high-pass
  - series RLC at resonance: Z = R, and U_L = Q·U
  - parallel resonance
  - DC bias plus AC through a coupling capacitor: two harmonics and their RMS total
  - π-model cable against a hand calculation
  - Z given in rectangular and in polar form
  - error: PowerLoad next to an AC source
  - an AC source without f: results Unknown, with the frequency named

### A7: frontend
- [ ] `desktop/src/api.ts`: the new kinds and fields, `harmonics`, `phase`, Q, S and Z.
- [ ] `desktop/src/circuit/model.ts`:
  - `PREFIX` C, L, Z (the AC sources keep V and I)
  - `KIND_LABELS`, `LOCAL_TERMINALS`, `FIELDS`, `BODY`
  - `QUANTITIES`/`SHOWN` gain Q, S and Z
- [ ] `desktop/src/circuit/kit.tsx`:
  - Symbols: C (two plates), L (four bumps), Z (a box labelled Z), AC sources (a circle with a sine).
  - Inspector: the totals first, then a block for each frequency (f; U∠φ, I∠φ; P, Q, S; Z).
  - Canvas label: U∠φ when there is one frequency, otherwise the RMS total with the suffix "eff". The same goes for `plainValue`.
- [ ] Saved circuit files: raise `version`. Older files still load unchanged.
- [ ] `app.kind.*`, `app.field.*` and `app.result.*` keys in every locale file. Extend `model.test.ts`.

### A8: examples and docs
- [ ] `test/circuits/`: rc-lowpass, rlc-series, coupling-cap, ac-cable (`desktop/src-tauri/src/tests.rs` runs them).
- [ ] Spec `design/electronics-module.md`: §2 scope, §4.2 parts, §6 complex MNA and superposition, §10 step 6.
- [ ] A user docs page in `docs/docs/` on AC circuits, covering RMS and phase conventions; a changelog entry under `## [Unreleased]`.

## Stage B: frequency response

### B1: engine sweep
- [ ] `CircuitRequest.sweep`:
  - `{input: source id, output: Measure (node voltage, element U or element I), from, to, perDecade}`
  - `Measure` from `electro/reverse.rs` is reused.
- [ ] Each frequency is solved as a single source (the input source alone) in decimal complex arithmetic. The result is H(f) = output/input, given as magnitude in dB and phase in degrees.
- [ ] Characteristic points, found numerically and then shown exactly where a closed form exists (f_c = 1/(2πRC), f_0 = 1/(2π√(LC))):
  - the −3 dB cutoff frequencies
  - the resonance f_0
  - the quality factor Q and the bandwidth

### B2: Bode view
- [ ] A `BodePlot` component: magnitude and phase stacked, logarithmic f axis, cursor readout, the marks from B1. Use the tick logic from `components/FunctionPlot.tsx`, and pull it out into a shared module if needed.
- [ ] In the inspector, "Bode from here" on a probe or element; the input is the AC source, chosen in a select field when there is more than one. The plot opens below the editor.

### B3: phasor diagram
- [ ] A `PhasorDiagram` component (SVG, complex plane, arrows for the selected U and I, one frequency at a time). Write it independently of the circuit editor, so that the Complex mode can reuse it later (idea 26).

### B4: AC reverse solving
- [ ] `solve_for` on |U| or |I| targets, such as "C so that f_c = 1 kHz" or "U_C ≤ 5 V at 50 Hz". The target is on magnitudes; phase targets come later.

### B5: small additions from idea 24
- [ ] E12/E24/E96 nearest standard value next to R, C and L in the inspector, with its deviation in percent.

## Stage C: transient

### C1: parts and waveforms
- [ ] A `Switch` part with a state before and after t = 0 (open/closed) and an optional switching time t_s.
- [ ] Source waveforms: DC, a step (off before t = 0), sine (from A: f, phase, RMS → peak √2·U), square/pulse (period, duty cycle).

### C2: engine (`electro/transient.rs`, f64)
- [ ] Initial conditions:
  - Solve stage A at ω = 0 with the switches in their state before t = 0. This gives exact u_C(0) and i_L(0), which are converted to f64.
  - Sine sources do not fit this DC start and would need an AC steady state instead; until that exists, they start at t = 0 with the circuit at rest.
- [ ] Integration: companion models (trapezoidal; backward Euler for the first step after each switching event, which damps the ringing), on the same MNA stamping as A.
  - The step size Δt is chosen from the smallest τ and the highest f, at least 50 steps per τ or period, and can be overridden.
  - The run stops at t_end, which defaults to 5·τ_max or 5 periods.
- [ ] Output: time series for the probes the user selected.
- [ ] For first-order circuits, τ is reported exactly as a note (R·C or L/R, from A's exact values).
- [ ] PowerLoad: not allowed in C1 either. It could later be handled by Newton iteration at each step.

### C3: time view
- [ ] A time plot (sharing its axes with `BodePlot`), probe selection in the inspector, cursor readout, and marks for τ and for the steady-state value.

### C4: tests
- [ ] RC charging: u(τ) = U·(1 − 1/e) to 1e-6.
- [ ] RL switch-off current.
- [ ] Underdamped RLC compared with the analytical solution (frequency and decay).
- [ ] Energy balance: ½CU² + ½LI² + ∫P_R dt stays constant up to the integration error.

## Later (not planned in detail)
- Three-phase systems: star and delta, phase and line voltages, P/Q/S.
- Op-amp (ideal, then with gain and bandwidth).
- Transformer and coupled inductors.
- Diode and transistor: nonlinear, building on C's Newton path.
- The transfer function H(s) as an exact rational function, if `Value` can carry a symbolic variable s.

## Verification for each step (targeted, no full runs)
- `cargo test -p quantus-core --test electro` and `cargo test -p quantus-core electro::`
- `cargo test -p quantus-texts` (locales complete), and `cargo clippy -p quantus-core --all-targets`
- `cd desktop && npm run typecheck && npx vitest run src/circuit`
- The circuit-file test in `desktop/src-tauri/src/tests.rs`
- Manual check in `npm run dev`, for example: an RC low-pass at 50 Hz with R = 1/(2π·50·C) gives U_C = U/√2 ∠ −45°. Adding a DC source then shows two frequencies and the RMS total.
