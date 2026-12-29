import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

import { clampSize, LIMITS, useLayout, type Size } from '../state/layout';

const STEP = 16;

interface Props {
  size: Size;
  label: string;
  /** The id of the panel it resizes. */
  controls: string;
}

/**
 * The edge of a panel, which resizes it: by dragging, or with the arrow keys,
 * Home and End. Ours, because Carbon exports none.
 */
export function Divider({ size, label, controls }: Props) {
  const value = useLayout((s) => s.layout[size]);
  const change = useLayout((s) => s.change);
  const start = useRef<{ at: number; value: number } | null>(null);
  const [min, max] = LIMITS[size];
  const upright = size !== 'code_height';
  // Each grows towards the centre: the left panel to the right, the others left or up.
  const sign = size === 'left_width' ? 1 : -1;
  const at = (event: PointerEvent) => (upright ? event.clientX : event.clientY);
  const resize = (to: number) => change({ [size]: clampSize(size, to) });

  const onKeyDown = (event: KeyboardEvent) => {
    const back = upright ? 'ArrowLeft' : 'ArrowUp';
    const forward = upright ? 'ArrowRight' : 'ArrowDown';
    const keys: Record<string, number> = {
      [back]: value - sign * STEP,
      [forward]: value + sign * STEP,
      Home: min,
      End: max,
    };
    const to = keys[event.key];
    if (to === undefined) return;
    event.preventDefault();
    resize(to);
  };

  return (
    <div
      className={`divider ${upright ? 'upright' : 'level'}`}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-controls={controls}
      aria-orientation={upright ? 'vertical' : 'horizontal'}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { at: at(event), value };
      }}
      onPointerMove={(event) => {
        if (start.current) resize(start.current.value + sign * (at(event) - start.current.at));
      }}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
    />
  );
}
