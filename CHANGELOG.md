# Changelog

All notable changes to Quantus. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Core: a linear equation with one unknown is solved line by line: `2x + 4 = 10`, `2x = 6`,
  `x = 3`, with brackets, number fractions and the unknown on both sides. Detailed writes each
  move out.
- Core: a quadratic equation has its lines too: the root on both sides, the factored form, or
  the pq or abc formula with the numbers put in.
- Core: the equation check answers `cannotTell` where it can't work an equation out (roots,
  logarithms, `\sin`), instead of calling it wrong.
- Core: the equation check compares lists of solutions (`x = \pm 3`) with an equation's, and
  confirms what the algebra simplifies to the same, such as `a^m a^n` and `a^{m+n}`.
- Core: `api::rearrange` solves an equation with several letters for one of them, line by line.
- Core: `api::other_forms` takes out a common factor and splits a logarithm.
- Core: siunitx's unit macros are read: `\qty{9.81}{\metre\per\second\squared}`.
- Core: linear inequalities are solved line by line, and the check compares solution sets.
- Core: equations with `x` in a denominator or under one square root have their lines.
- Core: `api::rearrange` solves two linear equations by elimination.
- Core: the check confirms the pq and abc formulas with letters, and lines about a function
  (`f(x) = x^3`, `f'(x) = 3x^2`).
- Core: `expression` reads the small expression dialect of lessons written as data (Quantus
  Learning): numbers, names and fields (`material.rho`), `+ - * / ^`, comparisons, `and`, `or`,
  `not`, `sqrt abs min max round floor ceil log exp sin cos sum count`, and words compared with
  `==` and `!=`; nothing else. It names the values an expression reads and, given them, works it
  out exactly (`12 / 10.5` is `8/7`), with errors that point at their place.

## [0.3.0] - 2026-12-16

Quantus 0.3.0 brings AC circuits to Electronics (phasors, Bode plots, phasor diagrams, targets and
standard values), circuits drawn and labelled with a pen, a new Logic mode for combinational logic
with KV diagrams, minimal forms and a live circuit editor, word sizes, shifts and IEEE 754 in
Basis-N, piecewise functions, function families and several functions in Analysis, a shared
circuit editor with undo, copy and paste, 25 more themes with a setting to follow the system, an
Android build, and apps and games on the handheld.

### Added

#### Electronics and Kirchhoff

- Electronics: AC circuits. New parts: AC voltage and current sources (RMS value, frequency,
  phase), capacitor, inductor and impedance (`3+4j`, `5\angle 30°`); a wire takes inductance and
  capacitance per metre (π-model, C′ against ground). Voltages and currents show as magnitude ∠
  phase, and parts get reactive and apparent power and their impedance (**Q S Z**). Sources of
  several frequencies, DC among them, are solved by superposition: the inspector shows a block per
  frequency and the RMS totals (`U_rms`). A power load next to an AC source and AC parts in the
  Kirchhoff mode are refused with a message. A new power load is now named `PL1` instead of `L1`,
  which is the inductor's; old files keep their names. See the new guide *AC circuits* and the
  example files `test/circuits/ac-*.json`.
- Electronics: a Bode plot. The inspector of a resistor, capacitor, inductor, impedance or wire in
  a circuit with an AC source opens the frequency response of its voltage or current: |H| in dB
  and φ in degrees over a logarithmic frequency axis, from 1 Hz to 1 MHz or a range typed. Cutoff
  and resonant frequencies are marked with their values, and the quality factor and bandwidth of a
  resonance are given; hovering reads f, |H| and φ off the curve.
- Electronics: phasor diagrams. In a circuit with one AC frequency, the inspector of a part draws
  its voltage and current on the complex plane, and the button *Phasor diagram* opens the voltages
  of every part (or of the chosen ones, when several are chosen) in one diagram. Voltages and
  currents each have their own colour, arrowhead and scale; *Head to tail* puts the voltages of the
  parts one after the other, so that around a mesh they end on the source voltage.
- Electronics: standard values. The inspector of a resistor, capacitor or inductor with a given
  value shows the nearest value of the E12, E24 or E96 series and how far it is off, e.g.
  4,7 kΩ (−2,1 %) for 4,8 kΩ in E24; the series is chosen in the row. Nearness is by ratio, as the
  series are spaced.
- Core: reverse solving works in AC circuits and can look for a capacitance, an inductance or the
  frequency of an AC source (`capacitance`, `inductance`, `frequency`). A voltage or current target
  is met by its RMS magnitude, the total over all frequencies when there are several; a relative
  drop adds the phasors of its parts first.
- Electronics: targets. The inspector of a part sets a target for its U, I or P (`U = 9 V` at a
  resistor), and a blank value elsewhere in the circuit is solved for so that it is met; with
  several blank values, *Solve for this* marks the one to find. The canvas marks the target and the
  value found, and *Use value* writes it into its field and clears the target. A circuit has one
  target: setting one clears the others. Example: `test/circuits/target-divider.json`.
- Electronics, Kirchhoff: the values typed into a part show in its label on the canvas, before
  its results (`U = 12 V`, `R_i = 0,5 Ω`), and in SVG and PNG pictures. The switch *Given* over the
  canvas hides them.
- Core: a resistor can be given by its rating, the voltage and power on its rating plate, instead
  of its resistance: `R = U_N² / P_N`, so its power follows the voltage it really gets.
- Circuit editor: a resistor's inspector takes its rated voltage and power instead of its resistance.
- Circuit editor: the labels a frame may have can be given as a list; its inspector then offers
  them to choose from instead of a text field, and a new frame waits for one to be chosen, its
  label "?" until then so that it can be clicked.
- Circuit editor: a part's name can be changed in its inspector; a name another part has, or one
  that is not letters and digits, is marked and not taken. Its frames follow the new name.
- Kirchhoff: with the terminals A and B placed on a circuit with sources, the answer is its
  equivalent source between them: the open-circuit voltage $U_0$, the internal resistance $R_i$
  with every source set to zero, and the short-circuit current $I_k$ (Thévenin and Norton).
- Kirchhoff: a wire with a resistance (its material, length, cross-section and temperature, or a
  resistance given) is a line resistor of the circuit, written $R_{\mathrm{W1}}$; before, only
  ideal wires were taken.
- Desktop, Electronics and Kirchhoff: *Picture* under the palette saves the circuit as an SVG or
  PNG file, as Logic does: the parts, wires, junctions, the parts' names and the values shown on
  the canvas, black on white without the grid. Kirchhoff's arrows and marks are left out.
- Core: `compare_circuits` tells whether a drawing is the circuit a reference describes, however it
  is laid out: parts matched by kind and value, wires as nodes, parts in series in any order. It
  answers with the pairing of the parts, or the first difference: a part missing, one too many,
  one with another value, or a part connected elsewhere. Points of the reference are found in the
  drawing on the node they belong to. A part of the reference can be open, for a value the task
  does not give: drawn with any value of the learner's own working, or none, it is right.
- Core: `check_equation` tells whether a typed equation is one of the equations that hold, whatever
  the order of its terms, their side, a common factor or the quantity it is solved for, with
  definitions (`U_{R1} = R_{1} I_{1}`) and known values standing in; otherwise it names the term
  with the wrong sign, the term too many or the one missing.

#### Drawing with a pen, and touch

- Electronics, Kirchhoff: draw with a pen. A pen draws ink anywhere on the canvas; a tap chooses a
  part, and held still for a moment it moves the part, draws a wire from a pin or a selection
  rectangle; a loop drawn around parts chooses them, and the eraser end deletes what it touches
  (one undo brings it all back); scribbling back and forth over a part, a wire or a note deletes
  it. Only a pen draws, never the mouse or a finger; on Linux, where
  the webview passes a pen on as a mouse, the app asks the system which tool it is. A pen that
  bounces as it lifts makes no tap and no dot.
  Touches are ignored while the pen is near, so the hand may rest on the screen. Ink is kept as
  notes in the file: half a second after the pen lifts (or at once when the mouse or the keys
  edit, or the file is saved), the strokes drawn close together become one note, all of them one
  step of the history; until then `Ctrl+Z` takes back the last stroke.
- Electronics, Kirchhoff: drawn parts and wires are recognised. Resistors (box or zigzag),
  potentiometers, capacitors, inductors, batteries, voltage, current and AC sources, grounds,
  terminals, power loads and impedances become parts on the grid, turned as drawn and set onto the
  pins near them; a part drawn across a wire is set into it, and its leads drawn on, and lines
  from it to other parts, become wires. Drawn lines become wires; a dot on a crossing joins the
  two wires. What is not read, and a part with no room or a third terminal (with a message), stays
  a note. A pen loop chooses parts only when one lies wholly inside it.
  Strokes drawn on within moments of a read and close to it are read again together with it, so a
  part's lead drawn first and read as a wire becomes the part's lead once its body is drawn.
