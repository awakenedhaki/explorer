import { scaleBand, scaleLinear, scaleSqrt } from 'd3-scale';

import { cssColour } from '../../lib/colourmaps';
import type { ExpressionSummary } from '../../state/summaries';

const CELL = 28;
const LEFT = 80;
const TOP = 70;
const RIGHT = 40; // room for the last rotated label
const number = new Intl.NumberFormat('en', { maximumSignificantDigits: 3 });
const cell = (m: number[][], i: number, j: number) => m[i]?.[j] ?? 0;

/**
 * One dot per group and gene: its size is the fraction of cells above zero,
 * its colour the mean (viridis, from zero to the largest mean shown).
 */
export function DotPlot({ data, source }: { data: ExpressionSummary; source: string }) {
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
  const colour = scaleLinear().domain([0, top]).range([0, 255]).clamp(true);
  return (
    <figure className="chart" data-testid="dot-plot">
      <figcaption>
        Dot size: fraction of cells above zero. Colour: mean, 0 to {number.format(top)}. Values from{' '}
        {source}.
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Dot plot">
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
            {data.genes.map((gene, j) => (
              <circle
                key={gene}
                data-testid="dot"
                cx={(x(gene) ?? 0) + CELL / 2}
                cy={(y(group) ?? 0) + CELL / 2}
                r={radius(cell(data.fraction, i, j))}
                fill={cssColour('viridis', Math.round(colour(cell(data.mean, i, j))))}
              >
                <title>
                  {`${gene} in ${group}: mean ${number.format(cell(data.mean, i, j))}, ` +
                    `${number.format(100 * cell(data.fraction, i, j))}% above zero, ` +
                    `${data.n_cells[i]} cells`}
                </title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
    </figure>
  );
}
