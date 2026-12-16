---
sidebar_position: 1
title: Electronics
---

# Electronics

**Electronics** mode is a circuit calculator for DC circuits: resistor networks, voltage
dividers, voltage drop on a cable. With capacitors, inductors and AC sources it also solves
[AC circuits](ac-circuits.md). You draw the circuit, and every part shows its voltage and
current as you go. The values are exact until they are written; inputs are read as in
[Physics](../physics/index.md): `230V`, `2k\Omega`, `2.5mm^2`.

## Drawing the circuit

Switch to **Electronics** in the top bar. The page has the parts on the left, the canvas in the
middle; a click on a part opens its values beside it.

| Part | Fields | Example |
|---|---|---|
| **Voltage source** | Voltage, internal resistance (optional) | `230V`, `0.5\Omega` |
| **Current source** | Current, internal conductance (optional) | `2A`, `1mS` |
| **Resistor** | Resistance, or its rating: rated voltage and rated power | `10\Omega`; `230V`, `60W` |
| **Potentiometer** | Total resistance, position (0 to 1) | `10k\Omega`, `0.25` |
| **Power load** | Power | `500W` |
| **Wire** | Material, length, cross-section, temperature, or a fixed resistance; for AC also inductance and capacitance per metre | `100m`, `2mm^2`, `20°C` |
| **Ground** | none: the reference potential | |

A resistor given by its rating, the voltage and power on its rating plate, has
$R = U_N^2 / P_N$: a 230 V, 60 W lamp is $881{,}67\,\Omega$, and on 115 V it takes a quarter
of its power. Give the resistance or the rating, not both.

The AC parts (AC sources, capacitor, inductor, impedance) are in [AC circuits](ac-circuits.md).

A plain number is in the field's standard unit: `100` for a resistor is $100\,\Omega$, `230` for
a voltage source $230\,\mathrm{V}$ (Ω, V, A, S, W). A wire's fields
always need their unit.

