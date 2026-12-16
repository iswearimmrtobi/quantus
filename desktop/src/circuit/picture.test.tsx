import { describe, expect, it } from 'vitest';
import type { EditorElement } from './model';
import { plainValue } from './kit';
import { circuitPicture } from './picture';

const elements: EditorElement[] = [
  { id: 'V1', kind: 'voltageSource', x: 0, y: 40, rotation: 1 },
  { id: 'R1', kind: 'resistor', x: 80, y: 0, rotation: 0 },
  { id: 'W1', kind: 'wire', x: 0, y: 0, x2: 40, y2: 0, rotation: 0 },
];

describe('circuit pictures', () => {
  it('draws a snippet with its labels and frames, without an editor', () => {
    const { svg, width, height } = circuitPicture(elements, {
      theme: 'export',
      label: (e) => (e.id === 'R1' ? 'R_L' : null),
      frames: [{ id: 'F1', label: 'Battery', members: ['V1'], terminals: [] }],
    });
    expect(svg).toContain('R_L');
    expect(svg).not.toContain('>V1<');
    expect(svg).toContain('>Battery</text>');
    expect(svg).toContain('fill="#ffffff"');
    expect(width).toBeGreaterThan(100);
    expect(height).toBeGreaterThan(60);
  });

  it('labels the parts with their ids by default', () => {
    expect(circuitPicture(elements, { theme: 'export' }).svg).toContain('>V1<');
  });

  it('draws a capacitor, an inductor and an AC source, with a phasor in a label', () => {
    const ac: EditorElement[] = [
      { id: 'V1', kind: 'acVoltageSource', x: 0, y: 40, rotation: 1 },
      { id: 'C1', kind: 'capacitor', x: 80, y: 0, rotation: 0 },
      { id: 'L1', kind: 'inductor', x: 160, y: 40, rotation: 1 },
    ];
    const voltage = { status: 'known', result: '162{,}6\\,\\mathrm{V}', value: null, unit: null, source: null, text: null, phase: '-45^{\\circ}' } as const;
    const { svg } = circuitPicture(ac, { theme: 'export', label: (e) => (e.id === 'C1' ? plainValue('U', voltage) : e.id) });
    expect(svg).toContain('U = 162,6 V ∠ -45°');
    expect(svg).toContain('>L1<');
    // The sine in the source's circle and the inductor's half turns.
    expect(svg).toContain('C-7 -9');
    expect(svg).toContain('a5 5 0 0 1 10 0');
  });

  it('draws an ink note in a muted colour, without a label', () => {
    const note: EditorElement = { id: 'N1', kind: 'ink', x: 200, y: 0, rotation: 0, strokes: [[-10, -4, 10, 4]] };
    const { svg } = circuitPicture([...elements, note], { theme: 'export' });
    expect(svg).toContain('class="ink-note" d="M-10 -4L10 4"');
    expect(svg).toContain('.symbol .ink-note { stroke: #6b6878');
    expect(svg).not.toContain('>N1<');
  });
});
