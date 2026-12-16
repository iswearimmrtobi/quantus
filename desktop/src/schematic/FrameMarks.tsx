import type { PointerEvent as ReactPointerEvent } from 'react';
import type { FrameLayout } from './frames';

/** The corner radius of a frame, drawing units. */
const RADIUS = 10;

/**
 * Component frames as SVG, on the canvas and in a picture: an open frame dashed around its
 * members, a closed one as a box (with "?" while it holds nothing yet), the label on the top
 * edge, the terminals as dots with their names outside. Where a label can be clicked, a frame
 * without one shows "?", so that it can be opened and named.
 */
export function FrameMarks({ layouts, onLabel }: { layouts: FrameLayout[]; onLabel?(id: string, event: ReactPointerEvent): void }) {
  return (
    <>
      {layouts.map(({ frame, rect, label, terminals }) => (
        <g key={frame.id} className={frame.closed ? 'frame closed' : 'frame'} data-frame={frame.id}>
          <rect className="frame-outline" x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={RADIUS} />
          {frame.closed && !frame.members.length && (
            <text className="frame-unknown" x={rect.x + rect.w / 2} y={rect.y + rect.h / 2} textAnchor="middle" dominantBaseline="central">
              ?
            </text>
          )}
          {(frame.label || onLabel) && (
            <g className="frame-label" onPointerDown={onLabel && ((event) => onLabel(frame.id, event))}>
              <rect className="frame-label-back" x={label.x} y={label.y} width={label.w} height={label.h} rx={3} />
              <text x={label.x + 5} y={label.y + label.h - 4}>
                {frame.label || '?'}
              </text>
            </g>
          )}
          {terminals.map(({ terminal, dot, name, anchor }) => (
            <g key={`${terminal.part}:${terminal.pin}`}>
              <circle className="frame-terminal" cx={dot.x} cy={dot.y} r={3.5} />
              {terminal.name && (
                <text className="frame-terminal-name" x={name.x} y={name.y} textAnchor={anchor}>
                  {terminal.name}
                </text>
              )}
            </g>
          ))}
        </g>
      ))}
    </>
  );
}

/** The frames' CSS in a picture, in its colours. */
export const frameStyle = ({ ink, paper, muted }: { ink: string; paper: string; muted: string }) => `
.frame-outline { fill: none; stroke: ${muted}; stroke-width: 1.3; stroke-dasharray: 6 5; }
.frame.closed .frame-outline { fill: ${paper}; stroke: ${ink}; stroke-dasharray: none; }
.frame-label-back { fill: ${paper}; }
.frame-label text { fill: ${muted}; font: 13px sans-serif; }
.frame-terminal { fill: ${ink}; }
.frame-terminal-name { fill: ${ink}; font: 600 13px sans-serif; }
.frame-unknown { fill: ${muted}; font: 28px sans-serif; }
`;
