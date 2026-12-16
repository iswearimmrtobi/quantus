---
sidebar_position: 7
title: Drawing with a pen
---

# Drawing with a pen

In [Electronics](electronics.md) and [Kirchhoff](kirchhoff/index.md) you can draw a circuit with a
pen, as on paper. Half a second after the pen lifts, what you drew becomes parts on the grid,
wires between them, and values written beside them (`U = 12V` beside a source sets its voltage).
Whatever can't be read stays on the canvas as an *ink note*. Recognition runs offline, on your
computer.

Only a pen draws. The mouse and fingers work as before. In [Logic](logic/editor.md) a pen works as
the mouse does.

## What the pen does

| With the pen | Does |
|---|---|
| Draw | ink, even across a part, so a label can be written over one |
| Tap a part | chooses it and opens its values, as a click does |
| Hold still on a part or wire for a moment, then move | moves it; the part is highlighted when the hold is felt |
| Hold still on a pin, then move | draws a wire from it |
| Hold still on empty canvas, then move | draws a selection rectangle |
| Draw a loop around parts | chooses the parts that lie wholly inside it; the loop is not kept |
| Scribble back and forth over a part, wire or note | deletes it: *Scribbled out; Ctrl+Z brings it back* |
| The eraser end | deletes everything it touches; one undo brings it all back |

While the pen is near the screen, touches are ignored, so your hand can rest on it.

## When the ink is read

The strokes drawn close together are read together:

- half a second after the pen lifts and leaves the screen;
- 1.5 seconds after the last stroke while the pen hovers over the drawing, so a slow part isn't
  read half-drawn;
- at once when you click, touch, press a key, or save the file.

Until then, <kbd>Ctrl</kbd>+<kbd>Z</kbd> takes back the last stroke. After that, one
<kbd>Ctrl</kbd>+<kbd>Z</kbd> takes back the whole reading. For a moment the ink that was read
stays on the canvas in the accent colour over what it became, then fades out.

## Parts

Draw the symbols as you would on paper, in either style:

| Draw | Becomes |
|---|---|
| A box, or a zigzag | resistor |
| A box or zigzag with an arrow from its side, or an arrow drawn across it | potentiometer |
| A filled box, or a coil | inductor |
| A box with a Z in it | impedance |
| A box with a P in it | power load |
| Two equal parallel plates | capacitor |
| Two parallel plates, one shorter or thicker | battery (voltage source; the long plate is +) |
| A circle with + and −, or a line through it along its leads | voltage source |
| A circle with an arrow, or a line across it | current source |
| A circle with a ~ | AC voltage source |
| A circle with a ~ and an arrow beside it | AC current source |
| A small circle with at most one lead | terminal |
| A bar with two shorter bars under it | ground |

A part is turned as you drew it, set onto the grid and joined to the pins and wires near its leads.
A part drawn across a wire is set into the wire.

### Drawing into a part

What you draw into a part that is already there changes it. The part stays in place and keeps its
wires:

| Into | Draw | Becomes |
|---|---|---|
| a resistor | a fill (scribble it in) | inductor |
| a resistor | an arrow at its side, or across it | potentiometer |
| a resistor | a Z | impedance |
| a resistor | a P | power load |
| an empty circle with leads | +/−, a ~, or an arrow | voltage, AC voltage or current source |
| an AC voltage source | an arrow beside it | AC current source |
| a current source | a ~ | AC current source |

An empty circle with leads is an unfinished source. The circuit isn't worked out until you draw
into it: *Draw into the circle which source it is: +/−, ~ or an arrow*.

## Wires

A line drawn from a pin or a wire becomes a wire. A dot on a crossing joins the two wires there. A
line that starts at no pin and no wire stays a note, so draw a part first and then its wires.

Wires are tidied as they are read. A lead drawn on into a part ends at its pin. A wire drawn
through a part is cut at its pins. A wire that stops a little short of a free pin is taken on to
it. Small steps a grid line off are straightened.

## Labels

Write a label beside a part, and it is read as a whole:

| Write | Beside | Does |
|---|---|---|
| `U = 12V` | a voltage source | sets its voltage |
| `R = 4,7kΩ` | a resistor | sets its resistance |
| `R_i = 0,5Ω` | a source | sets its internal resistance |
| `f = 50Hz`, `φ = −30°` | an AC source | sets its frequency or phase |
| `Z = 3+4j`, `5∠30°` | an impedance | sets its impedance |
| `12V` | any part | goes to the field whose unit it has |
| `U = 5V` | a resistor | makes it the circuit's [target](electronics.md#solving-for-a-value) |
| `R = ?` | a resistor | marks the value to solve for |
| `I = ?` | any part | shows that result |
| `R_3` | a resistor | names the part R3 |

A label with an index goes to the part it names wherever it is written: `R_2 = 1kΩ` and
`U_R2 = 3V` both go to R2. `R_5 = 1kΩ` beside a resistor that isn't R5 yet names it R5 too.

The units read are V, A, W, Ω, F, H and Hz with the prefixes p, n, µ (also written u), m, k, M
and G, and ° and %. A decimal comma and a decimal point both work.

A label is read by what makes sense at the part beside it. A unit must fit the name (no `U = 10A`,
no `R = 10µF` beside a capacitor), and a value far outside what parts have (`8MH`, `2GV`) loses to
a reading that makes sense.

The values a label sets show in the part's label on the canvas. **Given** above the canvas hides
them.

## What stays a note

What can't be read becomes an ink note: drawn in a muted colour, left out of the solving, and
moved, turned, copied and deleted like a part. Notes are saved in the circuit file and in pictures.
When a reading fails for a reason, the status bar says why:

| Message | Why |
|---|---|
| *Which part? Kept as a note* | the label is near no part it fits, or near two equally |
| *No room for the part here: kept as a note* | the part would overlap another |
| *Only two terminals, A and B: kept as a note* | Kirchhoff has two terminals at most |
| *…: not in this mode, kept as a note* | the part isn't in this mode, such as a capacitor in Kirchhoff |
| *No targets in this mode: kept as a note* | Kirchhoff has no targets and no `= ?` |

To try again, scribble the note out and draw it once more.

## Tips

- Draw in this order: a part, its wires, the next part, then the labels.
- Write labels about the size of your handwriting on paper, beside the part, not into it.
- Letters are matched against a few writers' handwriting. A label is read correctly about three
  times in four; if it is wrong, open the part and correct the value.

:::note
On Linux, the webview passes a pen on as a mouse, so Quantus asks the system which tool is in use.
If the pen only moves the canvas, check that the system sees it as a pen.
:::

## See also

- [Electronics](electronics.md) and [Kirchhoff](kirchhoff/index.md): the parts and their values
- [AC circuits](ac-circuits.md): the AC parts drawn here
- [Circuit files](circuit-files.md): ink notes in the file
- [Keyboard shortcuts](../reference/shortcuts.md): touch gestures in the circuit editors