Drag a part onto the canvas or click it in the list. Dragging from a terminal, or from a grid
point on a wire, draws a wire. Wires run only across and down: one drawn on a slant gets a corner, and one drawn
between two terminals turns halfway, with equal stubs at both ends (between a part lying and one
standing, it turns once). A wire leaves a terminal outward or sideways, never back through its own
part, and never runs along another wire (crossing one is fine): where the usual shape would, it
takes a way round, and where there is none it turns red and is not drawn. Two ideal wires that meet end
to end with nothing else there become one, and the wires on a part's terminals go with it when
you move or turn it. A part can be set with its terminals on the free ends of wires, which joins
them; it is not joined by being dragged across a wire: with a terminal in the middle or on the
corner of a wire, with both terminals on one wire, or where its wires would find no clear way, it
waits at its last free spot until they are clear again. <kbd>Space</kbd> or <kbd>R</kbd> rotates the selection, <kbd>Shift</kbd>+<kbd>R</kbd> turns a
resistor by 45° (its terminals then sit on the grid two steps across and two down from its
middle), and <kbd>Del</kbd> deletes it; dragging on empty canvas selects several parts.
<kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes a change and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> makes it again
(also ↶ and ↷ beside the zoom buttons); a drag or the typing in one field is one step.
<kbd>Ctrl</kbd>+<kbd>C</kbd> and <kbd>Ctrl</kbd>+<kbd>V</kbd> copy and paste the chosen parts,
<kbd>Ctrl</kbd>+<kbd>D</kbd> duplicates them, and the arrow keys move them by a grid step. *Keys*
under the parts lists every key; see [Keyboard shortcuts](../../reference/shortcuts.md#in-the-circuit-editors).

Two terminals are connected when they sit on the same grid point, or when one ends in the middle
of an ideal wire (a T-junction). The open dot at a terminal disappears once something is
connected there.

Scrolling zooms about the pointer; the canvas moves with the right or middle mouse button or
with <kbd>Shift</kbd> and scrolling. The buttons in the canvas's top left corner zoom out, back to
100 % and in, and **Fit** shows the whole circuit; on the canvas <kbd>+</kbd>, <kbd>-</kbd> and
<kbd>0</kbd> do the same, and so does <kbd>Home</kbd>; the editor shows the whole circuit when it
opens and after **Load**, too. The last of those buttons, ⤢,
lets the editor fill the window; ⤡ or <kbd>Esc</kbd> (when nothing is selected) goes back.

**Load** and **Save** under *File* read and write the circuit as a `.json` file. The Kirchhoff
mode uses the same files, see [Kirchhoff](../kirchhoff/index.md); the format is in
[Circuit files](circuit-files.md).

**SVG** and **PNG** under *Picture* save the circuit as a picture: the parts, wires, junctions,
the parts' names and the values the canvas shows (as plain text), black on white, without the
grid, the pins or the selection. The PNG is at twice the size.

## Ground

The voltages of the junctions are measured against ground. Without a **Ground** part, ground is
the negative terminal of the first voltage source, and a note under the canvas says so.

## Wires

A wire is ideal ($R = 0$) until its material, length and cross-section are all given; then its
resistance follows from them:

$$R = \rho_{20} \cdot \frac{l}{A} \cdot \bigl(1 + \alpha\,(\vartheta - 20\,^\circ\mathrm{C})\bigr)$$

| Material | $\rho$ at 20 °C in $\Omega\,\mathrm{mm^2/m}$ | $\alpha$ in 1/K |
|---|---|---|
| Copper | 0,0172 | 0,0039 |
| Aluminium | 0,0282 | 0,0039 |
| Silver | 0,0159 | 0,0038 |
| Gold | 0,0244 | 0,0034 |
| Iron | 0,1 | 0,0056 |
| Constantan | 0,49 | 0,00001 |
| Brass | 0,07 | 0,0015 |

Without a temperature, 20 °C is used and the wire says *at 20 °C*. **Resistance (fixed)** gives
the wire a resistance of its own instead. A cable is drawn as two wires, out and back: there is
no flag for the return conductor.

Ideal wires get no label on the canvas; their values show in the inspector.

## What the canvas shows

Each part has a label beside it with its name and its values. The buttons **U I P R** at the top
right choose which values are shown: voltage, current, power and resistance (voltage and current
to start with); **Q S Z** add the reactive and apparent power and the impedance of an
[AC circuit](ac-circuits.md). A click on a part opens its inspector beside it, which always shows all of them.

- Values get the unit prefix that fits: $4\,\mathrm{mA}$ instead of $0{,}004\,\mathrm{A}$,
  $2\,\mathrm{kW}$ instead of $2000\,\mathrm{W}$.
- Resistors, wires and power loads count voltage and current along the real current, so they
  are positive whichever way the part is drawn. A source counts from its `+` terminal through
  itself, so a source that delivers power shows a negative current and power.
- A power load also reports its resistance, $U/I$.
- A label with no room beside its part moves to the next free spot, with a dashed line to it.

The values follow the **Precision** and the output settings at once. The circuit is solved again
after every change.

## Example: voltage drop on a cable

`test/circuits/cable.json`: a 230 V source feeds a 2 kW load through 100 m of 2,5 mm² copper
out and 100 m back.

| Part | $U$ | $I$ | $R$ |
|---|---|---|---|
| Cable C1 | $6{,}33116\ldots\,\mathrm{V}$ | $9{,}20227\ldots\,\mathrm{A}$ | $688\,\mathrm{m\Omega}$ |
| Load L1 | $217{,}33767\ldots\,\mathrm{V}$ | $9{,}20227\ldots\,\mathrm{A}$ | $23{,}61783\ldots\,\Omega$ |
| Source V1 | $230\,\mathrm{V}$ | $-9{,}20227\ldots\,\mathrm{A}$ | |

The load takes exactly $2\,\mathrm{kW}$; each half of the cable loses $58{,}26\ldots\,\mathrm{W}$.
A power load makes the circuit non-linear, so it is solved iteratively (Newton's method) to the
set precision.

## Solving for a value

Instead of a value, you can give a part the result it should have, and leave the value to find
blank:

1. Open the inspector of the part whose voltage, current or power you know, choose it under
   **Target** and type the value to reach, such as `9V`.
2. Leave the value you want blank. If it is the only blank value in the circuit that can be
   solved for, that is the one; otherwise tick **Solve for this** under it.

The label on the canvas marks the target and the value found, and the inspector of the part
shows it with **Use value**, which writes it into the field and clears the target. A circuit has
one target: setting another clears the first. A voltage source's own $U$, a current source's own
$I$ and a power load's own $P$ are not offered as targets, since they are given.

`test/circuits/target-divider.json`: 12 V over 1 kΩ and a blank R2, with the target
$U = 9\,\mathrm{V}$ at R2, gives $R_2 = 3\,\mathrm{k\Omega}$.

Values that can be solved for are a resistance, a source's voltage or current, a power load's
power, a potentiometer's total resistance or position, a capacitance, an inductance, an AC
source's frequency, and a wire's resistance, length or cross-section. In an AC circuit a target is
met by the RMS magnitude.

## Values that cannot be found

Nothing is guessed. A value that cannot be worked out shows as **?**; hovering it gives the
reason, such as *the supply voltage is missing* or *depends on R1, R2*.

A circuit whose only source has no value is still solved **relative** to it: voltages as a share
of the source voltage, shown in amber. In `test/circuits/relative.json`, 1 kΩ and 3 kΩ in series
show $U = 25\,\%$ and $U = 75\,\%$, and the current as $250\,\mu\mathrm{S}$, per volt of the
source.

## What is refused

| Circuit | Message |
|---|---|
| A wire straight across a voltage source | *short circuit* |
| A part not connected to the rest | *Node … is not connected* |
| A negative value | *The value of R1 must not be negative.* |
| A power load larger than the source can deliver | *no solution: the load is too large* |

## Settings that matter here

- **Precision**: the significant digits of the values.
- **Exact as a root** and the other output settings: how the values are written.
- **Language**: the notes and the reasons.

See [Settings](../../reference/settings.md).

## See also

- [AC circuits](ac-circuits.md): capacitors, inductors, AC sources, several frequencies
- [Drawing with a pen](hand-drawing.md): parts, wires and values drawn and written by hand
- [Kirchhoff](../kirchhoff/index.md): the same kind of circuit worked out with the junction and loop rules
- [Units and quantities](../physics/index.md)
