import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';

import { cssGradient, LUTS } from '../../lib/colourmaps';
import { colourLimit, valueAt, type Density } from './data';

const number = new Intl.NumberFormat();
const short = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

/** Counts against genes detected, a pixel per bin, coloured by mitochondrial percentage. */
export function DensityPlot({ density }: { density: Density }) {
  const { bins, x, y, cells, percent_mt, x_range, y_range } = density;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const limit = useMemo(() => colourLimit(percent_mt), [percent_mt]);
  const at = useMemo(
    () => new Map(x.map((column, i) => [(y[i] as number) * bins + column, i])),
    [x, y, bins],
  );

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const image = context.createImageData(bins, bins);
    percent_mt.forEach((value, i) => {
      const entry = 3 * Math.round(255 * Math.min(1, value / limit));
      const pixel = 4 * ((bins - 1 - (y[i] as number)) * bins + (x[i] as number));
      image.data.set([...LUTS.viridis.subarray(entry, entry + 3), 255], pixel);
    });
    context.putImageData(image, 0, 0);
  }, [bins, x, y, percent_mt, limit]);

  /** Find the bin with cells nearest to the pointer, within a few bins. */
  const find = (event: PointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    const column = Math.floor(((event.clientX - box.left) / box.width) * bins);
    const row = bins - 1 - Math.floor(((event.clientY - box.top) / box.height) * bins);
    let nearest: number | null = null;
    let least = Infinity;
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        if (column + dx < 0 || column + dx >= bins) continue;
        const i = at.get((row + dy) * bins + column + dx);
        if (i !== undefined && dx * dx + dy * dy < least) {
          nearest = i;
          least = dx * dx + dy * dy;
        }
      }
    }
    setHovered(nearest);
  };

  const middle = (bin: number | undefined, range: [number, number]) =>
    short.format(valueAt(((bin ?? 0) + 0.5) / bins, range));
  return (
    <figure className="qc-density" data-testid="qc-density">
      <figcaption>
        <strong>Counts and genes detected</strong> All samples, log scales
      </figcaption>
      <div className="qc-density-y">
        <span>{short.format(valueAt(1, y_range))}</span>
        <span>genes ↑</span>
        <span>{short.format(valueAt(0, y_range))}</span>
      </div>
      <canvas
        ref={canvas}
        width={bins}
        height={bins}
        role="img"
        aria-label="Counts against genes detected, coloured by median mitochondrial percentage"
        onPointerMove={find}
        onPointerLeave={() => setHovered(null)}
      />
      <div className="qc-axis">
        <span>{short.format(valueAt(0, x_range))}</span>
        <span>counts →</span>
        <span>{short.format(valueAt(1, x_range))}</span>
      </div>
      <p className="qc-readout">
        {hovered === null
          ? 'Point at the plot to read it.'
          : `About ${middle(x[hovered], x_range)} counts, ${middle(y[hovered], y_range)} genes: ` +
            `${number.format(cells[hovered] ?? 0)} cells, ${short.format(percent_mt[hovered] ?? 0)}%`}
      </p>
      <div className="colour-bar" style={{ background: cssGradient('viridis') }} aria-hidden />
      <div className="qc-axis">
        <span>0%</span>
        <span>median mitochondrial</span>
        <span>≥ {short.format(limit)}%</span>
      </div>
    </figure>
  );
}
