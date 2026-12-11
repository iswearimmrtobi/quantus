#!/usr/bin/env python3
"""Writes the capture app's scripts into test/ink/scripts/ (plans/hand-drawn-circuits.md B6).

Usage:
    python3 test/ink/generate.py

Deterministic (SEED); only the standard library is used. The capture app (desktop/src/capture/)
repeats and shuffles the prompts per session; this file only lists them.
"""

import json
import random
from pathlib import Path

SEED = 20261208
OUT = Path(__file__).resolve().parent / "scripts"

# Digits; the letters of INK_FIELDS and PREFIX, of the units (V A W Ω F H Hz) and of R_i; the signs
# of values and labels. `−` is the minus sign, `_` the stroke under a subscript's place.
GLYPHS = (
    list("0123456789")
    + list("UVEIPRCLZfjkMmµunpGABN")
    + list("FHWzi")
    + ["Ω", "φ", "∠", "°", "=", ",", ".", "_", "?", "%", "+", "−"]
)

# Each kind with the styles it is drawn in by hand (design: Decisions, Symbols).
SYMBOLS = [
    ("resistor", ["box", "zigzag"]),
    ("capacitor", ["plates"]),
    ("inductor", ["filled-box", "coil"]),
    ("impedance", ["box-z"]),
    ("potentiometer", ["box-arrow", "zigzag-arrow"]),
    ("voltageSource", ["circle-line", "circle-plus-minus", "battery"]),
    ("acVoltageSource", ["circle-tilde"]),
    ("currentSource", ["circle-arrow", "circle-line-across"]),
    ("acCurrentSource", ["circle-tilde-arrow"]),
    ("powerLoad", ["box-p"]),
    ("ground", ["bars"]),
]

# The circuits of test/circuits/ drawn from their picture.
CIRCUITS = [
    "divider",
    "parallel",
    "ac-rc-lowpass",
    "two-sources",
    "kirchhoff-bridge",
    "current-source",
    "potentiometer",
    "ac-rlc-series",
]

# Quantity letter → (unit, prefixes, mantissas) for values that occur in the circuits.
VALUES = {
    "R": ("Ω", ["", "k", "M"], ["1", "2.2", "4.7", "10", "47", "100", "220", "330", "470"]),
    "C": ("F", ["p", "n", "µ", "u"], ["1", "10", "22", "47", "100", "470"]),
    "L": ("H", ["µ", "m", ""], ["1", "10", "22", "100", "2.5"]),
    "U": ("V", ["", "m", "k"], ["1.5", "3.3", "5", "9", "12", "24", "230"]),
    "V": ("V", ["", "m"], ["5", "12", "24"]),
    "E": ("V", [""], ["1.5", "9", "12"]),
    "I": ("A", ["", "m", "µ"], ["1", "2", "20", "0.5", "100", "350"]),
    "P": ("W", ["", "m", "k"], ["1", "2", "0.25", "60", "500"]),
    "f": ("Hz", ["", "k"], ["50", "60", "1", "10", "440"]),
}
# Part letters (PREFIX) a name may start with.
PARTS = ["R", "C", "L", "Z", "V", "I", "P"]


def number(rng, text):
    """A mantissa with a decimal comma or point."""
    return text.replace(".", rng.choice([",", "."]))


def value(rng, letter):
    unit, prefixes, mantissas = VALUES[letter]
    return f"{number(rng, rng.choice(mantissas))}{rng.choice(prefixes)}{unit}"


def label(rng):
    """One label of the grammar: [name[_index]] = value, name[_index] = ?, value, name_index."""
    letter = rng.choice(list(VALUES))
    index = str(rng.randint(1, 9))
    form = rng.choices(
        ["indexed", "plain", "value", "unknown", "name", "of-part", "internal", "phase", "complex"],
        weights=[14, 6, 8, 6, 5, 5, 2, 3, 3],
    )[0]
    if form == "indexed":
        return f"{letter}_{index} = {value(rng, letter)}"
    if form == "plain":
        return f"{letter} = {value(rng, letter)}"
    if form == "value":
        return value(rng, letter)
    if form == "unknown":
        return f"{rng.choice(['R', 'C', 'L', 'U', 'I', 'P', 'f'])}_{index} = ?"
    if form == "name":
        return f"{rng.choice(PARTS)}_{index}"
    if form == "of-part":
        quantity = rng.choice(["U", "I", "P"])
        return f"{quantity}_R{index} = {value(rng, quantity)}"
    if form == "internal":
        return f"R_i = {number(rng, rng.choice(['0.5', '1', '0.1', '2']))}Ω"
    if form == "phase":
        return f"φ = {rng.choice(['−', ''])}{rng.choice(['30', '45', '60', '90', '12.5'])}°".replace(".", rng.choice([",", "."]))
    # complex: a sum or a polar value, at an impedance or a source
    z = rng.choice([f"{rng.randint(1, 9)}+{rng.randint(1, 9)}j", f"{rng.randint(1, 9)}−{rng.randint(1, 9)}j", f"{rng.randint(1, 50)}∠{rng.choice(['30', '45', '−60', '90'])}°"])
    return rng.choice([f"Z_{index} = {z}", z])


def write(name, script):
    path = OUT / f"{name}.json"
    path.write_text(json.dumps({"name": name, **script}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{path.relative_to(OUT.parents[2])}: {len(script['prompts'])} prompts × {script['repeat']}")


def main():
    rng = random.Random(SEED)
    OUT.mkdir(parents=True, exist_ok=True)

    write("glyphs", {
        "title": "Glyphs",
        "description": "One character per box, written as you would write it in a label, standing on the line.",
        "box": "line",
        "repeat": 5,
        "shuffle": True,
        "prompts": [{"type": "glyph", "text": g} for g in GLYPHS],
    })

    symbols = []
    for kind, styles in SYMBOLS:
        for style in styles:
            for rotation in [0, 90] + ([45] if kind == "resistor" else []):
                symbols.append({"type": "symbol", "kind": kind, "style": style, "rotation": rotation})
    symbols.append({"type": "symbol", "kind": "terminal", "style": "circle", "rotation": 0})
    symbols += [{"type": "shape", "text": "dot"}, {"type": "shape", "text": "scribble"}]
    write("symbols", {
        "title": "Symbols",
        "description": "One part per box, in the style named, with its leads. Draw it as fast as you would on paper.",
        "box": "grid",
        "repeat": 3,
        "shuffle": True,
        "prompts": symbols,
    })

    labels = []
    while len(labels) < 60:
        text = label(rng)
        if text not in labels:
            labels.append(text)
    write("labels", {
        "title": "Labels",
        "description": "One label per box, on the line; write an index small and low, as in R₃.",
        "box": "line",
        "repeat": 1,
        "shuffle": True,
        "prompts": [{"type": "label", "text": t} for t in labels],
    })

    write("circuits", {
        "title": "Circuits",
        "description": "Copy the circuit shown, parts, wires and names, as you would draw it on paper.",
        "box": "grid",
        "repeat": 1,
        "shuffle": False,
        "prompts": [{"type": "circuit", "text": c} for c in CIRCUITS],
    })

    # The same circuits drawn as in the editor: read as they are drawn, then judged (B8).
    write("live", {
        "title": "Live circuits",
        "description": "Draw the circuit shown as in the editor: it is read as you draw. Then say whether it was read right.",
        "box": "grid",
        "repeat": 1,
        "shuffle": False,
        "live": True,
        "prompts": [{"type": "circuit", "text": c} for c in CIRCUITS],
    })


if __name__ == "__main__":
    main()
