import { Button, Dropdown } from '@carbon/react';
import { memo, useState } from 'react';

import { stepColumn } from '../../lib/outputs';
import { useReport } from '../../report/context';
import { useDataset } from '../../state/dataset';
import { useView } from '../../state/view';
import { useWorkflow } from '../../state/workflow';
import { ClusterDetails, ClusterPlots } from './ClusterDetails';
import { openResolution, type Clustering, type ClusteringData } from './data';

const number = new Intl.NumberFormat();
const three = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

/** How many clusters each resolution gives, and a closer look at one of them. */
export const ClusteringReport = memo(function ClusteringReport({ data }: { data: ClusteringData }) {
  const { results } = data;
  const report = useReport();
  const run = useWorkflow((s) => s.run?.name ?? '');
  const picked = useWorkflow((s) => s.resolutions[run]);
  const lookAt = useWorkflow((s) => s.lookAt);
  const [open, setOpen] = useState(false);
  const columns = useDataset((s) => s.info?.columns);
  const pickColumn = useView((s) => s.pickColumn);
  const chosen = openResolution(results, picked);
  if (chosen === undefined) return null;
  const column = columns && stepColumn({ columns }, 'clustering', chosen.name);
  return (
    <div className="step-report" data-testid="clustering-report">
      <table className="chart-table">
        <thead>
          <tr>
            <th scope="col">Resolution</th>
            <th scope="col">Clusters</th>
            <th scope="col">Modularity</th>
          </tr>
        </thead>
        <tbody>
          {results.map((result) => (
            <tr key={result.name}>
              <th scope="row">{result.resolution}</th>
              <td>{number.format(result.sizes.length)}</td>
              <td>{three.format(result.modularity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="summary-hint">
        Modularity is the share of links inside clusters, less that expected by chance. The highest
        is not always the most useful.
      </p>
      {report ? (
        results.map((result) => (
          <section key={result.name} className="cluster-details">
            <h4>{result.name}</h4>
            <Sizes sizes={result.sizes} />
            <Closest closest={result.closest} />
            <ClusterPlots clustering={result} facts={data.facts} />
          </section>
        ))
      ) : (
        <>
          <Dropdown
            id="clustering-chosen"
            size="sm"
            titleText="Look closer at"
            label="Choose a clustering"
            items={results.map((r) => r.name)}
            selectedItem={chosen.name}
            onChange={({ selectedItem }) => selectedItem && lookAt(run, selectedItem)}
          />
          <Sizes sizes={chosen.sizes} />
          <Closest closest={chosen.closest} />
          <div className="report-actions">
            <Button
              size="sm"
              kind="tertiary"
              disabled={!column}
              onClick={() => column && void pickColumn(column)}
            >
              Colour cells
            </Button>
            <Button size="sm" kind="tertiary" onClick={() => setOpen(true)}>
              Show details
            </Button>
          </div>
        </>
      )}
      {open && (
        <ClusterDetails clustering={chosen} facts={data.facts} onClose={() => setOpen(false)} />
      )}
    </div>
  );
});

const WIDTH = 220;
const HEIGHT = 64;

function Sizes({ sizes }: { sizes: number[] }) {
  const most = Math.max(...sizes);
  const step = WIDTH / sizes.length;
  return (
    <figure className="log-histogram">
      <figcaption className="chart-axis">
        <strong>Cells in each cluster</strong>
        <span>0 to {number.format(most)}</span>
      </figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`Cells in each cluster: ${sizes.map((n, i) => `${i}, ${number.format(n)}`).join('; ')}`}
      >
        {sizes.map((size, i) => {
          const height = (size / most) * HEIGHT;
          return (
            <g key={i}>
              <title>{`Cluster ${i}: ${number.format(size)} cells`}</title>
              <rect className="hit" x={i * step} width={step} height={HEIGHT} />
              <rect x={i * step} y={HEIGHT - height} width={step * 0.8} height={height} />
            </g>
          );
        })}
      </svg>
      <div className="chart-axis">
        <span>0</span>
        <span>cluster</span>
        <span>{sizes.length - 1}</span>
      </div>
    </figure>
  );
}

function Closest({ closest }: { closest: Clustering['closest'] }) {
  if (closest.length === 0) return null;
  return (
    <>
      <h4>Least separated clusters</h4>
      <table className="chart-table">
        <thead>
          <tr>
            <th scope="col">Clusters</th>
            <th scope="col">Links, observed / expected</th>
          </tr>
        </thead>
        <tbody>
          {closest.map(({ pair, ratio }) => (
            <tr key={pair.join()}>
              <th scope="row">{pair.join(' and ')}</th>
              <td>{three.format(2 ** ratio)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
