import { Dropdown } from '@carbon/react';
import { memo, useState } from 'react';

interface Genes {
  gene: string[];
  loading: number[];
}

/** What `workflow/steps/pca.py` reports. */
export interface PcaData {
  variance_ratio: number[];
  /** The leading components, with the genes that weigh most in each. */
  loadings: { positive: Genes; negative: Genes }[];
  /** A row per metric and a value per component; null where it cannot be computed. */
  correlations: { metrics: string[]; values: (number | null)[][] };
  facts: { cells: number; genes: number; values: string; scaled: boolean };
}

const number = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
/** Two decimals, with no minus before a value that rounds to 0. */
const two = (value: number) => (Math.round(value * 100) / 100 || 0).toFixed(2);

function runningSum(values: number[]): number[] {
  let sum = 0;
  return values.map((value) => (sum += value));
}

/** How much each component explains, which genes make it, and what it follows. */
export const PcaReport = memo(function PcaReport({ data }: { data: PcaData }) {
  const { variance_ratio, loadings, correlations, facts } = data;
  const cumulative = runningSum(variance_ratio);
  return (
    <div className="step-report" data-testid="pca-report">
      <p className="summary-hint">
        {number.format(facts.cells)} cells and {number.format(facts.genes)} genes, from{' '}
        {facts.values}
        {facts.scaled && ', scaled'}. Cells that failed quality control have no position.
      </p>
      <h4>Variance explained</h4>
      <Bars title="Each component" values={variance_ratio} />
      <Bars title="Up to each component" values={cumulative} />
      <h4>Genes with the largest loadings</h4>
      <Loadings loadings={loadings} />
      <h4>Correlation with cell quality</h4>
      <Correlations {...correlations} />
    </div>
  );
});

const WIDTH = 220;
const HEIGHT = 64;

function Bars({ title, values }: { title: string; values: number[] }) {
  const most = Math.max(...values);
  const step = WIDTH / values.length;
  return (
    <figure className="log-histogram">
      <figcaption className="chart-axis">
        <strong>{title}</strong>
        <span>0 to {percent.format(most)}</span>
      </figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`${title}: ${values.map((v, i) => `${i + 1}, ${percent.format(v)}`).join('; ')}`}
      >
        {values.map((value, i) => {
          const height = (value / most) * HEIGHT;
          return (
            <g key={i}>
              <title>{`Component ${i + 1}: ${percent.format(value)}`}</title>
              <rect className="hit" x={i * step} width={step} height={HEIGHT} />
              <rect x={i * step} y={HEIGHT - height} width={step * 0.8} height={height} />
            </g>
          );
        })}
      </svg>
      <div className="chart-axis">
        <span>1</span>
        <span>component</span>
        <span>{values.length}</span>
      </div>
    </figure>
  );
}

function Loadings({ loadings }: { loadings: PcaData['loadings'] }) {
  const names = loadings.map((_, i) => `Component ${i + 1}`);
  const [chosen, setChosen] = useState(0);
  const { positive, negative } = loadings[chosen] as PcaData['loadings'][number];
  const rows = Math.max(positive.gene.length, negative.gene.length);
  const cells = ({ gene, loading }: Genes, i: number) => (
    <>
      <td className="gene">{gene[i]}</td>
      <td>{loading[i] !== undefined && two(loading[i])}</td>
    </>
  );
  return (
    <>
      <Dropdown
        id="pca-component"
        size="sm"
        titleText="Component"
        label="Choose a component"
        items={names}
        selectedItem={names[chosen] ?? null}
        onChange={({ selectedItem }) => selectedItem && setChosen(names.indexOf(selectedItem))}
      />
      <table className="chart-table loadings">
        <thead>
          <tr>
            <th scope="col" colSpan={2}>
              Positive
            </th>
            <th scope="col" colSpan={2}>
              Negative
            </th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i}>
              {cells(positive, i)}
              {cells(negative, i)}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** Blue for positive and orange for negative, stronger as it nears 1. */
function shade(value: number | null): string | undefined {
  if (value === null) return undefined;
  const rgb = value > 0 ? '69 137 255' : '255 131 43';
  return `rgb(${rgb} / ${(0.6 * Math.abs(value)).toFixed(3)})`;
}

function Correlations({ metrics, values }: PcaData['correlations']) {
  const components = values[0]?.length ?? 0;
  return (
    <>
      <p className="summary-hint">
        Spearman’s correlation, from −1 to 1. Blue is positive, orange negative.
      </p>
      <table className="chart-table correlations">
        <thead>
          <tr>
            <th scope="col">
              <abbr title="Component">PC</abbr>
            </th>
            {metrics.map((metric) => (
              <th scope="col" key={metric}>
                {metric.replace('Mitochondrial', 'Mito.')}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: components }, (_, i) => (
            <tr key={i}>
              <th scope="row">{i + 1}</th>
              {values.map((row, metric) => (
                <td key={metric} style={{ background: shade(row[i] ?? null) }}>
                  {row[i] == null ? '–' : two(row[i])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
