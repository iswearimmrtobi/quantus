---
sidebar_position: 6.5
title: AC circuits
---

# AC circuits

[Electronics](electronics.md) also solves circuits with alternating current: give a source a
frequency, add capacitors, inductors or impedances, and every part shows its voltage and current
as a phasor, magnitude and phase. DC and AC sources can sit in the same circuit.

## The parts

They are in the parts list with the DC parts and are drawn and connected the same way.

| Part | Fields | Example |
|---|---|---|
| **AC voltage source** | Voltage (RMS), frequency, phase, internal resistance (optional) | `230V`, `50Hz`, `30°` |
| **AC current source** | Current (RMS), frequency, phase, internal conductance (optional) | `1A`, `1kHz`, `0°` |
| **Capacitor** | Capacitance | `10\mu F` |
| **Inductor** | Inductance | `10mH` |
| **Impedance** | Impedance, complex | `3+4j\,\Omega`, `5\angle 30°` |

A plain number is in the field's standard unit (F, H, Ω, Hz), and a plain phase in degrees. The
phase may be left empty; it is then 0°. An impedance takes `i` or `j` as the imaginary unit, in
rectangular form (`3+4j`) or polar (`5\angle 30°`); its real part must not be negative.

At 0 Hz, in a DC circuit or in the DC part of a mixed one, a capacitor is open, an inductor is a
short circuit and an impedance is its real part.

## RMS, phase and ∠

Voltages and currents are **RMS** values, as on a mains socket: `230V` is the 230 V of the mains,
whose peak is $\sqrt 2 \cdot 230\,\mathrm{V} \approx 325\,\mathrm{V}$. The results are RMS
values too.

A result is written as magnitude ∠ phase, the phase in degrees against the phase of the sources:
$U = 7{,}07107\,\mathrm{V} \angle -45^\circ$. The signs are those of the DC circuit: the voltage
of a part is measured from its first terminal to its second, its current flows the same way. A
source that delivers power therefore has a current at about 180° to its voltage.

With AC, each part has three powers:

| Value | Unit | Meaning |
|---|---|---|
| $P$, power | W | the real power, what the part turns into heat |
| $Q$, reactive power | var | what swings back and forth; positive in an inductor, negative in a capacitor |
| $S$, apparent power | VA | $\lvert U\rvert \cdot \lvert I\rvert$ |

Together they are $\underline S = U \cdot I^* = P + \mathrm j Q$. A passive part also shows its
**impedance** $Z = U/I$, with its phase: $1\,\mathrm{k\Omega} \angle -90^\circ$ for a capacitor
of $1\,\mathrm{k\Omega}$ reactance. The buttons **Q S Z** at the top right, beside **U I P R**, show these
on the labels; the inspector always shows them.

The voltages at the junctions carry their phase too.

### Example: RC low-pass

`test/circuits/ac-rc-lowpass.json`: 10 V at 50 Hz on 1 kΩ and $C = \frac{1}{100000\pi}\,\mathrm F$,
whose reactance at 50 Hz is exactly 1 kΩ, so the circuit is at its corner frequency.

| Part | $U$ | $I$ | $P$ | $Q$ |
|---|---|---|---|---|
| Resistor R1 | $7{,}07107\,\mathrm{V} \angle 45^\circ$ | $7{,}07107\,\mathrm{mA} \angle 45^\circ$ | $50\,\mathrm{mW}$ | $0\,\mathrm{var}$ |
| Capacitor C1 | $7{,}07107\,\mathrm{V} \angle -45^\circ$ | $7{,}07107\,\mathrm{mA} \angle 45^\circ$ | $0\,\mathrm{W}$ | $-50\,\mathrm{mvar}$ |

The output voltage is $U/\sqrt 2$ and lags the source by 45°. In
`test/circuits/ac-rlc-series.json` (10 Ω, $\frac 1\pi\,\mathrm H$, $\frac{1}{10000\pi}\,\mathrm F$
at 50 Hz) the series circuit is at resonance: 1 A flows, and the inductor and the capacitor each
carry 100 V, ten times the source voltage, at +90° and −90°.

