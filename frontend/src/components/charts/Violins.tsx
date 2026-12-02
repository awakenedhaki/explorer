import { scaleBand, scaleLinear } from 'd3-scale';

import { violinPath } from '../../lib/charts';
import type { ExpressionSummary } from '../../state/summaries';

const HEIGHT = 120;
const BAND = 34;
const LEFT = 44;
const number = new Intl.NumberFormat('en', { maximumSignificantDigits: 3 });

/**
 * One panel per gene, one violin per group, drawn from histograms with bin
 * edges shared by the groups. Widths are scaled per group.
 */
export function Violins({ data, source }: { data: ExpressionSummary; source: string }) {
  const width = LEFT + data.groups.length * BAND;
  const x = scaleBand().domain(data.groups).range([LEFT, width]);
  return (
    <figure className="chart" data-testid="violins">
      <figcaption>Distribution per group. Values from {source}.</figcaption>
      {data.genes.map((gene, j) => {
        const edges = data.edges[j] ?? [0, 1];
        const lo = edges[0] ?? 0;
        const hi = edges[edges.length - 1] ?? 1;
        const y = scaleLinear()
          .domain([lo, hi])
          .range([HEIGHT - 6, 6]);
        return (
          <svg
            key={gene}
            viewBox={`0 0 ${width} ${HEIGHT + 16}`}
            role="img"
            aria-label={`Violins of ${gene}`}
          >
            <text x={0} y={10} className="chart-label">
              {gene}
            </text>
            <text x={LEFT - 4} y={y(lo)} textAnchor="end" className="chart-tick">
              {number.format(lo)}
            </text>
            <text x={LEFT - 4} y={y(hi) + 8} textAnchor="end" className="chart-tick">
              {number.format(hi)}
            </text>
            {data.groups.map((group, i) => (
              <path
                key={group}
                data-testid="violin"
                transform={`translate(${(x(group) ?? 0) + BAND / 2}, 0)`}
                d={violinPath(data.counts[i]?.[j] ?? [], edges, BAND / 2 - 3, y)}
                className="violin"
              >
                <title>{`${gene} in ${group}: ${data.n_cells[i]} cells`}</title>
              </path>
            ))}
          </svg>
        );
      })}
    </figure>
  );
}