- Electronics, Kirchhoff: drawing into a part changes it. A resistor filled in becomes an inductor,
  with an arrow a potentiometer, with a Z an impedance, with a P a power load; a circle drawn with
  two leads and nothing in it is an unfinished source, and +/−, ~ or an arrow drawn into it make it
  a voltage, AC voltage or current source (an AC source with an arrow beside it, or a current source
  with a ~, an AC current source). The part stays in its place, its wires joined. While a source is
  unfinished the circuit is not worked out, and a message says what to draw. A part read is
  settled: what is drawn next is read against it, not again with it. A line that meets no part and
  no wire stays a note, as a wire starts at one. A build from before refuses a file holding an
  unfinished source.
  The ink read stays on the canvas for a moment over what it became, fading out. A part the mode
  does not have (a capacitor in Kirchhoff, or a resistor filled in there) stays a note, and a
  message names it.
  Drawn wires are tidied: a lead drawn on into a part ends at its pin, a wire drawn through a part
  is cut at its pins, and small steps where a wire meets a pin a grid line off are straightened.
  Drawn ink is not read while the pen is down, and waits longer while the pen hovers over the
  drawing, so a part drawn slowly or with a pause is no longer read half-drawn. Wires drawn with a
  label beside them, and long wires with a turn at an end, are read as wires instead of kept as
  a note. A part drawn a little off the line of its leads is placed on that line, so the wires
  drawn on from it meet its pins. A wire or lead drawn to a part's free pin and stopping a little
  short of it, also one drawn before the part, is taken on to the pin. Strokes drawn a little
  farther apart are read together, so a lead drawn apart from its part belongs to it.
- Electronics, Kirchhoff: write values, targets and names next to parts. A label written with the
  pen beside a part is read as a whole: `U = 12V` beside a source sets its U, `R = 4,7kΩ` beside a
  resistor its R, `R_i = 0,5Ω` a source's internal resistance, `f = 50Hz` and `φ = −30°` an AC
  source's frequency and phase, `Z = 3+4j` or `5∠30°` an impedance; a value alone (`12V`) goes to
  the field of its unit. A result written at a part (`U = 5V` at a resistor) becomes the circuit's
  target, `R = ?` marks the value to solve for, and `I = ?` shows that result; Kirchhoff has no
  targets and keeps such a label as a note, saying so. `R_3` alone names the part R3, its frames
  following; `R_2 = 1kΩ` or `U_R2 = 3V` go to R2 wherever they are written, and `R_5 = 1kΩ` beside a
  resistor that is not R5 yet names it so. The units V, A, W, Ω, F, H, Hz with the prefixes p to G
  (µ also as u), °, % and a decimal comma or point are read. A label reaches its part from three grid
  steps, or from one and a half of its height where that is more (big handwriting, or written zoomed
  out). A label that means no part near it, or two parts as near, stays a note with "Which part?". A
  part drawn and its label written right after it are told apart, and the letter in a box (Z or P)
  is read as a letter. Recognition is our own, offline, from the glyphs of the stroke corpus;
  writing like the corpus' writers reads best for now.
- Electronics, Kirchhoff: written labels are read by what makes sense at the part beside them. A
  unit has to fit its name (no `U = 10A`, no `R = 10µF` beside a capacitor), a letter no part takes,
  an index that names no part and a value far outside what is written (`8MH`, `2GV`) lose to the
  readings that make sense, and `070Ω`, `R = −1Ω` or a bare `660,12` are never read. Labels beside
  their part read exactly 73 % of the time, up from 59 %.
- Electronics, Kirchhoff: ink notes. A circuit file may hold notes of pen strokes (kind `ink`),
  drawn in a muted colour on the canvas and in SVG and PNG pictures and left out of the solving;
  they are chosen, moved, turned, copied and deleted like parts. A build from before refuses such
  a file as an unknown kind of part.
- Circuit and logic editors: pan with one finger, pinch to zoom. One finger on empty canvas moves
  it, and held still for a moment it draws a selection rectangle; on a part it works as the mouse
  does. A part held still and let go without moving is chosen but its inspector stays closed (with
  the mouse too). Two fingers pan and zoom about their midpoint, read-only drawings included (not those fitted
  to a page).

#### Circuit editors

- Desktop, circuit editors: wires with corners. A wire drawn between two terminals or pins turns
  halfway, with equal stubs at both ends, or between a sideways and an upright one once, as an L; one drawn into the open is one wire with a corner instead
  of two. The wires on a part's terminals follow it when it is moved, nudged or turned, and two
  wires that meet end to end with nothing else there become one (in Electronics only ideal
  wires). Circuit files keep the corners as `bends`. A part moved, nudged or turned with a pin onto
  the end of a wire is joined to it, so it can be set between the open ends of two wires; with a
  pin in the middle or on a corner of a wire it did not touch, or both pins on one wire, it stays
  where it was, so that it is not joined to a wire it is only dragged across.
- Desktop, circuit editors: component frames. **Frame around selection** in the palette draws a
  dashed, rounded frame around the chosen parts that together model one real thing, such as a
  battery's source and inner resistance; its terminals A, B, … are where wires leave it. A click on
  its label opens its values: the label, the terminals' names, and *closed*, which shows it as a box
  with its terminals only. Frames follow their parts, may hold one another but never cross, show in
  the exported pictures and are kept in circuit files as `frames`.
- Desktop, circuit editors (Electronics, Kirchhoff, Logic): undo and redo, with Ctrl+Z and
  Ctrl+Shift+Z (or Ctrl+Y) on the canvas or ↶ and ↷ beside the zoom buttons. A drag, the typing in
  one field of a part's values and a burst of arrow keys are one step each; loading a file or
  drawing a circuit anew starts afresh.
- Desktop, circuit editors: Ctrl+C copies the chosen parts, Ctrl+V pastes them a little further
  off each time and chooses them, Ctrl+D duplicates them. Pasted parts get fresh IDs; a pasted
  Logic switch or lamp keeps its name only if it is free. Parts go only into an editor that offers
  them (no ground into Kirchhoff, no third terminal).
- Desktop, circuit editors: the arrow keys move the chosen parts by a grid step, with Shift by five.
- Desktop, circuit editors: wires keep two rules. A wire leaves a pin outward or sideways, never
  back through its own part, and comes into a pin the same way; and it never runs along another
  wire, though it may cross one or meet it at a point. A wire drawn by hand, or laid anew when its
  parts move, nudge or turn, takes another way where the usual shape would break a rule: the other
  L, a shifted middle, or a way round. Where there is none, the wire being drawn turns red and is
  not drawn ("No clear way for the wire"), and a part moved or turned waits where it was. A wire
  end pulled along another wire waits too. Wires drawn with the pen keep the first rule.
- Desktop, circuit editors: unit names and Greek letters written as words become their symbols.
  In a part's value fields `10Ohm`, `4.7kOhm` and `\Omega` turn into Ω as they are typed, `10uF`
  into 10 µF, `30deg` into 30° and `pi`, `phi`, `omega`, … into π, φ, ω. On the canvas and in
  the exported pictures, values typed before are shown the same way.
- Circuit editor, embedded: "fitted until zoomed" (`follow`): the drawing is shown whole again
  whenever it, its labels or the canvas change, until the user zooms or moves it; "Fit" follows
  again.

#### Logic

- **Logic** mode (Logik) for combinational digital logic, up to 8 inputs. An output's function
  comes from a typed line (`f = A \land B \lor C`, `AB + \overline{C}`, `A \oplus B`, every
  common notation, or a minterm list `\sum m(3, 5, 6, 7) + d(…)`, `\prod M(…)`; keys above the
  lines for ∧ ∨ ¬ ⊕ ( ) and Σm), from a truth
  table (cells cycled 0, 1, – by click or keys) or from a drawn circuit; the view edited last is
  its source and the others follow. Each output gets its truth table, the canonical DNF and KNF,
  all minimal DNFs and KNFs (exact, by Quine–McCluskey and Petrick, a choice when there are
  several), the KV diagram for 2 to 6 inputs laid out and labelled as in German textbooks (the inputs
  taking turns along the columns and rows: 0 1 5 4 / 2 3 7 6 / 10 11 15 14 / 8 9 13 12) and the blocks
  in colour and the chosen minimal form under it, and a **Gates** card with the function as AND–OR, OR–AND, NAND, NAND from 2-input
  gates, NOR or NOR from 2-input gates (the 2-input forms where they differ), the NAND and NOR
  forms also gate by gate from a typed expression or circuit, each with gates, gate inputs and
  levels, a picture of the circuit (simulated in the table's current row) and **Open in editor**, both of every output in one circuit when
  there are several. A NAND or NOR form is shown gate by gate (`G_1 = \overline{A \land B}`, …,
  `f = G_4`), or as one formula. The results fill three cards: the
  expression beside the canonical forms, the minimal DNF beside the minimal KNF, and the Gates
  card. Every result has its working at the four step
  levels, in English and German, and Copies as LaTeX; the truth table and KV diagram copy as a
  `tabular`. **Draw my blocks** checks your own KV blocks: size, shape, 0s inside, blocks that
  could grow or are not needed, and whether they give a minimal form.
- The Logic mode's circuit editor, a tab beside the table and KV diagram: input switches, output
  lamps, constants, NOT, buffer and AND, OR, NAND, NOR, XOR, XNOR with 2 to 8 inputs, in IEC 60617
  or ANSI symbols. An open pin, two drivers on a net or a feedback loop marks the parts red. The
  circuit is live: clicking a switch colours each wire by its value and lights the lamps, with the
  matching row of the table and cell of the KV diagram highlighted. **Draw from** the minimal DNF,
  the minimal KNF, NAND only, 2-input NAND only, NOR only or 2-input NOR only, for all outputs in
  one circuit (identical gates shared) or, picked by the output tabs over the editor, for one, in a
  bar above the canvas and in the middle of an empty one, lays the circuit out on the grid, its
  input buses in the order that makes the fewest wires cross; **Arrange** lays a drawn one out
  afresh. A drawn circuit that no longer fits the function is marked *out of date* with the rows
  that differ. A bar under the canvas shows the gates, the levels, the delay in $t_{pd}$ or as a
  time, and the critical path, marked dashed in red in the circuit at a click. The circuit saves as
  SVG and PNG, the scene as a `.quantus-logic.json` file, and the write-up (Ctrl+G) takes each
  output's KV diagram, minimal forms and NAND and NOR forms. A click on a switch flips it; a double
  click opens its values.
- Logic mode, several outputs are also minimised together (a card *All outputs, minimised
  together*): tagged Quine–McCluskey and one prime implicant chart over every output's 1s (0s for
  the KNF) find the fewest distinct terms, then literals, then inputs to the ORs, with every
  joint minimal solution to pick from and the cost of each output alone beside it; shared terms
  are marked. Drawing all outputs from the minimal DNF, KNF, NAND or NOR form builds them from the
  joint forms, so they share their terms. The response has `joint`, the scene `jointChosen` and
  `jointChosenKnf`.
