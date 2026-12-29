import { Button } from '@carbon/react';
import { useEffect, useState, type PointerEvent } from 'react';

import { fromScreen, type ShownImage, type Size } from '../lib/landmarks';
import { boxPolygon, type Point } from '../lib/selection';
import { usePicking } from '../state/picking';
import type { Camera } from '../state/view';

/** Smaller drags than this, in pixels, are taken as clicks and ignored. */
const MIN_DRAG = 3;

/** Draw a box over the image that a stain is to be read from, with what to do. Escape stops. */
export function BoxOverlay({
  image,
  camera,
  size,
}: {
  image: ShownImage | null;
  camera: Camera | null;
  size: Size | null;
}) {
  const { target, error, stop, read } = usePicking();
  const [drag, setDrag] = useState<[Point, Point] | null>(null);
  const active = target !== null && target.image === image;
  useEffect(() => {
    if (!active) return;
    const onKey = ({ key }: KeyboardEvent) => key === 'Escape' && stop();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, stop]);
  if (!active || camera === null || size === null) return null;

  const local = (event: PointerEvent<SVGSVGElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const finish = () => {
    setDrag(null);
    if (drag === null) return;
    const [[x0, y0], [x1, y1]] = drag;
    if (Math.abs(x1 - x0) < MIN_DRAG || Math.abs(y1 - y0) < MIN_DRAG) return;
    void read(boxPolygon(...drag).map(([x, y]) => fromScreen([x, y], camera, size)));
  };
  const { stain } = target;
  return (
    <>
      <svg
        className="selection-overlay box-overlay"
        data-testid="box-overlay"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag([local(event), local(event)]);
        }}
        onPointerMove={(event) => drag && setDrag([drag[0], local(event)])}
        onPointerUp={finish}
        onPointerCancel={() => setDrag(null)}
      >
        {drag && (
          <polygon
            points={boxPolygon(...drag)
              .map((at) => at.join(','))
              .join(' ')}
          />
        )}
      </svg>
      <div className="box-hint">
        <div>
          <p role="status">
            {stain === null
              ? 'Drag a small box over an area without tissue.'
              : `Drag a small box over an area with ${stain} only.`}
          </p>
          {error && (
            <p role="alert" className="stain-error">
              Unchanged: {error}.
            </p>
          )}
        </div>
        <Button size="sm" kind="secondary" onClick={stop}>
          Stop
        </Button>
      </div>
    </>
  );
}
