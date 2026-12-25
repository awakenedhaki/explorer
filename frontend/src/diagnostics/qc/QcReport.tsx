import { Dropdown } from '@carbon/react';
import { useState } from 'react';

import { label } from '../../lib/schema';
import { DensityPlot } from './DensityPlot';
import { position, valueAt, worstSample, type Histogram, type QcData } from './data';

const number = new Intl.NumberFormat();
const short = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

/** `low_counts` as `Low counts`. */
const reasonTitle = (reason: string) => label(reason).replace(/ mt$/, ' mitochondrial %');

/** How many cells each sample lost and why, and where its limits lie. */
export function QcReport({ data }: { data: QcData }) {
  const { samples, removed, histograms, density, facts } = data;
  const [sample, setSample] = useState(() => worstSample(removed));
  return (
    <div className="qc-report" data-testid="qc-report">
      <h4>Cells removed</h4>
      <Removed samples={samples} removed={removed} />
      {facts.force_keep && (
        <p className="summary-hint">
          {number.format(facts.force_keep.cells)} cells of “{facts.force_keep.name}” are kept;{' '}
          {number.format(facts.force_keep.restored)} of them would have been removed.
        </p>
      )}
      <p className="summary-hint">
        {number.format(facts.genes_passing)} of {number.format(facts.genes)} genes pass.
        Mitochondrial genes found: {number.format(facts.mt_genes)}.
      </p>
      <h4>Distributions</h4>
      {samples.length > 1 && (
        <Dropdown
          id="qc-sample"
          size="sm"
          titleText="Sample"
          label="Choose a sample"
          items={samples.map((_, i) => i)}
          itemToString={(i) => (i === null ? '' : (samples[i] ?? ''))}
          selectedItem={sample}
          onChange={({ selectedItem }) => selectedItem !== null && setSample(selectedItem)}
        />
      )}
      {histograms.map((histogram) => (
        <Distribution key={histogram.metric} histogram={histogram} sample={sample} />
      ))}
      {density && <DensityPlot density={density} />}
    </div>
  );
}

function Removed({ samples, removed }: Pick<QcData, 'samples' | 'removed'>) {
  const reasons = Object.entries(removed.reasons);
  return (
    <>
      {/* Focusable, so the keyboard can scroll it. */}
      <div className="qc-removed" tabIndex={0} role="region" aria-label="Cells removed per sample">
        <table className="chart-table">
          <thead>
            <tr>
              <th scope="col">Sample</th>
              <th scope="col">Removed</th>
              <th scope="col">Share</th>
              {reasons.map(([reason]) => (
                <th scope="col" key={reason}>
                  {reasonTitle(reason)}
                </th>
              ))}
              <th scope="col">Cells</th>
            </tr>
          </thead>
          <tbody>
            {samples.map((sample, i) => (
              <tr key={sample}>
                <th scope="row">{sample}</th>
                <td>{number.format(removed.removed[i] ?? 0)}</td>
                <td>{percent.format((removed.removed[i] ?? 0) / (removed.cells[i] ?? 1))}</td>
                {reasons.map(([reason, counts]) => (
                  <td key={reason}>{number.format(counts[i] ?? 0)}</td>
                ))}
                <td>{number.format(removed.cells[i] ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {reasons.length > 1 && (
        <p className="summary-hint">
          Scroll the table sideways for each reason. A cell can fail for more than one.
        </p>
      )}
    </>
  );
}

const WIDTH = 220;
const HEIGHT = 56;

/** One sample's histogram of one metric, with a line at each limit. */
function Distribution({ histogram, sample }: { histogram: Histogram; sample: number }) {
  const { title, range } = histogram;
  const counts = histogram.counts[sample] ?? [];
  const lower = histogram.lower[sample] ?? null;
  const upper = histogram.upper[sample] ?? null;
  const most = Math.max(1, ...counts);
  const step = WIDTH / counts.length;
  const limits = [
    ...(lower === null ? [] : [`below ${short.format(lower)}`]),
    ...(upper === null ? [] : [`above ${short.format(upper)}`]),
  ];
  const caption = limits.length > 0 ? `Fails ${limits.join(' or ')}` : 'No limit';
  return (
    <figure className="qc-histogram">
      <figcaption>
        <strong>{title}</strong> {caption}
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`${title}. ${caption}`}>
        {counts.map((count, i) => {
          const from = short.format(valueAt(i / counts.length, range));
          const to = short.format(valueAt((i + 1) / counts.length, range));
          const height = (count / most) * (HEIGHT - 4);
          return (
            <g key={i}>
              <title>{`${from} to ${to}: ${number.format(count)} cells`}</title>
              <rect className="hit" x={i * step} width={step} height={HEIGHT} />
              <rect x={i * step} y={HEIGHT - height} width={step - 0.7} height={height} />
            </g>
          );
        })}
        {[lower, upper].map((limit, i) => {
          const at = position(limit, range);
          return at !== null && <line key={i} x1={at * WIDTH} x2={at * WIDTH} y1={0} y2={HEIGHT} />;
        })}
      </svg>
      <div className="qc-axis">
        <span>{short.format(valueAt(0, range))}</span>
        <span>log scale</span>
        <span>{short.format(valueAt(1, range))}</span>
      </div>
    </figure>
  );
}
