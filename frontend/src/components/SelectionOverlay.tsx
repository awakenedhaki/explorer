import type { DeckGLRef } from '@deck.gl/react';
import { useRef, useState, type PointerEvent, type RefObject } from 'react';

import { boxPolygon, modeFrom, simplifyLasso, type Point } from '../lib/selection';
import { useSelection } from '../state/selection';

interface Props {
  space: 'embedding' | 'spatial';
  /** The embedding or sample being shown. */
  name: string | null;
  deck: RefObject<DeckGLRef | null>;
}

/** Smaller drags than this, in pixels, are taken as clicks and ignored. */
const MIN_DRAG = 3;

/**
 * Draw a box or lasso over a view. The path is simplified on screen, then
 * converted to the view's data coordinates and sent to the backend.
 */
export function SelectionOverlay({ space, name, deck }: Props) {
  const { tool, mode, select } = useSelection();
  const [path, setPath] = useState<Point[]>([]);
  const dragMode = useRef(mode);
  if (tool === 'pan' || name === null) return null;

  const local = (event: PointerEvent<SVGSVGElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragMode.current = modeFrom(mode, event.shiftKey, event.altKey);
    setPath([local(event)]);
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (path.length === 0) return;
    const point = local(event);
    setPath(tool === 'box' ? [path[0] as Point, point] : [...path, point]);
  };

  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    event.currentTarget.releasePointerCapture(event.pointerId);
    const drawn = path;
    setPath([]);
    const viewport = deck.current?.deck?.getViewports()[0];
    if (drawn.length < 2 || viewport === undefined) return;
    const [first, last] = [drawn[0] as Point, drawn[drawn.length - 1] as Point];
    const screen =
      tool === 'box'
        ? Math.abs(last[0] - first[0]) < MIN_DRAG || Math.abs(last[1] - first[1]) < MIN_DRAG
          ? []
          : boxPolygon(first, last)
        : simplifyLasso(drawn);
    if (screen.length < 3) return;
    const polygon = screen.map(
      (p) => viewport.unproject([p[0], p[1]]).slice(0, 2) as unknown as Point,
    );
    void select(space, name, polygon, dragMode.current);
  };

  const shape =
    tool === 'box' && path.length === 2 ? boxPolygon(path[0] as Point, path[1] as Point) : path;
  return (
    <svg
      className="selection-overlay"
      data-testid={`${space}-selection-overlay`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setPath([])}
    >
      {shape.length > 1 && <polygon points={shape.map((p) => p.join(',')).join(' ')} />}
    </svg>
  );
}
