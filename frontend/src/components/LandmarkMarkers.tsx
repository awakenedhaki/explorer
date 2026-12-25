import { useState, type KeyboardEvent, type PointerEvent } from 'react';

import type { Point } from '../lib/imageTiles';
import { fromScreen, toScreen, type Side, type Size } from '../lib/landmarks';
import { useImages } from '../state/images';
import type { Camera } from '../state/view';

interface Props {
  side: Side;
  camera: Camera;
  size: Size;
}

const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const WHERE: Record<Side, string> = { image: 'in the image', sample: 'in the spatial view' };

/**
 * One side of the landmarks, over its view. Drag a marker to move it; with the
 * keyboard, arrows move it by a pixel, or ten with Shift, and Delete removes it.
 */
export function LandmarkMarkers({ side, camera, size }: Props) {
  const { placing, movePoint, removePair } = useImages();
  const [drag, setDrag] = useState<{ i: number; from: Point; by: Point } | null>(null);
  if (placing === null) return null;

  const onKeyDown = (event: KeyboardEvent, i: number, at: Point) => {
    const step = ARROWS[event.key];
    if (step) {
      const by = event.shiftKey ? 10 : 1;
      const [x, y] = toScreen(at, camera, size);
      movePoint(i, side, fromScreen([x + step[0] * by, y + step[1] * by], camera, size));
    } else if (event.key === 'Delete' || event.key === 'Backspace') removePair(i);
    else return;
    event.preventDefault();
  };
  const drop = (event: PointerEvent, i: number, at: Point) => {
    event.stopPropagation();
    setDrag(null);
    if (drag === null || (drag.by[0] === 0 && drag.by[1] === 0)) return;
    const [x, y] = toScreen(at, camera, size);
    movePoint(i, side, fromScreen([x + drag.by[0], y + drag.by[1]], camera, size));
  };

  return (
    <svg className="landmarks" data-testid={`${side}-landmarks`}>
      {placing.pairs.map((pair, i) => {
        const at = pair[side];
        if (at === undefined) return null;
        const [x, y] = toScreen(at, camera, size);
        const by = drag?.i === i ? drag.by : [0, 0];
        return (
          <g
            // A pair has no identity but its number.
            key={i}
            role="button"
            tabIndex={0}
            aria-label={`Landmark ${i + 1} ${WHERE[side]}`}
            className={placing.fit?.suspect === i ? 'suspect' : undefined}
            transform={`translate(${x + (by[0] as number)} ${y + (by[1] as number)})`}
            onKeyDown={(event) => onKeyDown(event, i, at)}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ i, from: [event.clientX, event.clientY], by: [0, 0] });
            }}
            onPointerMove={(event) => {
              if (drag?.i !== i) return;
              const moved: Point = [event.clientX - drag.from[0], event.clientY - drag.from[1]];
              setDrag({ ...drag, by: moved });
            }}
            onPointerUp={(event) => drop(event, i, at)}
            onPointerCancel={() => setDrag(null)}
          >
            <circle r={12} className="hit" />
            <circle r={7} />
            <path d="M-12 0H-3M3 0H12M0 -12V-3M0 3V12" />
            <text x={11} y={-9}>
              {i + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
