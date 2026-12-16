# Test circuits

Circuit files for trying the electronics mode by hand: open one with *Load* in the parts column.
`the_test_circuits_solve_to_their_documented_values` in `desktop/src-tauri/src/tests.rs` solves
every file and checks the values below. The `kirchhoff-*` files are for the Kirchhoff mode, see
below. The voltage of a part is φ(a) − φ(b), its current flows
from `a` to `b`. A source therefore shows a negative current when it delivers power.

| File | What it tests | Expected |
|---|---|---|
| `divider.json` | Series resistors | 12 V over 1 kΩ + 2 kΩ: I = 4 mA, U(R1) = 4 V, U(R2) = 8 V |
| `parallel.json` | Parallel resistors | 10 V over 100 Ω ‖ 400 Ω: I(R1) = 0.1 A, I(R2) = 0.025 A, I(V1) = −0.125 A |
| `precision.json` | Significant digits, exact results | 10 V over 3 Ω: I = 3.333… A, P = 33.33… W; follows the precision and *exact roots* settings |
| `current-source.json` | Current source | 2 A into 5 Ω ‖ 20 Ω: U = 8 V, I(R1) = 1.6 A, I(R2) = 0.4 A |
| `potentiometer.json` | Loaded potentiometer | 10 V, 10 kΩ at 0.25, 10 kΩ load on the wiper: U(R1) = 120/19 V ≈ 6.31579 V |
| `two-sources.json` | Two sources, one inner node | 10 V and 5 V, R1 = 1 kΩ, R2 = R3 = 2 kΩ: φ = 6.25 V, I(R1) = 3.75 mA, I(R2) = 0.625 mA towards V2, I(R3) = 3.125 mA |
| `wheatstone.json` | Balanced bridge | 1 kΩ / 2 kΩ on both sides: I(R5) = 0 A, U(R1) = 3.333 V |
| `cable.json` | Copper wires, power load (Newton iteration) | 230 V, 2 × 100 m of 2.5 mm² copper, 2 kW: P(L1) = 2000 W, U(C1) ≈ 6.331 V, I ≈ 9.202 A |
| `relative.json` | Source without a value | 1 kΩ + 3 kΩ: U(R1) = 25 %, U(R2) = 75 %, currents per volt of the source |
| `target-divider.json` | Reverse solving: a target in the file | 12 V over 1 kΩ and R2, R2 blank and marked to solve for, target U(R2) = 9 V: R2 = 3 kΩ (`a_target_in_a_circuit_file_is_solved_for`) |
| `short-circuit.json` | Error message | A wire across the source: "short circuit" |

## AC circuits

Values are RMS, a phasor is shown as magnitude ∠ phase. A source that delivers power shows a
current at about 180° to its voltage.

| File | What it tests | Expected |
|---|---|---|
| `ac-rc-lowpass.json` | RC low-pass at its corner frequency | 10 V at 50 Hz, R1 = 1 kΩ, C1 = 1/(100000π) F (X_C = 1 kΩ): U(C1) = 7.07107 V ∠ −45°, I(C1) = 7.07107 mA ∠ 45°, P(R1) = 50 mW, Q(C1) = −50 mvar |
| `ac-rlc-series.json` | Series RLC at resonance | 10 V at 50 Hz, 10 Ω, 1/π H, 1/(10000π) F: I(V1) = 1 A ∠ 180°, U(L1) = 100 V ∠ 90°, U(C1) = 100 V ∠ −90°, Q(C1) = −100 var |
| `ac-coupling.json` | DC bias and a signal through a coupling capacitor: two frequencies, totals | 3 V DC plus 4 V at 1 kHz, C1 = 1 mF, R1 = 10 Ω: U(R1) is 0 V at 0 Hz and 3.99949 V ∠ 0.911814° at 1 kHz, U_eff(R1) = 3.99949 V, P(R1) = 1.59959 W, U_eff(C1) = 3.00068 V |
| `ac-cable.json` | Cable with L′ and C′ per metre (π-model) | 230 V at 50 Hz, 2 × 100 m of 2.5 mm² copper with 0.8 µH/m and 100 pF/m, 26.45 Ω: U(R1) = 218.626 V ∠ −0.103559°, P(R1) = 1.80708 kW, P(W2) = 47.0047 W |

## Kirchhoff mode

The circuits of the first table without a potentiometer, a power load or a cable also work in the Kirchhoff
mode and give the same values (`the_test_circuits_match_the_electronics_mode` in
`crates/quantus-core/tests/kirchhoff.rs`); `two-sources.json` and `wheatstone.json` show the most.
There the values follow the arrows instead of `a → b`: a resistor's along its current, a source's
as what it delivers, so a delivering source shows a positive current and power.
These are for what only the Kirchhoff mode has, and
`the_kirchhoff_test_circuits_solve_to_their_documented_values` in the same file checks them:

| File | What it tests | Expected |
|---|---|---|
| `kirchhoff-current-source.json` | A current source as a known branch current; the voltage across it is an unknown instead | 10 V with 2 Ω, 2 A into the junction, 4 Ω to the bottom: I(R1) = 1/3 A, I(R2) = 7/3 A, U(R2) = 28/3 V |
| `kirchhoff-crossing.json` | Wires that cross without a connection: loops from a spanning tree, with a note | 12 V across 4 Ω ‖ 12 Ω: I(R1) = 3 A, I(R2) = 1 A, I(V1) = 4 A |
| `kirchhoff-source-loop.json` | Two voltage sources in parallel: the equations contradict each other | Error, with the rules and the steps up to the contradiction |
| `kirchhoff-series-parallel.json` | Resistance between A and B, reduced by series and parallel merges alone | R1 … R8 = 1 Ω … 8 Ω: R_AB = 2430/799 Ω ≈ 3.0413 Ω, seven merges |
| `kirchhoff-bridge.json` | Resistance between A and B of a bridge: the node rule, or one star–delta conversion | R1 … R5 = 1 Ω … 5 Ω: R_AB = 61/21 Ω ≈ 2.90476 Ω with every setting of *Resistance between A and B* |
| `kirchhoff-two-conversions.json` | Resistance between A and B that needs more than one star–delta conversion | Seven resistors of 1 Ω: R_AB = 8/7 Ω ≈ 1.142857 Ω with every setting of *Resistance between A and B* |

The files were written by the editor's own `toFile` (`desktop/src/circuit.ts`), so the node
numbers in them match the positions. When the editor loads a file it works the nodes out again.
