import { Modal } from '@carbon/react';

import { Swatch } from '../../components/Legend';
import { shade } from '../../lib/diverging';
import { categoryColour } from '../../lib/palettes';
import { useView } from '../../state/view';
import { violinPath, type Clustering, type ClusteringData, type Purity } from './data';

const number = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const CELL = 30;
const LABEL = 30;
/** With more clusters than this, the numbers would not be readable. */
const MOST_NUMBERS = 30;
/** log2 ratios beyond this have the strongest colour. */
const STRONGEST = 6;
const VIOLIN = 120;

interface Props {
  clustering: Clustering;
  facts: ClusteringData['facts'];
  onClose: () => void;
}

/** How the clusters of one resolution are linked, mixed and made up. */
export function ClusterDetails({ clustering, facts, onClose }: Props) {
  return (
    <Modal
      open
      passiveModal
      size="lg"
      modalHeading={`Clusters of ${clustering.name}`}
      onRequestClose={onClose}
      className="cluster-details"
      data-testid="cluster-details"
    >
      <ClusterPlots clustering={clustering} facts={facts} />
    </Modal>
  );
}

/** What the window shows, which a report has too. */
export function ClusterPlots({ clustering, facts }: Omit<Props, 'onClose'>) {
  const { sizes, ratio, purity, samples } = clustering;
  const sampled = facts.purity_cells < facts.cells;
  return (
    <>
      <h4>Links between clusters</h4>
      {ratio === null ? (
        <p className="summary-hint">Not shown for {number.format(sizes.length)} clusters.</p>
      ) : (
        <>
          <p className="summary-hint">
            log2 of observed over expected link weight. Well separated clusters are blue on the
            diagonal, for many links within them, and orange elsewhere. A dash means no links.
          </p>
          <Links ratio={ratio} />
        </>
      )}
      <h4>Neighbourhood purity</h4>
      <p className="summary-hint">
        For each cell, the share of its surroundings that is in its own cluster, with all clusters
        weighted alike. Values near 1 mean little mixing. The line is the median. Surroundings reach
        as far as the {facts.purity_neighbors}th neighbour of a typical cell.
        {sampled &&
          ` Measured on a random ${number.format(facts.purity_cells)} of ${number.format(facts.cells)} cells.`}
      </p>
      <Violins purity={purity} />
      {samples !== null && facts.samples !== null && (
        <>
          <h4>Samples in each cluster</h4>
          <Samples counts={samples} names={facts.samples} />
        </>
      )}
    </>
  );
}

function Links({ ratio }: { ratio: (number | null)[][] }) {
  const n = ratio.length;
  const side = LABEL + n * CELL;
  return (
    <div className="wide-chart" role="group" aria-label="Links between clusters" tabIndex={0}>
      <svg
        viewBox={`0 0 ${side} ${side}`}
        style={{ width: Math.min(side, 900) }}
        role="img"
        aria-label="Links between each pair of clusters; the least separated are listed in the panel"
      >
        {ratio.map((row, i) => (
          <g key={i}>
            <text x={LABEL - 6} y={LABEL + (i + 0.5) * CELL} className="axis-end">
              {i}
            </text>
            <text x={LABEL + (i + 0.5) * CELL} y={LABEL - 10} className="axis-middle">
              {i}
            </text>
            {row.map((value, j) => (
              <g key={j} transform={`translate(${LABEL + j * CELL}, ${LABEL + i * CELL})`}>
                <title>{`${i} and ${j}: ${value === null ? 'no links' : value.toFixed(2)}`}</title>
                <rect
                  width={CELL - 1}
                  height={CELL - 1}
                  style={{ fill: shade(value === null ? null : value / STRONGEST) }}
                />
                {n <= MOST_NUMBERS && (
                  <text x={CELL / 2} y={CELL / 2} className="axis-middle">
                    {value === null ? '–' : value.toFixed(1)}
                  </text>
                )}
              </g>
            ))}
          </g>
        ))}
      </svg>
    </div>
  );
}

function Violins({ purity }: { purity: Purity[] }) {
  const width = LABEL + purity.length * CELL;
  const y = (value: number) => VIOLIN * (1 - value);
  return (
    <div className="wide-chart" role="group" aria-label="Neighbourhood purity" tabIndex={0}>
      <svg
        viewBox={`0 -8 ${width} ${VIOLIN + 28}`}
        style={{ width: Math.min(width * 1.2, 900) }}
        role="img"
        aria-label={`Median purity of each cluster: ${purity
          .map((p, i) => `${i}, ${p.quartiles ? p.quartiles[1].toFixed(2) : 'not measured'}`)
          .join('; ')}`}
      >
        {[0, 0.5, 1].map((value) => (
          <g key={value}>
            <text x={LABEL - 6} y={y(value)} className="axis-end">
              {value}
            </text>
            <line x1={LABEL} x2={width} y1={y(value)} y2={y(value)} className="grid" />
          </g>
        ))}
        {purity.map(({ cells, histogram, quartiles }, i) => (
          <g key={i} transform={`translate(${LABEL + i * CELL}, 0)`}>
            <title>
              {quartiles
                ? `Cluster ${i}: median ${quartiles[1].toFixed(2)}, half between ${quartiles[0].toFixed(2)} and ${quartiles[2].toFixed(2)}; ${number.format(cells)} cells`
                : `Cluster ${i}: no cell was measured`}
            </title>
            <rect className="hit" width={CELL} height={VIOLIN} />
            <path
              className="violin"
              transform="translate(2, 0)"
              d={violinPath(histogram, CELL - 4, VIOLIN)}
            />
            {quartiles && (
              <line
                x1={4}
                x2={CELL - 4}
                y1={y(quartiles[1])}
                y2={y(quartiles[1])}
                className="median"
              />
            )}
            <text x={CELL / 2} y={VIOLIN + 12} className="axis-middle">
              {i}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function Samples({ counts, names }: { counts: number[][]; names: string[] }) {
  const dark = useView((s) => s.dark);
  return (
    <>
      <ul className="compare-key">
        {names.map((name, i) => (
          <li key={name}>
            <Swatch rgb={categoryColour(i, dark)} />
            {name}
          </li>
        ))}
      </ul>
      <table className="chart-table sample-bars">
        <thead>
          <tr>
            <th scope="col">Cluster</th>
            <th scope="col">Cells</th>
            <th scope="col">Largest sample</th>
            <th scope="col">Share of each sample</th>
          </tr>
        </thead>
        <tbody>
          {counts.map((row, cluster) => {
            const total = row.reduce((a, b) => a + b, 0);
            const largest = row.indexOf(Math.max(...row));
            return (
              <tr key={cluster}>
                <th scope="row">{cluster}</th>
                <td>{number.format(total)}</td>
                <td>
                  {names[largest]} ({percent.format((row[largest] ?? 0) / total)})
                </td>
                <td>
                  <div className="stacked" aria-hidden>
                    {row.map((count, i) => (
                      <span
                        key={i}
                        title={`${names[i]}: ${number.format(count)} (${percent.format(count / total)})`}
                        style={{
                          width: `${(100 * count) / total}%`,
                          background: `rgb(${categoryColour(i, dark).join(',')})`,
                        }}
                      />
                    ))}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