- Settings for the Logic mode: the notation ($A \land \lnot B$ or $A \cdot \overline{B}$), the
  gate symbols (IEC or ANSI), and 0s shown or left empty in the table and KV diagram.
- Logic: the implication $a \rightarrow b$ (also `\Rightarrow`, `\to`, →), read as $\lnot a \lor b$,
  binding loosest of all.
- Logic, core: an expression drawn as a circuit gate by gate as it is written, not simplified
  (the task `drawExpression`).
- Logic, core: checks of what a learner writes, for tasks set by others: an expression or a
  minterm or maxterm list in the form asked (DNF, KNF, canonical, minimal, NAND-only, NOR-only)
  with its cost in gates, gate inputs, inverters and levels (minimal forms carry it too); a set
  of implicants, prime implicants, essential ones or a cover; and a Quine–McCluskey table, round
  by round. An expression written with an implication arrow is in no form but "any".
- Logic, core: Tison's method (the task `tison`): the prime implicants of an output from its typed
  DNF, or its canonical DNF, by consensus, one round per variable, with the working.

#### Basis-N

- Basis-N computes in a word of 8, 16, 32 or 64 bits, signed or unsigned (settings `wordSize`
  and `signed`; the default stays 32 bit, signed). A literal must fit the word: `-128` and `FF`
  can be typed in 8 bit (`FF` is −1 when signed), `1FF` is the error *'1FF' does not fit 8 bits.*
  Division is signed or unsigned by the setting.
- Basis-N shifts and rotates: `x << n` and `x >> n` (also `\ll`, `\gg`; `>>` is arithmetic when
  signed, logical when unsigned, as in C), and the functions `shl`, `shr`, `sar`, `rol`, `ror`
  as `(x, n)` or `(x; n)`. `<<` and `>>` bind below `+ -` and above `and`; a shift by the width
  or more leaves 0 (all sign bits for `sar`), a rotation turns by `n mod width`.
- A Basis-N response carries `bits` (`width`, `signed`, and the pattern as `'0'`/`'1'`, most
  significant first) for a bit view, and a form `bits` with the pattern in groups of four
  (`\mathtt{0000\,1111}`) to copy.
- Desktop, Basis-N: next to DEC/HEX/BIN/OCT the word size (8, 16, 32, 64) and signed or unsigned;
  keys for `<<`, `>>`, `shl`, `shr`, `sar`, `rol`, `ror`; under the result its bits in groups of
  four with the index under each group (64 bits in two rows), the sign bit marked. A click on a bit
  (or Space on it) flips it: the flipped value, in the set base, becomes a new calculation in the
  history after the one it came from, and a smaller word size cuts it to its low bits, with a note.
  The 1s stand out in the accent colour and bold.
- Handheld, Basis-N: OPTN sets the word size (8, 16, 32, 64 Bit) and signed or unsigned, and
  has a group Schieben/Rotieren (`<<`, `>>`, `shl`, `shr`, `sar`, `rol`, `ror`). The top bar shows
  the word with the base: `Hex 16u`, `Dec 32s`. S⇔D goes from the result in the set base to the
  other bases (with their prefix, `\mathrm{h}FE`, so the result pastes back as the same number)
  and to the bits of the word in groups of four, the sign bit in the accent.
- Basis-N reads IEEE 754: `f32(x)` and `f64(x)` give the pattern of a decimal number (typed as
  a decimal in any base: `f32(0{,}1)` is `3DCCCCCD`), rounded to the nearest float, in a word of
  at least 32 or 64 bits. At 32 and 64 bits the response's `bits` carry `ieee`: sign, exponent
  and mantissa bits, the exponent, the class (normal, subnormal, zero, infinity, NaN), the
  float's exact value (`0{,}100000001490116119384765625`) and, after `f32(…)`, the rounding
  error. Any pattern can be read so: `h3F800000` is 1.
- Desktop, Basis-N: at 32 and 64 bits the bit panel has a tab IEEE 754 that colours sign,
  exponent and mantissa and lists them with the exponent, the kind of number, the exact value
  and, after `f32(…)`/`f64(…)`, the typed number and the rounding error. Keys `f32(` and `f64(`.
- Handheld, Basis-N: OPTN has `f32()` and `f64()` (group IEEE 754), and at 32 and 64 bits S⇔D
  ends on a page that reads the word as a float: sign, exponent and mantissa bits in three
  colours, their values, and the exact value cut after the digits set.
