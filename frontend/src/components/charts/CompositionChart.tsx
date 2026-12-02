import { scaleLinear } from 'd3-scale';

import { segments } from '../../lib/charts';
import type { Composition } from '../../state/summaries';

const WIDTH = 280;
const BAR = 22;
const LABEL = 70;
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
const number = new Intl.NumberFormat();

/** The selection's composition beside all cells', as 100% stacked bars. */
export function CompositionChart({ data, dark }: { data: Composition; dark: boolean }) {
  const x = scaleLinear().domain([0, 1]).range([LABEL, WIDTH]);
  const selected = segments(data.selected, data.selected_missing, data.categories, dark);
  const all = segments(data.total, data.total_missing, data.categories, dark);
  const bars = [
    { name: 'Selection', parts: selected },
    { name: 'All cells', parts: all },
  ];
  return (
    <figure className="chart" data-testid="composition-chart">
      <svg
        viewBox={`0 0 ${WIDTH} ${bars.length * (BAR + 8)}`}
        role="img"
        aria-label={`Composition by ${data.column}`}
      >
        {bars.map((bar, row) => (
          <g key={bar.name} transform={`translate(0, ${row * (BAR + 8)})`}>
            <text x={0} y={BAR / 2} dominantBaseline="middle" className="chart-label">
              {bar.name}
            </text>
            {bar.parts.map((part) => (
              <rect
                key={part.label}
                x={x(part.start)}
                width={Math.max(0, x(part.start + part.share) - x(part.start))}
                height={BAR}
                fill={`rgb(${part.colour.join(',')})`}
              >
                <title>{`${part.label}: ${number.format(part.count)} (${percent.format(part.share)})`}</title>
              </rect>
            ))}
          </g>
        ))}
      </svg>
      <table className="chart-table">
        <thead>
          <tr>
            <th scope="col">{data.column}</th>
            <th scope="col">Selection</th>
            <th scope="col">All cells</th>
          </tr>
        </thead>
        <tbody>
          {selected.map((part, i) => (
            <tr key={part.label}>
              <th scope="row">{part.label}</th>
              <td>
                {number.format(part.count)} ({percent.format(part.share)})
              </td>
              <td>
                {number.format(all[i]?.count ?? 0)} ({percent.format(all[i]?.share ?? 0)})
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
