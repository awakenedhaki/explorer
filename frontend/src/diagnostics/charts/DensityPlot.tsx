import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';

import { cssGradient, LUTS } from '../../lib/colourmaps';
import { useReport } from '../../report/context';
import { BinsSvg } from './BinsSvg';
import { colourLimit, valueAt, type LogDensity, type LogRange } from './logScale';

const number = new Intl.NumberFormat();
const short = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

interface Props {
  title: string;
  density: LogDensity;
  xTitle: string;
  yTitle: string;
  /** What each bin is coloured by, from 0. */
  colours: number[];
  colourTitle: string;
  formatColour: (value: number) => string;
  /** What to say of a bin besides its cells. */
  describe?: (bin: number) => string;
}

/** Two values of every cell, a pixel per bin, on log scales. */
export function DensityPlot(props: Props) {
  const { title, density, xTitle, yTitle, colours, colourTitle, formatColour, describe } = props;
  const { bins, x, y, cells } = density;
  const xScale = { range: density.x_range, offset: density.x_offset };
  const yScale = { range: density.y_range, offset: 1 };
  const report = useReport();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const limit = useMemo(() => colourLimit(colours), [colours]);
  const at = useMemo(
    () => new Map(x.map((column, i) => [(y[i] as number) * bins + column, i])),
    [x, y, bins],
  );

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const image = context.createImageData(bins, bins);
    colours.forEach((value, i) => {
      const entry = 3 * Math.round(255 * Math.min(1, value / limit));
      const pixel = 4 * ((bins - 1 - (y[i] as number)) * bins + (x[i] as number));
      image.data.set([...LUTS.viridis.subarray(entry, entry + 3), 255], pixel);
    });
    context.putImageData(image, 0, 0);
  }, [bins, x, y, colours, limit]);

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

  const middle = (bin: number | undefined, scale: LogRange) =>
    short.format(valueAt(((bin ?? 0) + 0.5) / bins, scale));
  const label = `${title}, coloured by ${colourTitle}`;
  return (
    <figure className="square-plot" data-testid="density-plot">
      <figcaption>
        <strong>{title}</strong> All samples, log scales
      </figcaption>
      <div className="square-plot-y">
        <span>{short.format(valueAt(1, yScale))}</span>
        <span>{yTitle} ↑</span>
        <span>{short.format(valueAt(0, yScale))}</span>
      </div>
      {report ? (
        <BinsSvg bins={bins} x={x} y={y} colours={colours} label={label} />
      ) : (
        <canvas
          ref={canvas}
          width={bins}
          height={bins}
          role="img"
          aria-label={label}
          onPointerMove={find}
          onPointerLeave={() => setHovered(null)}
        />
      )}
      <div className="chart-axis">
        <span>{short.format(valueAt(0, xScale))}</span>
        <span>{xTitle} →</span>
        <span>{short.format(valueAt(1, xScale))}</span>
      </div>
      <p className="chart-readout" hidden={report !== null}>
        {hovered === null
          ? 'Point at the plot to read it.'
          : `About ${middle(x[hovered], xScale)} ${xTitle}, ${middle(y[hovered], yScale)} ${yTitle}: ` +
            `${number.format(cells[hovered] ?? 0)} cells${describe ? `, ${describe(hovered)}` : ''}`}
      </p>
      <div className="colour-bar" style={{ background: cssGradient('viridis') }} aria-hidden />
      <div className="chart-axis">
        <span>{formatColour(0)}</span>
        <span>{colourTitle}</span>
        <span>≥ {formatColour(limit)}</span>
      </div>
    </figure>
  );
}