## Several frequencies

Sources of different frequencies are solved one frequency at a time, with the other sources
switched off (a voltage source becomes its internal resistance, a current source its internal
conductance), and the results are added: superposition. A DC source counts as 0 Hz.

The inspector then shows a block per frequency, headed **DC** or **Frequency f = 50 Hz**, with
$U$, $I$, $P$ and $Q$ and their phases, and above them the **Total**:

- $U_\mathrm{rms} = \sqrt{\sum U_k^2}$ and $I_\mathrm{rms} = \sqrt{\sum I_k^2}$, the RMS value of
  the whole signal; it has no phase.
- $P = \sum P_k$ and $Q = \sum Q_k$.
- $S = U_\mathrm{rms} \cdot I_\mathrm{rms}$.

On the canvas a total voltage or current is written with *rms* after its symbol, $U_\mathrm{rms}$,
so it is not mistaken for a phasor (*eff* in German).

`test/circuits/ac-coupling.json`: a 3 V DC bias plus a 4 V signal at 1 kHz feed 10 Ω through a
1 mF coupling capacitor. The capacitor blocks the bias: the resistor gets 0 V at 0 Hz and
$3{,}99949\,\mathrm V \angle 0{,}911814^\circ$ at 1 kHz, the capacitor holds the 3 V.

## Cables: inductance and capacitance per metre

A wire has two more fields, **Inductance per metre** $L'$ and **Capacitance per metre** $C'$,
such as `0.8\mu H/m` and `100pF/m`. They need the wire's length and take effect only above 0 Hz.
The wire is then a π-model: its resistance $R$ and its inductance $L = L' \cdot l$ in series, and
half its capacitance $C = C' \cdot l$ from each end to ground.

$C'$ is therefore taken **against ground**, and the wire says so. A cable drawn as two wires, out
and back, gets the capacitance of each to ground, not the one between the two conductors.

`test/circuits/ac-cable.json`: 230 V at 50 Hz, 2 × 100 m of 2,5 mm² copper with
$0{,}8\,\mu\mathrm{H/m}$ and $100\,\mathrm{pF/m}$, and a 26,45 Ω load. The load gets
$218{,}626\,\mathrm V \angle -0{,}103559^\circ$ and $1{,}80708\,\mathrm{kW}$; each wire loses
$47{,}0047\,\mathrm W$.

## Bode plot

The inspector of a resistor, capacitor, inductor, impedance or wire in a circuit with an AC source
has a button **Bode plot** and a select **Output**: the voltage or the current of that part. The
plot opens in a panel under the circuit and shows the frequency response

$$H(f) = \frac{\text{output}}{U_\text{input}}$$

in two panels over a logarithmic frequency axis: the **Magnitude** $\lvert H\rvert$ in dB,
$20 \log_{10} \lvert H\rvert$, and the **Phase** φ in degrees. $H$ is in V/V for a voltage and in
A/V for a current, so a current's magnitude is in dB of 1 A/V.

- **From** and **To** set the range, 1 Hz to 1 MHz at first; they take a frequency with its unit
  (`10Hz`, `1MHz`) or a plain number in Hz.
