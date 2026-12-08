import { clusters } from '../ink/batch';
import type { Stroke } from '../ink/strokes';
import type { InkAdapter } from '../schematic/kit';
import { freshId, type EditorElement } from './model';

/**
 * The electronics and Kirchhoff editors' ink (`circuitKit`'s `ink`). Recognition comes in stages
 * C and D; until then every cluster of a batch is kept as an ink note.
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

export const circuitInk: InkAdapter<EditorElement> = {
  read(batch, elements, { zoom }) {
    let next = elements;
    for (const cluster of clusters(batch.filter((stroke) => stroke.length), zoom)) next = [...next, noteOf(cluster, next)];
    return { elements: next, ghosts: [] };
  },
  // The eraser comes in E3.
  erase: () => [],
};
