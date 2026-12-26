import { useEffect, useRef } from 'react';

import { useReport } from '../../report/context';
import { useView } from '../../state/view';
import { extent, withoutOverlap } from './logScale';
import { squares } from './pixels';

const short = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 2 });
/** Pixels of the canvas; it is drawn at about half this size. */
const SIZE = 440;
const MARGIN = 10;
/** Of the points by their value in `selected`. */
const COLOURS = ['--cds-icon-secondary', '--cds-interactive', '--cds-text-primary'];

export interface GeneLabel {
  gene: string;
  x: number;
  y: number;
}

interface Props {
  title: string;
  caption: string;
  xTitle: string;
  yTitle: string;
  x: number[];
  y: number[];
  logX?: boolean;
  logY?: boolean;
  /** 1 for each point to draw in colour, over the others; 2 for dark, over those. */
  selected?: number[];
  /** Best first; one that would cover an earlier one is left out. */
  labels?: GeneLabel[];
  /** A value of `y` to mark with a line. */
  line?: number;
}

/** A point per gene. */
export function GeneScatter(props: Props) {
  const { title, caption, xTitle, yTitle, x, y, selected, labels, line } = props;
  const { logX = false, logY = false } = props;
  const report = useReport();
  const canvas = useRef<HTMLCanvasElement>(null);
  useView((s) => s.dark); // draws again, in the new theme's colours, when it changes
  const scaleX = logX ? Math.log10 : (v: number) => v;
  const scaleY = logY ? Math.log10 : (v: number) => v;
  const [left, right] = extent(x.map(scaleX).filter(Number.isFinite));
  const [bottom, top] = extent(y.map(scaleY).filter(Number.isFinite));

  const span = SIZE - 2 * MARGIN;
  const px = (v: number) => MARGIN + ((scaleX(v) - left) / (right - left)) * span;
  const py = (v: number) => SIZE - MARGIN - ((scaleY(v) - bottom) / (top - bottom)) * span;
  /** Where the names go, given how wide each is; those that would overlap are left out. */
  const place = (width: (gene: string) => number) => {
    const boxes = (labels ?? []).map(({ gene, x: gx, y: gy }) => {
      const wide = width(gene) + 4;
      const at = px(gx) + 6;
      const up = Math.min(SIZE - 12, Math.max(12, py(gy)));
      const fits = at + wide <= SIZE;
      return { gene, x: fits ? at : px(gx) - 6 - wide, y: up - 12, width: wide, height: 24 };
    });
    const kept = withoutOverlap(boxes);
    return boxes.filter((_, i) => kept[i]);
  };
  const marked =
    line !== undefined && scaleY(line) >= bottom && scaleY(line) <= top ? py(line) : null;

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const style = getComputedStyle(element);
    const token = (name: string) => style.getPropertyValue(name);
    context.clearRect(0, 0, SIZE, SIZE);
    for (const [chosen, colour] of COLOURS.entries()) {
      context.fillStyle = token(colour);
      context.globalAlpha = chosen ? 0.9 : 0.35;
      x.forEach((value, i) => {
        if ((selected?.[i] ?? 0) !== chosen) return;
        context.fillRect(px(value) - 2, py(y[i] as number) - 2, 4, 4);
      });
    }
    context.globalAlpha = 1;
    if (marked !== null) {
      context.strokeStyle = token('--cds-text-primary');
      context.lineWidth = 2;
      context.setLineDash([8, 4]);
      context.beginPath();
      context.moveTo(0, marked);
      context.lineTo(SIZE, marked);
      context.stroke();
      context.setLineDash([]);
    }
    if (labels) {
      context.font = `22px ${style.fontFamily}`;
      context.textBaseline = 'middle';
      for (const { gene, x: at, y: up } of place((name) => context.measureText(name).width)) {
        context.strokeStyle = token('--cds-layer-02');
        context.lineWidth = 5;
        context.lineJoin = 'round';
        context.strokeText(gene, at, up + 12);
        context.fillStyle = token('--cds-text-primary');
        context.fillText(gene, at, up + 12);
      }
    }
  });

  const label = `${title}. ${caption}`;
  const shown = (value: number, log: boolean) => short.format(log ? 10 ** value : value);
  return (
    <figure className="gene-scatter" data-testid="gene-scatter">
      <figcaption>
        <strong>{title}</strong> {caption}
      </figcaption>
      <div className="chart-axis">
        <span>↑ {yTitle}</span>
        <span>
          {shown(bottom, logY)} to {shown(top, logY)}
        </span>
      </div>
      {report ? (
        <svg className="plot" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={label}>
          {COLOURS.map((colour, chosen) => (
            <path
              key={colour}
              d={squares(
                x.flatMap((value, i) =>
                  (selected?.[i] ?? 0) === chosen
                    ? [[px(value) - 2, py(y[i] as number) - 2] as const]
                    : [],
                ),
                4,
              )}
              style={{ fill: `var(${colour})`, opacity: chosen ? 0.9 : 0.35 }}
            />
          ))}
          {marked !== null && <line x1={0} x2={SIZE} y1={marked} y2={marked} />}
          {/* A letter is about 0.62 as wide as the text is high. */}
          {place((gene) => 0.62 * 22 * gene.length).map(({ gene, x: at, y: up }) => (
            <text key={gene} x={at} y={up + 12}>
              {gene}
            </text>
          ))}
        </svg>
      ) : (
        <canvas ref={canvas} width={SIZE} height={SIZE} role="img" aria-label={label} />
      )}
      <div className="chart-axis">
        <span>{shown(left, logX)}</span>
        <span>{xTitle} →</span>
        <span>{shown(right, logX)}</span>
      </div>
    </figure>
  );
}
