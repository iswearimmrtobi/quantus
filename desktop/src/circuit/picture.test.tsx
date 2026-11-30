import { describe, expect, it } from 'vitest';
import type { EditorElement } from './model';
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
});
