#!/usr/bin/env python3
"""Draws a recorded session as one SVG, every sample in its box, to check a recording by eye.

    python3 test/ink/render.py test/ink/sessions/<file>.json [out.svg]

Without out.svg, it writes <file>.svg into the current folder.

Strokes are black. Short strokes (fewer than 4 points, under 20 ms) are red dots: a dot drawn on
purpose, or a pen bounce (test/ink/README.md). Skipped samples are shaded. Standard library only.
"""

import json
import sys
from pathlib import Path
from html import escape


def label(prompt):
    if prompt.get("type") == "symbol":
        return f"{prompt.get('kind')} {prompt.get('style', '')} {prompt.get('rotation', 0)}°"
    return prompt.get("text", prompt.get("type", ""))


def render(session):
    samples = session["samples"]
    width = max(sample["box"]["width"] for sample in samples)
    parts, top = [], 0
    for index, sample in enumerate(samples):
        box = sample["box"]
        fill = "#eee" if sample.get("skipped") else "white"
        parts.append(f'<g transform="translate(0,{top})">')
        parts.append(f'<rect width="{box["width"]}" height="{box["height"]}" fill="{fill}" stroke="#888"/>')
        if "baseline" in box:
            parts.append(f'<line x1="0" x2="{box["width"]}" y1="{box["baseline"]}" y2="{box["baseline"]}" stroke="#ccd"/>')
        parts.append(f'<text x="6" y="16" font-size="13" font-family="sans-serif">{index + 1}. {escape(str(label(sample["prompt"])))}</text>')
        for stroke in sample["strokes"]:
            if len(stroke) < 4 and stroke[-1][2] - stroke[0][2] < 20:
                parts.append(f'<circle cx="{stroke[0][0]}" cy="{stroke[0][1]}" r="3" fill="red"/>')
            else:
                points = " ".join(f"{x},{y}" for x, y, *_ in stroke)
                parts.append(f'<polyline points="{points}" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>')
        parts.append("</g>")
        top += box["height"] + 8
    head = f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{top}" viewBox="0 0 {width} {top}" style="background:#ccc">'
    return head + "".join(parts) + "</svg>\n"


def main():
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    with open(sys.argv[1], encoding="utf-8") as file:
        session = json.load(file)
    out = sys.argv[2] if len(sys.argv) == 3 else Path(sys.argv[1]).stem + ".svg"
    with open(out, "w", encoding="utf-8") as file:
        file.write(render(session))
    print(out)


if __name__ == "__main__":
    main()
