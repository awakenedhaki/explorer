import { scaleBand, scaleLinear, scaleSqrt } from 'd3-scale';

import { cssColour } from '../../lib/colourmaps';
import type { ExpressionSummary } from '../../state/summaries';

const CELL = 28;
const LEFT = 80;
const TOP = 70;
const RIGHT = 40; // room for the last rotated label
const number = new Intl.NumberFormat('en', { maximumSignificantDigits: 3 });
const cell = (m: number[][], i: number, j: number) => m[i]?.[j] ?? 0;

interface Props {
  data: Pick<ExpressionSummary, 'groups' | 'genes' | 'mean' | 'fraction' | 'n_cells'>;
  source: string;
  /** Squares coloured by the mean, from zero to each gene's own largest. */
  heatmap?: boolean;
  /** Draw at full size, and scroll, instead of shrinking to fit. */
  scroll?: boolean;
}

/**
 * One dot per group and gene: its size is the fraction of cells above zero,
 * its colour the mean (viridis, from zero to the largest mean shown).
 */
export function DotPlot({ data, source, heatmap = false, scroll = false }: Props) {
  const width = LEFT + data.genes.length * CELL + RIGHT;
  const height = TOP + data.groups.length * CELL;
  const x = scaleBand()
    .domain(data.genes)
    .range([LEFT, width - RIGHT]);
  const y = scaleBand().domain(data.groups).range([TOP, height]);
  const radius = scaleSqrt()
    .domain([0, 1])
    .range([0, CELL / 2 - 2]);
  const top = Math.max(1e-12, ...data.mean.flat());
  const largest = data.genes.map((_, j) =>
    heatmap ? Math.max(1e-12, ...data.mean.map((row) => row[j] ?? 0)) : top,
  );
  const colour = scaleLinear().domain([0, 1]).range([0, 255]).clamp(true);
  return (
    <figure
      className={scroll ? 'chart scroll' : 'chart'}
      data-testid={heatmap ? 'heatmap' : 'dot-plot'}
      tabIndex={scroll ? 0 : undefined} // so that the arrow keys scroll it
    >
      <figcaption>
        {heatmap
          ? 'Colour: mean, from 0 to the highest mean of each gene.'
          : `Dot size: fraction of cells above zero. Colour: mean, 0 to ${number.format(top)}.`}{' '}
        Values from {source}.
      </figcaption>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={scroll ? { width } : undefined}
        role="img"
        aria-label={heatmap ? 'Heatmap' : 'Dot plot'}
      >
        {data.genes.map((gene) => (
          <text
            key={gene}
            className="chart-label"
            transform={`translate(${(x(gene) ?? 0) + CELL / 2}, ${TOP - 6}) rotate(-60)`}
          >
            {gene}
          </text>
        ))}
        {data.groups.map((group, i) => (
          <g key={group}>
            <text
              x={LEFT - 6}
              y={(y(group) ?? 0) + CELL / 2}
              textAnchor="end"
              dominantBaseline="middle"
              className="chart-label"
            >
              {group}
            </text>
            {data.genes.map((gene, j) => {
              const mean = cell(data.mean, i, j);
              const fraction = cell(data.fraction, i, j);
              const fill = cssColour('viridis', Math.round(colour(mean / (largest[j] ?? 1))));
              const [left, up] = [x(gene) ?? 0, y(group) ?? 0];
              return (
                <g key={gene}>
                  <title>
                    {`${gene} in ${group}: mean ${number.format(mean)}, ` +
                      `${number.format(100 * fraction)}% above zero, ${data.n_cells[i]} cells`}
                  </title>
                  {heatmap ? (
                    <rect x={left} y={up} width={CELL - 1} height={CELL - 1} fill={fill} />
                  ) : (
                    <circle
                      data-testid="dot"
                      cx={left + CELL / 2}
                      cy={up + CELL / 2}
                      r={radius(fraction)}
                      fill={fill}
                    />
                  )}
                </g>
              );
            })}
          </g>
        ))}
      </svg>
    </figure>
  );
}
