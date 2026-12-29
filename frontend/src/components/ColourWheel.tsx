import type { KeyboardEvent, PointerEvent } from 'react';

import { fromHsv, type Hsv } from '../lib/colour';

/** Degrees of hue, and percent of saturation, for each press of an arrow key. */
const STEP = 5;

/**
 * Hue around the circle and saturation from its centre, by mouse, touch or
 * arrow keys. The one control that is not Carbon's, which has no such control.
 */
export function ColourWheel({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Hsv;
  onChange: (value: Hsv) => void;
}) {
  const { h, s, v } = value;
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const x = (2 * (event.clientX - left)) / width - 1;
    const y = (2 * (event.clientY - top)) / height - 1;
    // Clockwise from the top, as in the gradient.
    const angle = (Math.atan2(x, -y) * 180) / Math.PI;
    onChange({ h: (angle + 360) % 360, s: Math.min(1, Math.hypot(x, y)), v });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 1 : STEP;
    const turn = { ArrowRight: step, ArrowLeft: -step }[event.key];
    const grow = { ArrowUp: step, ArrowDown: -step }[event.key];
    if (turn === undefined && grow === undefined) return;
    event.preventDefault(); // the page would scroll
    onChange({
      h: (h + (turn ?? 0) + 360) % 360,
      s: Math.min(1, Math.max(0, s + (grow ?? 0) / 100)),
      v,
    });
  };
  const angle = (h * Math.PI) / 180;
  return (
    <div
      className="colour-wheel"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(h)}
      aria-valuetext={fromHsv(value)}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        point(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) point(event);
      }}
    >
      <div className="colour-wheel-shade" style={{ opacity: 1 - v }} />
      <div
        className="colour-wheel-mark"
        style={{
          left: `${50 + 50 * s * Math.sin(angle)}%`,
          top: `${50 - 50 * s * Math.cos(angle)}%`,
          background: fromHsv(value),
        }}
      />
    </div>
  );
}