- **Input** chooses the source when the circuit has more than one AC source. It drives the circuit
  alone at 1 V ∠ 0°; every other source is switched off as in [Several frequencies](#several-frequencies).
  The values, frequencies and phases of the sources therefore do not matter, but every other value
  must be given.
- Hovering reads $f$, $\lvert H\rvert$ and φ off the curve.
- The plot follows every change to the circuit and closes when its part or the last AC source is
  removed. It is not saved with the circuit.

### Marks

Vertical lines mark special frequencies, each labelled with $f$, $\lvert H\rvert$ and φ:

| Mark | Where |
|---|---|
| **Cutoff frequency** | $\lvert H\rvert$ crosses its maximum over the range minus 3,0103 dB ($10 \log_{10} 2$, half the power) |
| **Resonant frequency** $f_0$ | a peak of $\lvert H\rvert$ inside the range, or the phase crossing 0° between two cutoffs |

With one resonance and a cutoff on each side of it, the footer adds the **Bandwidth**
$B = f_\text{hi} - f_\text{lo}$ and the **Quality factor** $Q = f_0 / B$.

The cutoff level is taken from the maximum *within the range*. For a low-pass the range should
therefore start well below its corner, where $\lvert H\rvert$ has reached its pass-band value.

Examples, at a precision of 5:

| Circuit | Output | Marks |
|---|---|---|
| RC low-pass, 1 kΩ and 100 nF | $U_C$ | cutoff 1,5915 kHz, −3,0103 dB, −45° |
| RL high-pass, 1 kΩ and 10 mH | $U_L$ | cutoff 15,915 kHz, +45° |
| Series RLC, 10 mH, 100 nF, 100 Ω | $I$ | cutoffs 4,2997 kHz and 5,8912 kHz, resonance 5,0329 kHz at −40 dB, $Q = 3{,}1623$, $B = 1{,}5915\,\mathrm{kHz}$ |

The curve is computed in floating point at 50 points per decade. Each mark is found on that curve
and then solved again exactly, as a circuit is, so its values have the calculator's precision.

The plot is refused for a circuit with a power load, an input that is not an AC source, or a missing
value, with a message in the panel.

## Phasor diagram

In a circuit with exactly one AC frequency, the inspector of a part draws its voltage and current
on the complex plane, under its results.

The button **Phasor diagram** in the parts column opens a diagram of the voltages of every part,
or of the chosen parts when two or more are chosen. Voltages and currents each have their own
colour, arrowhead (filled for $U$, open for $I$) and scale; the legend gives a division of each,
such as *Voltage: 2 V per division*.

**Head to tail** puts the voltages of the parts one after the other in drawing order, while the
sources stay at the origin. Around a mesh the chain then ends on the tip of the source's voltage,
so a rule such as $U_R + U_L + U_C = U$ can be seen. Values that are unknown, relative or 0 are
left out.

The diagram uses the results of the circuit, so it shows what the inspector shows. With several
frequencies there is no single phasor per part, and the button is not offered.

## Standard values

The inspector of a resistor, capacitor or inductor with a given value shows the nearest
**Standard value** of an E series, and how far it is off:

> Standard value [E24 ▾] 4,7 kΩ (−2,1 %)

for 4,8 kΩ. The select in the row chooses E12, E24 or E96; it applies to every part and is not
saved. Nearness is by ratio, as the series are spaced: between two neighbours $a$ and $b$ the
boundary is $\sqrt{a b}$, so 9,9 Ω gives 10 Ω and 0,97 µF gives 1 µF in E12. The deviation is
standard value / value − 1.

## Reverse solving

Reverse solving, through the [interface](../contributing/api.md#reverse-solving), works with AC
sources too, and can also look for a **capacitance**, an **inductance** or the **frequency** of an
AC source. A voltage or current target is met by its RMS magnitude, since the phase is relative;
with several frequencies by the total. A relative drop adds the phasors of its parts first and
divides by $\lvert U\rvert$ of the source. The app has no input for reverse solving yet.

## What is refused

| Circuit | Message |
|---|---|
| A power load next to an AC source | *A constant-power load cannot be combined with an AC source.* Superposition needs a linear circuit; use a resistor. |
| An AC source without a frequency | every value **?**, *the frequency of V1 is missing* |
| An impedance with a negative real part | *The real part of the impedance of Z1 must not be negative.* |
| An AC part in the [Kirchhoff](kirchhoff/index.md) mode | *… can't be used in the Kirchhoff mode: it solves DC circuits, without capacitors, inductors, impedances or AC sources.* |

The Kirchhoff mode's parts list has no AC parts; a file with them opens there with the message
above.

## Precision

DC circuits are solved exactly. Above 0 Hz the solve runs on decimals with eight digits more than
the **Precision**, so a value that is 0 in theory, such as $P$ of a capacitor, comes out as 0 at
the shown precision, and the phase of a value too small to show is left out.

## See also

- [Electronics](electronics.md): drawing a circuit, wires, ground
- [Circuit files](circuit-files.md): the fields of the AC parts in a file
- [Complex numbers](imaginary.md)