- Core: Basis-N for a first course (`base_n_task`): a whole number written in, read from or
  converted between any bases from 2 to 36, in a word of any width from 1 to 64 bit, with the
  working (repeated division, digit times place value, bits grouped between 2, 8 and 16). A word
  is unsigned, sign and magnitude, ones' or two's complement: written and read with the steps,
  its range and its zeros (two in sign and magnitude and in ones' complement). Two words are added
  or subtracted column by column, with the carry or borrow row, the flag c (carry or borrow out)
  and the flag v (two's complement overflow) as data. The Gray code and BCD are encoded and
  decoded with the steps; a BCD group above 1001 is named as a pseudo-tetrad.

#### Analysis

- Analysis: a given domain. Write it after the function (`f(x) = x^2, \ x \in [-1, 2]`,
  `0 \le x < 3`, `\text{für } x > 1`, `D = [0, 3]`) or into the new **D =** field below the
  input. Every section keeps to it: the domain is the function's own one cut down to the given
  set, closed ends are boundary extrema, open ends get their limits, and the graph stops there
  with a filled dot at an end that belongs to the domain and a hollow one where it does not. The
  tangent, area and table tasks use it too.
- Analysis: piecewise functions, typed as cases (`\begin{cases} x^2 & x \le 1 \\ 2x - 1 & x > 1
  \end{cases}`, with `\text{otherwise}` / `\text{sonst}` for the rest). Each piece is sketched on
  its part of the domain and the sections put the pieces' working one after the other; the
  derivatives come as cases, monotonicity and curvature as one table, symmetry is compared at
  sample points, and the global extrema cover all pieces. The graph is drawn piece by piece.
- Analysis: a section *Continuity at the joins* for piecewise functions: f at the join, both
  one-sided limits and, where f is continuous, both one-sided slopes, ending in "continuous and
  differentiable", "kink", "jump" or "pole". A join where f is lower (higher) on both sides is a
  maximum (minimum).
- Analysis: the antiderivative of a piecewise function, piece by piece. Where f is continuous at
  every join, the constants are chosen so F joins up, each worked out at its join
  (`C_2 = F_1(1) + C_1 - F_2(1)`); otherwise each piece keeps a constant of its own.
- Analysis: tangent, area and value table for piecewise functions. Each takes the piece that
  holds x; a tangent at a join needs both pieces to meet with the same slope, and the area is
  split where the pieces meet, each part integrated with its own piece.
- Analysis: a curve through points. Typing points (`(0, 0), (1, 1), (2, 0)`) builds a natural
  cubic spline, a spline with given end slopes, or the interpolating polynomial, with the
  conditions, the exactly solved linear system and the pieces as working, and sketches it as a
  piecewise function with the points in the graph.
- Desktop, Analysis: several functions. **+ Function** adds more fields, named g, h, … or by
  their own prefix; the functions may use each other, also differentiated (`g(x) = f(x - 1) + 2`,
  `h(x) = f'(x)`), resolved in the engine before anything else. **Sketch** swaps a function into
  the main field.
- Desktop, Analysis: the other functions are drawn in the graph in their own colours, with a
  legend; two boxes above the graph draw f′ and f″ of the sketched function as well.
- Analysis: intersections of two functions (tab *Intersections*): f(x) = g(x) brought to one
  side and solved like a zero, piece by piece for piecewise functions, with the points marked.
- Analysis: the area between two curves. The area task's *Down to* takes another function instead
  of the x-axis; the area of f − g is split where the curves cross, by default between their
  outermost intersections, and the graph shades the region between them.
- Analysis: function families. Letters other than the variable are parameters (`f_a(x) = x^3 -
  ax`, or `x^2 + a` with x as the variable), a condition such as `a > 0` after the function
  restricts them, and the derivatives come in terms of them. With values for the parameters a
  request sketches one member of the family like any function.
- Analysis: the sketch of a family in terms of its parameter. Zeros, extrema and inflection
  points are solved where the condition is a polynomial in x of degree at most two (after powers
  of x, e-powers and factors in the parameter are set aside), with cases by the sign of what
  decides: `for a > 0: Max(-\sqrt{a/3} | …), Min(\sqrt{a/3} | …)`, `for a ≤ 0: no extrema`.
  Symmetry, the y-intercept, the behaviour of a polynomial family at ±∞ and the antiderivative
  come in terms of the parameter too.
- Analysis: the loci (Ortskurven) of a family's extrema and inflection points: x of the point
  solved for the parameter and put into y, with |x| resolved where x keeps its sign
  (`y = -2x^3 (x < 0)` for the maxima of `x^3 - ax`).
- Desktop, Analysis: a slider and a field per parameter of a family choose a member; the graph
  draws it with its neighbours pale around it, **Sketch for a = …** sketches the member in full
  (with tangent, area and table), **Back to the family** returns to the family's sketch.
- Analysis: with a given domain the sketch adds the global extrema. It compares the values at the
  local and boundary extrema with the limits where the domain is open or unbounded, and says when
  f is unbounded or a supremum or infimum is not attained.
- Desktop, Analysis: the graph in full screen, with ⤢ beside *Reset view*; <kbd>Esc</kbd> leaves.
  The view, the tangent, the area and the table's dots stay as they were.
- Integrals without limits and derivatives without a point: `\int x e^x\,dx` gives
  $(x - 1)e^{x} + C$, `\frac{d}{dx}(x^3 - 2x)` gives $3x^{2} - 2$, with the working in the steps,
  by the rules of curve sketching. Also `\frac{d^2}{dx^2}` and `(…)'`. On the handheld the ∫
  template works with its limits left empty, and d/dx can be typed after its function: `x²` then
  d/dx shows $x^{2}\frac{d}{dx}$ and gives $2x$.

#### Calculation and input

- Errors point at the part of the input they are about. On the desktop that part is selected
  in red, in the formula editor and in the LaTeX field, and the message drops its position; on
  the handheld a red box lies behind it. This works for parse errors (the token that could not
  be read) and for errors found while calculating: `1\,\mathrm{m} + 2\,\mathrm{s}` marks the
  sum, a division by zero marks the denominator ("Division by zero: this denominator is 0."),
  an undefined variable marks the variable. The API's errors carry the `span` and the bare
  `reason` besides `error` and `position`.
- `\infin` and `∞` mean infinity, like `\infty`.
- Greek letters typed as characters mean their commands: `π` is `\pi`, `φ` is `\varphi`. µ, μ and Ω
  stay units (`3µF`, `5kΩ`).
- A conversion can be written with an ordinary arrow: `->` (which the input turns into $\to$),
  `\to`, `\rightarrow`, `\longrightarrow` or `→` convert like `▶`: `72\frac{km}{h} -> \frac{m}{s}`.
- Limits can have complex values in Imaginary mode: `\lim_{x\to\infty}\sqrt[x]{i}` is 1.
- In Imaginary mode an even root of a negative number is the principal root:
  `\sqrt[4]{-16}` is `√2 + √2 i`.
- Search everywhere: the quick search (Ctrl+F) also finds functions and operations by name in
  either language or by alias (`wurz` and `sqrt` the square root, `ggt` and `gcd` the greatest
  common divisor, `Ableitung` d/dx), put in with placeholders in their slots, and the metric
  prefixes (`kilo`). On the handheld, letters typed in CATALOG (SHIFT+OPTN) search the same and
  SETUP's and OPTN's entries too: a function, unit or constant goes in, a setting opens where it
  lives (`zeitzone`). Typing needs a USB keyboard until the keypad's ALPHA legend is fixed.

#### Themes

- Themes: **Settings → General → Theme** picks Dark, Light or *Like the system*, which follows the
  system's light or dark setting; on the handheld, SETUP → Gerät → Farbschema, with the screen
  shown in the theme under the cursor. Your own themes are small `.toml` files in the `themes`
  folder of the config directory or on the SD card, the same file for both. The docs' *Theme
  files* page lists every colour.
- Four more built-in themes: Black (Dark on true black, for OLED screens), Paper (warm off-white
  with ink blue), and High contrast dark and light, with text at 7:1 or more and graph colours
  that colour-blind eyes tell apart.
- 21 more built-in themes: Colour-blind dark and light (graph colours from the Okabe–Ito palette),
  Graphite, Night, Blueprint, Chalkboard, Ocean, Forest, Synthwave, Rosé, Phosphor, Amber and LCD,
  and after known editor palettes Solarized dark and light, Nord, Gruvbox dark and light, Dracula,
  and Catppuccin Mocha and Latte.

#### Android

- Quantus builds as an Android app (`npm run android:build` in `desktop/`). Below 700 px the
  window switches to a phone layout: the panels' tab bar at the bottom, panels and dialogs full
  screen, buttons for what the menu does (CALC, SOLVE, search, copy, new calculation), and
  MathLive's own keyboard on touch screens.

#### Handheld

- **Apps and games on the handheld**: MODE has a third page with the tiles **Apps** and
  **Setup** (the menu of SHIFT + MODE). Apps lists games and tools, built in and from the SD
  card: an app is a Lua script copied into `/apps/`, passed from user to user as a file. Built
  in are **tic tac toe** (two players or against the handheld, *leicht* or *schwer*, which never
  loses), **2048** (one move back, the best score; a game survives switching off), **Sudoku**
  (three levels, repeated digits marked, the best time), **Minesweeper** (three boards, the
  first opening always safe, flags by 0 or a soft key) and **Snake** (on the timer, faster as
  it grows). Scripts
  draw on the area below the hui's top bar, label the soft keys, and are typed into through
  templates: their own keys, a grid, cells, a list, a line of text, the calculator's input line;
  they ask with `confirm` and `ask`, keep data in `/apps/data/`, work inputs out with the
  engine (`calc`) and hand a result to the calculation. A **form** declares fields with units
  and formulas, and the hui draws and works it out; the simulator's card has a voltage divider.
  OPTN inside an app shows its credits. An app whose header says `-- tile: yes` also gets a
  tile of its own in the MODE menu, after Setup. Apps are found by CATALOG's search, have limits on time
  and memory, and are locked in Prüfungsmodus. The site has a page on writing them; the
  simulator takes `--seed` to repeat a game. On the dev kit a move of either game takes under
  10 ms; the serial console types the soft keys as Shift+F1 to F12, and the firmware is flashed
  in QIO at 80 MHz, which runs scripts about 1.6 times as fast.
- Handheld: the Duo, a second handheld with two screens, in the simulator (`--duo`): the
  calculation on a 5" 1280×720 screen, drawn from the same layout with larger fonts, and a 3.5"
  touch screen under it in place of the keypad. The input screen shows the keys each mode needs,
  in the order of their use, its soft keys among them, with one page key: SHIFT, ALPHA, UNIT,
  OPTN, DEL and AC on top, a large number block (0–F in Base-N), view keys over an Analysis
  answer and a letter keyboard where a name or a password is typed. `--duo-bench` shows it with
  the 10.1" 1280×800 panel it is tried on, and the handheld firmware's `duo` feature runs it on
  the dev kit. The mode menu shows 4 × 3 tiles. The input screen has its own touch calibration, which follows the
  main screen's (SETUP → Touch kalibrieren); AC or ← leaves it.
- The handheld pastes the result before the last one with SHIFT + Ans, as Ans pastes the last.
- The handheld saves the screen with SHIFT + 7 (CAPTURE), on every screen, or PrintScreen on a
  USB keyboard: a 24-bit BMP in `/screenshots/` on the SD card, named by the local time
  (`2026-11-12_14-03-27.bmp`) or numbered before the clock is set. A notice over the top bar
  says where it went, or that there is no card; it goes after two seconds or with the next key
  and is not in the picture. A screenshot works as a wallpaper too. In the simulator it lands in
  `screenshots/` in the `--sd` folder (F1 then 7, or PrintScreen).
- The handheld wraps a long error message onto several lines in the small font instead of
  cutting it off at the edge of the screen.
- The handheld shows the Quantus logo while it starts, instead of the colour-bar test screen.
- The handheld simulator shows the keypad beside the screen; its keys can be clicked. SHIFT, ALPHA and UNIT relabel them, with locks, as in the layer table.
- The handheld's soft keys work in the simulator, with their labels in two strips at the bottom
  of the screen. In Physik they offer the units that fit the input (after `3 kW +` the units of
  power, after `5 N ·` m and s, after `P =` W), the units typed lately first; the other modes get
  their commands (Basis-N's bases and logic, Prüfen's relations, Komplex's parts, Matrizen's
  functions, Kurvendiskussion's tasks). After a result they hold S⇔D, ENG and ←ENG, and in
  Physik the units it converts to. SYMB puts Greek letters and math symbols on them.
- The handheld's Schriftgröße (SETUP → Gerät) works: Klein is the size so far, Mittel and Groß
  draw the input and result of a calculation bigger, with exponents and fractions to match.

#### Docs

- Docs: the guide *Drawing with a pen*: what the pen does, the parts, marks, wires and labels it
  reads, and what stays a note; the touch gestures on the shortcuts page.
- Docs: the guide *AC circuits* covers the Bode plot and its marks (with RC, RL and RLC examples),
  the phasor diagram, standard values and reverse solving in AC circuits; the API page has
  `sweep_circuit` and the new reverse parameters.
- Docs: the Base-N mode's operators, one by one: their meaning on the word (two's complement,
  wrapping, truncation, shifts and rotations, IEEE 754), every spelling, the precedence and what
  is refused.
- Docs: the Logic mode's operators, one by one: their meaning and rules, truth tables, gates,
  every spelling, the precedence and what is refused.

### Fixed

- Handheld: the ×10ˣ key types a power of ten, with the cursor in its exponent; before, it did
  nothing.
- Basis-N reads `\bigl( \bigr)` and the other sided sizes, `\mathopen{(}` and `\mathclose{)}`, and `\{ \}`
  as brackets. `\{1 + 2\} \cdot 3` was `1 + 2 \cdot 3`, the braces dropped.
- Desktop: typed `xor`, `xnor`, `nand`, `nor` and `ror` stay words. MathLive turned the `or` and
  `and` at their end into `\lor` and `\land`, so `xor` became `x \lor`.
- Geometry: a negative coordinate after a bar is set as a sign, `(4|0|-1)`, instead of as a
  subtraction with spaces, `(4|0| − 1)`. The LaTeX writes it `{-1}`, which reads back the same.
- Desktop, Geometry: the names in the 3D view no longer cover each other or another point; a name
  whose place above and to the right is taken moves to the next free place around its object.
- Desktop, Geometry: the axes, their ticks and numbers in the 3D view have more contrast, and
  the numbers stay readable over a plane.
- Electronics: a part whose terminal sits in the middle of two ideal wires that cross is joined to
  both of them; before, only the first wire counted and the other was left unconnected there.
- A root's degree can be any positive whole number, so `\lim_{x\to\infty}\sqrt[x]{2}` is 1
  instead of the error *The degree of a root must be a positive whole number, but was
  '10000000000'.*
- Unit errors and the quantity next to a result are named in the language set: in German
  `m (Länge) und s (Zeit)` instead of `m (length) und s (time)`, and *Kraft* instead of *force*.
- In the handheld simulator F9 and F10 are UNIT and ENG, as its key table says; charging and the
  busy spinner moved to Ctrl+F9 and Ctrl+F10. A USB keyboard on the handheld types UNIT and ENG
  with F9 and F10 too.
- A USB keyboard on the handheld repeats the arrows and Backspace after 600 ms and then every
  100 ms, instead of after 500 ms and every 50 ms: a slightly long tap on Backspace deleted
  several characters.
- Desktop, circuit editors: a click on a wire chooses it, also on a grid point of the wire;
  only a drag from there draws a branching wire.
- Desktop, circuit editors: Del deletes a part right after it was put in from the palette.

### Changed

- Desktop: the app zooms (View menu, Ctrl + and Ctrl −) up to 350 % instead of 300 %.
- Circuit editor (Kirchhoff): a loop runs along the wires round its whole mesh, with one small gap
  for its arrow and its name beside it, each loop in its own colour; pointed at, it and its parts are
  drawn thicker in its full colour. A loop round several meshes runs further in, crossing the
  branches between them, with its gap below, clear of theirs. Faces know the part of each side, and
  can be taken together as the loop round them (`mergeFaces`).
- Handheld: the display's touch controller has an I²C bus of its own: TP_SDA on GPIO22 (header
  pin 12) and TP_SCL on GPIO20 (pin 13) instead of GPIO7/8 (pins 3 and 5).
- Handheld: a menu list at rest no longer shows the top of the next page under its last line.
- Analysis: the chain rule names the outer function g(z) with g′(z) and the inner function h(x)
  with h′(x), and goes on to every level: in `\sin(e^{2x})` h′ is found by the chain rule again
  (g₂, h₂). The quotient rule finds u′ and v′ by the chain rule as the product rule does, and
  `x^x` goes on after `e^{x \ln x}` with the chain rule. Detailed steps show
  `f'(x) = g'(h(x)) \cdot h'(x)` before it is put in.
- Desktop, Analysis: the graph comes first and fills the window's height, the curve sketch beside
  it scrolls on its own; in a narrow window the graph stands above the sketch. The sections' steps
  start closed, so the sketch reads as a summary. The marked points stand as a legend under the
  graph instead of a list; pointing at one shows its coordinates.
- Desktop, circuit editors: Electronics, Kirchhoff and Logic share one editor and work alike.
  Under the palette a folded list *Keys* names every key of the canvas; Home (or 0) shows the
  whole drawing in every mode, and Electronics and Kirchhoff show the whole circuit when opened
  and after a file was loaded, as Logic does. The error or hint about the circuit sits in a bar under the canvas
  in Electronics and Kirchhoff too, as in Logic, instead of over the drawing. Pins have one size,
  and a click on a part's pin opens its values as a click on the part does.
- Desktop, Electronics and Kirchhoff: a part's values open beside it over the canvas, as in Logic,
  instead of in a column on the right. In every circuit editor the ✕ of that box closes it, and a
  red bin deletes the part. Esc closes the box, a second Esc clears the choice.
- Electronics: a value in the wrong unit names its part and field, e.g. "R1 R: Cannot convert V
  (voltage) to Ω (resistance)", instead of only the conversion that failed.
- Electronics: a value without a unit is in the standard unit of its field: `100` for a resistor
  is 100 Ω, `230` for a voltage source 230 V (Ω, V, A, S, W, and the target of a reverse
  solve). Before, a plain number was an error. A wire's fields still need their unit.
- Basis-N wraps a result that does not fit the word, as a register does, and warns: *Overflow:
  the result was wrapped to 32 bits.* Before, `2147483647 + 1` was an error. The message for a
  digit outside the base names the base in the language set (*'12' is not a binary number.*).
- Improper integrals of exponentials (`\int_0^{\infty} e^{-2x}\,dx`, `\int_{-\infty}^{\infty} e^{-x^2}\,dx`)
  are about four times faster, 0.2–0.3 s instead of about a second.
- Desktop, Geometry: the objects are in a sidebar on the left and the 3D view fills the rest of
  the window. The sidebar's width can be dragged (and is kept), and it folds to a thin strip.
  Each object is one compact row (its colour, the object as built or its error, an eye and ×); a
  click opens its form in place, one at a time, with buttons to move it up or down. **+** beside
  the typed line adds a point, vector, line, plane, sphere or circle. The eye hides an object
  from the view: it is still built, so others can use it, and the view's box leaves it out
  (`hidden` on the scene object, kept in the session). Hovering a row highlights its object in
  the view; a click on an object in the view opens its row. One object, or two Ctrl-clicked,
  offer the tasks that fit them, and the task's second choice lists only objects that go with
  the first. An object keeps its colour when another one is hidden or fails, and the answer's
  last line is no longer repeated at the end of its steps.
- Desktop, Geometry: the 3D view draws the task's answer on top of the scene, in the accent
  colour. A distance shows its shortest segment with $d$, a foot, image or midpoint its point
  with a dashed helper line, and a relation the point, points, line or circle the objects meet
  in. An angle shows its two directions and an arc with $\varphi$, a tangent its plane or line.
  The other objects fade while the answer is shown (`task` in the `geometry_view` request).
- Desktop, the circuit editors (Electronics, Kirchhoff, Logic): scrolling zooms about the
  pointer, and Shift and scrolling moves the canvas. Buttons in the canvas's top left corner zoom
  out, back to 100 % and in and fit the whole drawing; <kbd>+</kbd>, <kbd>-</kbd> and <kbd>0</kbd>
  do the same on the canvas. Before, only Ctrl and scrolling zoomed. The last button, ⤢, lets the
  editor fill the window (<kbd>Esc</kbd> leaves); in the Logic mode the output tabs come along.
- Desktop, Basis-N: a hex number typed in HEX (`FF`, `1F0`) is set upright as one number, as
  the result shows it, instead of as italic variables.
- Desktop, Basis-N: under the result it stands in all four bases at once, HEX, DEC, OCT and BIN (in
  groups of four), each with Copy, instead of the buttons DEC, BIN, OCT to switch between them.
- Desktop, Basis-N: the keys above the input stand in four labelled groups, Logic, Shift, Float
  and Prefix, and a group wraps to the next line as a whole.

## [0.2.0] - 2026-11-06

### Added

- The desktop app shows the Casio features of the engine:
  - Settings for the angle unit, the number format (Norm 1/2, Fix, Sci), decimal prefixes, digit
    grouping, fractions, recurring decimals and complex numbers.
  - Buttons under the result switch between its forms (fraction, mixed, recurring, decimal,
    exact, prime factors, °′″, a + bi and r∠θ, the other bases), also with Ctrl+D; ENG and ←ENG
    (Ctrl+E, Ctrl+Shift+E) write it in engineering notation.
  - The modes **Base-N** (Basis-N), with a DEC/HEX/BIN/OCT switch and keys for the logic and the
    prefixes, and **Verify** (Prüfen), with keys for the relations.
  - A **Library** window (Ctrl+K) with the 47 constants and the units to convert to, by category.
  - A **quick search** (Ctrl+F) for constants and units: type part of the name (`steff`), Enter
    puts the first hit in at the cursor. It finds by symbol, by name in the set language or in
    English, and forgives a typo or two.
  - A **Writeup** window (Ctrl+G) writes the session up as a physics solution: given values
    and wanted quantities side by side, then for each quantity the law it follows ("Nach dem
    Ohm'schen Gesetz gilt …"), the rearrangement, the values put in, the result and a unit
    check. Values used twice are given once, and results used by a later line are intermediate
    steps. **Copy as LaTeX** puts it on the clipboard for amsmath, **Copy as Markdown** with
    simpler LaTeX (one `aligned` formula per block) for notes such as Obsidian or GitHub. The
    result is underlined twice in both.
  - **CALC** and **SOLVE** in the input's context menu and the Calculation menu.
  - **Sessions**: each saved as a file in the config directory after every change, with its
    variables, history and linear system; a session panel (Ctrl+O) to open, create, rename,
    duplicate and delete them, and the last one opened again on start. The history now keeps
    200 entries and can be cleared.

- Higher derivatives in one step, `\left.\frac{d^2}{dx^2} f\right|_{x=1}` (also `\mathrm{d}^2` and
  braced powers), and the partial-derivative sign, `\frac{\partial}{\partial x}` and
  `\frac{\partial^2}{\partial x^2}`, which with one variable is the ordinary derivative.
- Prime notation for the derivative of a bracket: `\left.(x^3 - x)'\right|_{x=2}`, and `''` for the
  second derivative. The point names the variable; without one, the bracket's only letter does.
- An antiderivative evaluated between limits, `\left[\int x^2\,dx\right]_0^2`, is the definite integral
  from 0 to 2. A bare `\int x\,dx` still asks for limits.
- `writeup` in the engine API: the history of a session as given, wanted and solution blocks.
  It recognises about twenty school laws by their units, rearranges them exactly, and splits
  sums and parts with a law of their own into steps of their own.
- `search_library` in the engine API: the constants and conversion units that fit a query, ranked.
  The conversion units now carry their names in English and German (`conversion_units` returns
  `{ latex, name }` per unit instead of the bare LaTeX).
- The setting **Angle unit** (`angleUnit`, degrees or radians) for the engine: with degrees,
  `\sin 30 = 0{,}5` and `\arctan 1 = 45`, and derivatives and `\arg` follow. `30^\circ` and
  `2\,\mathrm{rad}` keep their own unit in either setting. Radians stay the default.
- Angles in degrees, minutes and seconds: `2^\circ 20' 30''` or `2°20′30″`. A result that is an
  angle in degrees also comes in this form, in the new `forms` of the engine's response.
- The setting **Number format** (`numberFormat`) for the engine: Norm 1 and Norm 2 as on a Casio,
  Fix with 0 to 9 decimal places and Sci with 1 to 10 significant digits. The default writes
  numbers as before.
- The setting **Decimal prefixes** (`decimalPrefixes`) writes plain numbers with k, M, m, µ …:
  `4{,}7\,\mathrm{k}`.
- Results come in their other forms for a form switch: improper and mixed fraction, recurring
  decimal, decimal, exact root or π, and prime factors. The settings **Fractions**
  (`fractionForm`) and **Recurring decimals** (`recurring`) choose the order and whether the
  recurring decimal is offered. A recurring decimal can be typed as `0{,}1\overline{6}`.
- Complex numbers in polar form: the setting **Complex numbers** (`complexForm`) writes results as
  `r \angle \theta`, the other form is among the result's forms, and `2\angle 60` types one.
- A Basis-N mode in the engine (`baseN`): whole numbers in decimal, hexadecimal, binary or octal
  (setting `numberBase`), 32-bit two's complement, the prefixes d, h, b, o and the bitwise
  operations and, or, xor, xnor, Not and Neg. The result comes in all four bases.
- A matrix mode in the engine (`matrix`): matrices up to 10 × 10 stored under any name, with
  sums, products, powers, the transpose, the inverse, the determinant, the identity and the row
  echelon forms, exact and with the elimination as steps. A session lists its matrices in the
  order they were defined (`Session::matrix_definitions`), and `delete_variable` deletes a matrix
  as well.
- Statistics of a data list in the engine (`statistics`), with an optional frequency column: n,
  mean, sums, variances, standard deviations, minimum, quartiles, median and maximum, exact where
  the data are. With pairs x, y: their sums and means, the seven regressions of a Casio (linear,
  quadratic, logarithmic, two exponential, power, inverse) with r, and the estimates x̂ and ŷ.
  Two new modes, `statistics` and `distributions`, for the shells to come.
- The distributions of a Casio in the engine (`distribution`): normal density, cumulative and
  inverse, binomial and Poisson density and cumulative for a list of k, the discrete ones exact.
- The functions `\coth` and `\operatorname{arsinh}`, `arcosh`, `artanh` (also `\sinh^{-1}`), in
  every mode and in derivatives and the curve sketch.
- Products `\prod_{i=1}^{n}`, written like sums.
- The Casio's number functions: `nPr`, `\gcd` and `ggT`, `lcm` and `kgV`, `Int`, `Intg`, `Rnd`,
  `RndFix` and `divR` (division with remainder), each as `\operatorname{…}(a; b)`.
- All 47 physical constants of a Casio fx-991DE X in Physics mode (CODATA 2018), from the
  impedance of vacuum `Z_0` to the Rydberg constant `R_{inf}`, and a list of them by category
  for a picker (`constants`).
- Imperial and US units and the other conversions of a Casio: `ft`, `yd`, `mi`, `nmi`, `lb`,
  `oz`, `gal`, `psi`, `Btu`, `hp`, `°F`, `kn`, `lbf`, `mmHg` and more.
- Conversion to a unit with `▶` (`\blacktriangleright`): `5\,\mathrm{cm} ▶ \mathrm{in}`, in every
  mode, temperatures with their offset; and a list of the targets by the Casio's categories
  (`conversion_units`).
- Cubic and quartic equations are solved exactly (rational roots, Cardano, Ferrari), and
  polynomial equations of any degree up to 12 numerically on the whole real line instead of on
  [-100, 100]; the curve sketch finds polynomial zeros the same way.
- CALC and SOLVE in the engine: `free_variables` lists the letters of an input without a value,
  `calc` evaluates it with values given for them, and `solve_for` solves for a chosen letter
  (`F_1 = m_1 a_1` for `a_1`), from a start value with Newton's method where no exact way exists,
  ending with `L - R`.
- An equation without an unknown is checked: `2 + 3 = 5` gives *true* (*wahr*). Comparisons
  `<`, `>`, `\le`, `\ge`, `\neq` and chains such as `1 < 2 \le 2` do the same, and a `verify`
  mode (Prüfen) checks every input.
- Sessions in the engine: each keeps its variables and matrices, a history of up to 200
  calculations, what the modes hold, a name ("Sitzung 2026-11-01 14:30") and its times, and
  goes out and comes back as JSON with a format version (`export_session`, `import_session`);
  new, list, rename, duplicate and delete. The values are saved by their definitions and exact
  again after loading.
- `\mathrm{Ans}` and `\mathrm{PreAns}`: the last numeric result of a session and the one before,
  saved with the session.
- A request and response format for a remote engine (`api::dispatch`): a handheld can send any
  engine call as JSON, with its own settings and session, and gets the result and its updated
  session back.
- The setting **Digit grouping** (`digitGrouping`) writes long numbers as `12\,345{,}6`.
- Engineering notation for ENG and ←ENG in the engine (`engineering`): the exponent a multiple of
  three, moved by three per step. Responses carry the unit in LaTeX as `unitLatex`.
- A fifth mode, **Linear systems** (German **LGS**), for systems of linear equations, solved
  exactly with their Gauss steps. The **Equations** tab takes one equation per line (Enter
  solves, a second Enter or `\\` starts a new line). The **Matrix** tab takes `[A | b]` in a grid
  of up to 10 × 10 formula cells, empty cells being 0, or any size as JSON, pasted or loaded from a
  file. Switching tabs converts the system. The mode uses no session variables; the switch
  **Imaginary unit i** makes `i` the imaginary unit and allows complex coefficients. The setting
  **Unknown names** names the matrix columns `x_1, x_2, …` or `x, y, z, …`. The result and the steps are
  set in display style, so fractions stand at full size.
- The **Electronics** mode is back in the mode selector.
  - Its voltages and currents now sit beside their parts instead of piling up in the top left of
    the canvas. Ideal wires get no label; their values show in the inspector.
  - A changed precision or output setting shows in the circuit at once.
  - Voltages, currents, powers, resistances and conductances get a unit prefix: `4 mA` instead of
    `0,004 A`, `2 kW` instead of `2000 W`.
  - The buttons **U I P R** at the top right of the canvas choose which values the parts show
    (voltage and current to start with). Each part now also reports its resistance: the one given,
    or U/I for a power load.
  - The canvas moves (drag with the right or middle mouse button, or scroll) and zooms (Ctrl and
    scroll, or pinch); Home goes back.
  - The labels of parts and nodes no longer overlap each other, the parts or the wires. A label
    with no room beside its part moves to the next free spot, and a dashed line leads to it.
    While parts are dragged, the labels keep their spots as long as those stay free, and settle
    again when the parts are dropped.
  - A wire or part ending in the middle of an ideal wire is now connected to it (a T-junction).
    A new wire can also start there: a grid point on an ideal wire shows a handle under the
    pointer, and dragging from it draws the wire.
  - Wires run only across and down. A wire drawn on a slant becomes two at a right angle, turning
    the way the pointer first went; a dragged wire end stays in line with the other end.
  - The open dot at a terminal or wire end is gone once something is connected there; it shows
    again under the pointer, to drag from. This holds in the Kirchhoff mode too.
  - Resistors, wires and power loads count their voltage and current along the real current, so
    a part drawn the other way round no longer shows negative values.
- A seventh mode, **Kirchhoff**, for resistor networks worked out by the junction and loop rules.
  Draw voltage sources, current sources, resistors and ideal wires; the canvas shows the
  junctions, an arrow for each branch current, a voltage arrow beside each part while U is
  shown, and a clockwise arrow in each loop. The current arrows follow the real current, so the
  currents come out positive; clicking one reverses it and its current turns negative. The
  values of the parts follow the arrows: a resistor's power is what it takes, a source's what it
  delivers. Under the canvas, in a panel whose height can be dragged, are the
  junction and loop rules (with names, then with values), the matrix with its Gauss steps, the
  exact currents and the power balance; **Copy** gives the working as an `align*` block. Hovering
  a loop or a rule highlights its parts. The circuit is separate from the Electronics one but
  uses the same files, which now also keep the reversed current arrows.
- The Kirchhoff mode works out the **resistance between two points**: place the terminals A and
  B on a drawing of resistors and wires, and the working merges resistors in series and in
  parallel one step at a time (`R_{23} = R_2 ∥ R_3`, then `R_{123} = R_1 + R_{23}`) until
  `R_AB` is left, exact. While the pointer is on a step, the canvas shows the network after that
  merge, the merged resistor in place of the first one it stands for. Parts that carry no
  current (an open end, shorted, not connected to A and B) are left out with a note. A network
  that is not built from series and parallel, such as a bridge, is finished with the node rule
  and a test current of 1 A.
- The setting **Resistance between A and B** (`starDelta`) lets such a network be reduced by a
  **star–delta conversion** instead: *Delta → star* turns three resistors in a ring into a star
  around a new node (`R_{Y1} = R_1·R_2 / (R_1 + R_2 + R_3)`), *Star → delta* turns three that meet
  at a node into a ring, and the merging goes on until `R_AB` is left. Each conversion is one
  step of the working, and while the pointer is on it the canvas shows the new star or delta in
  place of the three resistors. *Node rule* (the default) keeps the test current, which also
  finishes a network that the conversions don't reduce.
- The circuit editor (Electronics and Kirchhoff) has **resistors at 45°**: <kbd>Shift</kbd>+<kbd>R</kbd>
  turns the selected resistors by 45° about their middle, and their terminals stay on the grid.
  The preview of a star–delta conversion draws the new resistors at 45° where that reaches their
  nodes, so a bridge's star or delta lies on its corners without extra wires.
- The Kirchhoff mode writes a fraction in its results with the decimal after it:
  `\frac{11}{5}\,Ω = 2.2\,Ω`, or `\frac{2420}{799}\,Ω ≈ 3.02879\,Ω` when the decimal does not end
  within the precision. This holds for the currents and for the resistance between A and B.
- The circuit editor (Electronics and Kirchhoff) draws a filled **junction dot** where three or
  more wires and terminals meet, as a schematic does.
- A new mode, **Geometry** (German **Geometrie**), for analytic geometry in space: points,
  vectors, lines, planes, spheres and circles, worked out exactly with their steps.
  - Objects are added with a form (a line by point and direction or by two points; a plane in
    parameter, normal or coordinate form or by three points; a sphere by centre and radius,
    centre and point or four points; a circle by centre, radius and normal or as a sphere cut by
    a plane), with formula cells for the coordinates, or typed with their name:
    `A(1|2|3)`, `g: X = A + \lambda \vec{u}`, `E: 2x + y - z = 4`, `K: (x-1)^2 + y^2 + z^2 = 9`.
    A typed name already in the scene replaces that object where it stands.
  - Objects have names of their own, apart from the variables. Points are written `(1|2|3)` or
    `(1;2;3)`, vectors as `pmatrix` columns or `\vec{a}`; `×` of two vectors is the cross
    product, `\cdot` the dot product, `|\vec{a}|` the length.
  - A 3D view draws the scene, each object in its own colour with its name; drag turns it, the
    wheel zooms, with *View from above* and *Reset*. The projection is computed in the engine, so
    the handheld can draw the same picture later.
  - Tasks: the relation of two objects (identical, parallel, intersecting, skew, contained,
    secant, tangent, intersection circle, Potenzebene, …), distance, angle (in the angle unit),
    foot of the perpendicular, reflection, midpoint, tangent and tangent plane, a plane in another
    form, length, surface, volume, circumference and area, and an expression with the scene's
    points and vectors. Answers are exact (`2\sqrt{2}`, `\arcsin(\frac{\sqrt{7}}{14}) ≈ 10.8934°`);
    a 2D scene gives 2D results.
  - The steps follow the step detail, in English and German, and **Copy** gives them as an
    `align*` block. The scene and the task are kept in the session.
- A setting **Systems of equations** chooses how the steps of a system are worked: **Gauss**
  (default), as taught at school, or **Gauss–Jordan**, as before.
- The handheld keeps **sessions**, as the desktop app does: MODE → Sitzungen creates, opens,
  renames, duplicates and deletes them, each a JSON file in `sessions/` on the SD card, written
  after every calculation. The session open last comes back with its history and variables after
  a restart, and the files are the desktop's, so a session can be copied between the two.
- The handheld keeps its **settings** across a restart, in flash (`settings.txt` in the
  simulator's SD folder).
- The handheld has a **clock**: SETUP → Verbindungen → Uhrzeit shows the date and the time, which
  can be typed by hand (TT.MM.JJJJ, HH:MM), and a time zone from a list (Berlin by default),
  each with its summer time, instead of a whole-hour offset.
- Once its clock is set, the handheld names a new session after the local time, as the desktop
  does ("Sitzung 2026-11-02 14:30"), and its sessions note when they were made and last used.
- SETUP → Verbindungen → WLAN on the handheld lists the **networks** in reach (signal, lock,
  saved), asks for a new one's password (typed on a USB keyboard or over serial, shown as stars
  until S⇔D), lists the **saved networks** to forget one, and shows the **status** (network,
  address, signal). The fan in the top bar is dim until connected. The simulator plays three
  made-up networks.
- The handheld's **WLAN** works on the dev kit, through its ESP32-C6: it joins the strongest saved
  network by itself, keeps up to 8 networks with their passwords, is off in the exam mode, and
  sets the **clock from the network** (NTP) while connected.
- The handheld **updates the firmware of its Wi-Fi chip** (the ESP32-C6) itself at boot, from an
  image in its flash (`firmware/c6`), when the chip runs another ESP-Hosted version.
- The handheld has **sheets** for the modes that need more than one input line, each cell typed
  with fractions and roots like the input, moved through with the arrows and EXE, which goes on
  to the next cell and works the sheet out from the last one:
  - **LGS** opens on the matrix `[A | b]` (3 × 3 to start; OPTN sets the rows and the columns up
    to 10, or switches back to typing equations). EXE gives the solution and the Gauss steps with
    their matrices, scrolled with ↑/↓ and ←/→.
  - **Wertetabelle** asks for f(x), g(x) (optional), from, to and step, and shows the table.
  - **Statistik** takes the data in columns x, y (for the seven regressions) and a frequency
    column; EXE gives n, the mean, the sums, the deviations, the quartiles and the regression.
  - **Verteilungen** shows the fields of the chosen distribution (OPTN → Typ); k takes one value
    or several separated by `;`, which gives a table.
  The session keeps what the sheets hold (Wertetabelle its f(x) and range). A result can show
  x̄ and ŷ. In Statistik, OPTN → Schätzwerte asks for an x and a y, and the regression's answer
  ends with ŷ and x̂ for them. F5 is OK in the simulator and on a USB keyboard: it edits a cell as it is.
- The handheld does **Kurvendiskussion**: EXE sketches the function typed, with the graph on the
  first page (grid, axes, the curve, dashed asymptotes, the zeros, extrema and inflection points
  named) and a page per section after it (Ableitungen, Definitionsbereich, Symmetrie, …),
  turned with ←/→. Each page opens on its **result** alone; ↓ shows the working, with its sign
  tables, and the result again at its end. OK on the graph starts **moving** it: the arrows
  pan, + and − zoom, 0 goes back; a finger drags it too. OPTN lists the sections
  and opens forms for the **tangent and normal** at x₀, the **area** between a and b (or the
  outer zeros) and a **table of values**; after a sketch of the same function the tangent,
  the normal or the hatched area is drawn on its graph. The session keeps the function. On the
  ESP32-P4 a sketch takes 0.3 to 2 s.
- The handheld's OPTN inserts more of the engine's functions: arsinh, arcosh, artanh and coth
  under Hyperbol. Fkt., the product ∏ under Analysis, nCr, nPr, ggT, kgV,
  Int, Intg, Rnd, RndFix and ÷R under Zahl, minutes and seconds of an angle under Winkel.
- The handheld has a **CONST** key (F6 in the simulator, Ctrl+U over serial) and OPTN →
  Konstanten in Physik: the 47 constants in their six categories, each with its symbol. A **CONV**
  key (F7, Ctrl+Y) and OPTN → Werkzeuge → In Einheit convert a value: the units by category,
  inserted after `▶`.
- The handheld's **Matrizen** mode works: typed inputs like `A^{-1}` or `\det A`, and OPTN →
  Definieren asks for a name and opens a grid of the size set by OPTN → Zeilen and Spalten (up
  to 10 × 10); EXE on its last cell defines the matrix. VARS lists the matrices by their size and
  opens one in the grid to change it. OPTN inserts the determinant, the transpose, the inverse,
  the identity and the row echelon forms.
- The handheld's **Basis-N** mode works: OPTN sets the base (DEC, HEX, BIN, OCT), kept with the
  settings and shown in the top bar, and inserts the prefixes d, h, b, o and the logic and, or,
  xor, xnor, Not, Neg.
- The handheld's **Prüfen** mode works: an (in)equality or a chain of them is *wahr* or *falsch*.
- **CALC** on the handheld (F8, Ctrl+B, OPTN → Werkzeuge): a form over the input asks for each
  letter that has no value, EXE works the input out with them; the values stay in the session.
  **SOLVE** (SHIFT+CALC) uses the same form and solves for the letter left empty, or, with all
  of them given, for the one at the cursor, starting from its value.
- **STO** on the handheld (SHIFT+VARS; F1 then F11 in the simulator): the shown result is kept
  in the session under a name typed, any letter with letters, digits and an index after `_`.
  **VARS** (F11, Ctrl+V) lists the session's variables with their values; one chosen is
  inserted, gets a new value in the form of CALC, or is deleted.
- The handheld's screen draws the signs its fonts lack as lines: ∈, ∉, ∪, ∖, →, ⇒, ⇔, ∨, ↗, ↘,
  ∅, ⌣, ⌢, ℝ, ℤ, ℏ and the conversion arrow ▶, so a limit shows its arrow; `\text` keeps its spaces. A product `\prod`
  shows as ∏, and nCr (`\binom`) as n over r in brackets, a template of its own in the editor. A matrix (`pmatrix`,
  `bmatrix`, `vmatrix`) shows as its cells in brackets. A degree
  written as a power (`30^\circ`, `^\circ\mathrm{C}`) is read as the sign °.
- The steps of Algebra and of the curve sketch's working are **German** when the language is
  German: every explanation of the algebra pipeline has its German text ("2 mit (x + 3)
  ausmultiplizieren", "Jeden Bruch auf den Hauptnenner bringen", "Erste binomische Formel").
  Before, only the steps of the LGS, the analysis and the electronics were.

- In Imaginary mode `\arcsin`, `\arccos` and `\arctan` take complex arguments, and real ones beyond
  ±1: `\arcsin(3+i)`, `\arcsin 2 = \frac{\pi}{2} + 1{,}317i`. On a branch cut the value is the one C
  and Python give.
- In Imaginary mode an integral of a complex function has a complex value:
  `\int_0^{\pi} e^{ix}\,dx = 2i`.
- Partial derivatives in several variables: the point gives each of them,
  `\left.\frac{\partial}{\partial x} (x^2 z)\right|_{x=2, z=3}`, in any order, and mixed partials
  such as `\frac{\partial^2}{\partial x \partial z}`. A letter the point names is a variable in
  the body, also one that is otherwise a unit (`t`, `y`).
- Inequalities in one unknown are solved: `x^2 - x - 6 \ge 0` gives `x \le -2 \lor x \ge 3`.
  Polynomial and rational ones, with `<`, `>`, `\le`, `\ge`, `\neq` and chains such as
  `1 < 2x + 1 \le 5`; a zero of a denominator is never part of the solution. The working
  brings each relation to one side, lists the zeros and the poles, and shows a sign chart
  (Vorzeichentabelle).
- Sums to infinity, `\sum_{k=1}^{\infty} \frac{1}{k^2}`, to 30 digits like an integral: terms that
  are a fraction of polynomials in k, alternating terms and terms that fall geometrically. A
  divergent series is reported as such, and one that cannot be judged safely is refused.
- The Gamma function, `\Gamma(x)`, exact at whole numbers and halves and otherwise to the full
  precision, and the factorial of numbers that are not whole: `(\frac{1}{2})! = \frac{\sqrt{\pi}}{2}`.

### Changed

- Every text is in `locales/`, one file per language, for the desktop app, the engine and the
  handheld; a new language is one more file there. On the handheld the language list starts with
  English, and the language has to be chosen again once.
- `\oint` is refused with *Closed-path integrals are not supported* instead of *Unsupported command*.
- The unknown of an equation takes the unit that makes both sides agree: `9\,\mathrm{kg} \cdot x = 54\,\mathrm{N}`
  gives `x = 6 N/kg` and `3x = 6\,\mathrm{m}` gives `x = 2 m`; both were dimension errors. An
  equation no unit balances (`x + 1 = 2\,\mathrm{m}`) is still one.
- The settings moved out of the side panel into their own window (Ctrl+.), grouped into General,
  Numbers, Algebra, Steps and Input. Settings for a single mode are always shown and say which
  mode reads them; the mode itself is switched in the top bar only, its description shows on
  hover there.
- The steps of a system follow the school Gauss method: triangle form without fractions
  (`2·II − 3·I`), common factors of a row divided out, then the unknowns found from the bottom
  row up. Each matrix shows the operations next to the rows they change, the pivot in colour,
  the rows just changed marked (`II′`) and coloured. Detailed works out each row entry by entry;
  Maximal explains swaps and checks the solution in every equation.
- With infinitely many solutions, the Gauss method sets the free unknowns to parameters
  `λ, μ, …`: `x = 1 - λ ∧ y = λ ∧ λ ∈ ℝ`.
- A system without a solution is no longer an error: its steps show the row `0 = c` that
  contradicts, and the result reads "no solution".
- Matrix entries with `π` or roots are written exactly in the steps, not as long decimals.

- Systems of equations accept subscripted unknowns such as `x_1, x_2` when they have no value;
  a subscripted variable with a value stays a coefficient. Single equations are unchanged.
- The unknowns of a system are ordered `x, y, z`, then `a … w`, with subscripts by number
  (`x_2` before `x_10`) and Greek letters last, instead of alphabetically.
- Complex solutions of a system with rational parts are written exactly (`\frac{1}{2} - 3i`), and a
  complex factor of a parameter is bracketed: `x = i - (1 + i) · λ`.

### Fixed

- Errors of the calculator, the parser, matrices, Base-N, sessions and settings are in German
  when the language is German; they were English only. So are a few desktop texts ("kopieren",
  "Sitzung aktiv", "Umschalt"), the prefix names, "Firmware update" and "Base-N" in English
  on the handheld, and the handheld's engine and Wi-Fi chip messages. The handheld's English
  "In Physics mode only" said "Physik".

- `\Gamma(5)` was read as the letter Γ times 5. `\Gamma` followed by a bracket is now the Gamma
  function; on its own it is still a letter.
- In Imaginary mode a quartic without a real root, such as `x^4 + 1 = 0` or
  `x^4 + 5x^2 + 13 = 0`, has its four complex roots; it was reported as having no real solution.
- In Imaginary mode an equation of degree five to twelve, such as `x^5 + 1 = 0`, has all its
  complex roots, found numerically to the full precision; only the real ones were shown.
- A power with an exponent such as `2^{-\frac{89{,}1\,\mathrm{h}}{9\,\mathrm{yr}}}` (a decay over
  hours with a half-life in years) gave no result: the search for an exact form with a root
  tried to build a radicand of millions of digits. Such a power now comes out as a decimal at once.
- In Imaginary mode `iy` is `i · y`; it was read as the variable `i` times `y`.
- A system whose coefficients mix roots and `π` (`\sqrt{2} y + z = -\pi`) was refused as not linear.
- In German, a power load too large for its circuit is reported as *keine Lösung: die Last ist zu
  groß* instead of in English.
- `\pi = 3` and `e = 2{,}72` are compared and come out *false*; the constant on the left was read
  as the name of a variable to define, which has no value. `e_1 = 5` still names a variable.
- In Geometry mode the foot of a perpendicular onto a plane given by a point and normal, three
  points or a parameter form ends on `F = …`; the answer stopped at the plane's coordinate form.

## [0.1.0] - 2026-10-29

The first release.

### Added

- Four modes: **Physics** (units and constants are known), **Algebra** (every letter is a
  variable), **Imaginary** (`i` is the imaginary unit) and **Analysis** (curve sketching).
- A MathLive formula editor and a LaTeX source view with a live preview. <kbd>\\</kbd> switches
  between them.
- Exact arithmetic with arbitrary precision. Units and dimensions are checked and converted, and
  results are named (`N`, `J`, …).
- Equations with one unknown, systems of linear equations with their Gauss steps, derivatives,
  integrals (also improper ones), limits, sums, binomials and determinants.
- Simplifying and factoring with the domain conditions that go with them.
- A curve sketch with an interactive graph, tangent and normal, area and value table.
- Five levels of step detail. A result can be copied as LaTeX, a whole calculation as an
  `align*` block.
- Session variables, history and settings, kept in the app's config directory.
- English and German interface.
- Packages for Linux (AppImage) and Windows (`.msi`).

[Unreleased]: https://github.com/iswearimmrtobi/quantus/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/iswearimmrtobi/quantus/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/iswearimmrtobi/quantus/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/iswearimmrtobi/quantus/releases/tag/v0.1.0
