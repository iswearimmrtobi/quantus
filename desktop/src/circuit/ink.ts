import { clusters } from '../ink/batch';
import type { Stroke } from '../ink/strokes';
import { inkWires, type WireKit } from '../schematic/inkWires';
import type { InkAdapter } from '../schematic/kit';
import { freshId, type EditorElement } from './model';

/**
 * The electronics and Kirchhoff editors' ink (`circuitKit`'s `ink`): each cluster of a batch is
 * read as wires (C2), else kept as an ink note. Parts come in C3 and C4, values in stage D.
 */

const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * `batch` as a new ink note among `elements`: placed at the middle of the strokes' box, with each
 * stroke's points relative to it as x, y pairs to 0.1 px.
 */
export function noteOf(batch: Stroke[], elements: EditorElement[]): EditorElement {
  const points = batch.flat();
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = tenth((Math.min(...xs) + Math.max(...xs)) / 2);
  const y = tenth((Math.min(...ys) + Math.max(...ys)) / 2);
  return {
    id: freshId(elements, 'ink'),
    kind: 'ink',
    x,
    y,
    rotation: 0,
    strokes: batch.filter((stroke) => stroke.length).map((stroke) => stroke.flatMap((p) => [tenth(p.x - x), tenth(p.y - y)])),
  };
}

/** The ink of a mode whose wires `kit` knows. */
export function circuitInk(kit: WireKit<EditorElement>): InkAdapter<EditorElement> {
  return {
    read(batch, elements, { zoom }) {
      let next = elements;
      const ghosts: Stroke[] = [];
      for (const cluster of clusters(batch.filter((stroke) => stroke.length), zoom)) {
        const wired = inkWires(cluster, next, kit, zoom);
        if (wired) ghosts.push(...cluster);
        next = wired ?? [...next, noteOf(cluster, next)];
      }
      return { elements: next, ghosts };
    },
    // The eraser end goes through the editor's `tapTarget` (E3).
    erase: () => [],
  };
}
