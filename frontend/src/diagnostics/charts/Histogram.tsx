import { position, valueAt, type LogHistogram } from './logScale';

const number = new Intl.NumberFormat();
const short = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
const WIDTH = 220;
const HEIGHT = 56;

interface Props {
  title: string;
  caption: string;
  histogram: LogHistogram;
  sample: number;
  /** Values to mark with a line. */
  lines?: (number | null)[];
}

/** One sample's histogram on a log scale. */
export function Histogram({ title, caption, histogram, sample, lines = [] }: Props) {
  const counts = histogram.counts[sample] ?? [];
  const most = Math.max(1, ...counts);
  const step = WIDTH / counts.length;
  const at = (fraction: number) => short.format(valueAt(fraction, histogram));
  return (
    <figure className="log-histogram">
      <figcaption>
        <strong>{title}</strong> {caption}
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`${title}. ${caption}`}>
        {counts.map((count, i) => {
          const height = (count / most) * (HEIGHT - 4);
          return (
            <g key={i}>
              <title>
                {`${at(i / counts.length)} to ${at((i + 1) / counts.length)}: ` +
                  `${number.format(count)} cells`}
              </title>
              <rect className="hit" x={i * step} width={step} height={HEIGHT} />
              <rect x={i * step} y={HEIGHT - height} width={step - 0.7} height={height} />
            </g>
          );
        })}
        {lines.map((value, i) => {
          const x = position(value, histogram);
          return x !== null && <line key={i} x1={x * WIDTH} x2={x * WIDTH} y1={0} y2={HEIGHT} />;
        })}
      </svg>
      <div className="chart-axis">
        <span>{at(0)}</span>
        <span>log scale</span>
        <span>{at(1)}</span>
      </div>
    </figure>
  );
}
