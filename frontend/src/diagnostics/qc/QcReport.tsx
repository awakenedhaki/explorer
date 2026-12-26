import { label } from '../../lib/schema';
import { useReport } from '../../report/context';
import { DensityPlot } from '../charts/DensityPlot';
import { Histogram } from '../charts/Histogram';
import { PerSample } from '../charts/PerSample';
import { worstSample, type Metric, type QcData } from './data';

const number = new Intl.NumberFormat();
const short = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

/** `low_counts` as `Low counts`. */
const reasonTitle = (reason: string) => label(reason).replace(/ mt$/, ' mitochondrial %');

/** How many cells each sample lost and why, and where its limits lie. */
export function QcReport({ data }: { data: QcData }) {
  const { samples, removed, histograms, density, facts } = data;
  return (
    <div className="step-report" data-testid="qc-report">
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
      <PerSample id="qc-sample" samples={samples} first={worstSample(removed)}>
        {(sample) =>
          histograms.map((metric) => (
            <Distribution key={metric.metric} metric={metric} sample={sample} />
          ))
        }
      </PerSample>
      {density && (
        <DensityPlot
          title="Counts and genes detected"
          density={density}
          xTitle="counts"
          yTitle="genes"
          colours={density.percent_mt}
          colourTitle="median mitochondrial"
          formatColour={(value) => `${short.format(value)}%`}
          describe={(bin) => `${short.format(density.percent_mt[bin] ?? 0)}% mitochondrial`}
        />
      )}
    </div>
  );
}

function Removed({ samples, removed }: Pick<QcData, 'samples' | 'removed'>) {
  const reasons = Object.entries(removed.reasons);
  const report = useReport();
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
          {!report && 'Scroll the table sideways for each reason. '}A cell can fail for more than
          one reason.
        </p>
      )}
    </>
  );
}

/** One sample's histogram of one metric, with a line at each limit. */
function Distribution({ metric, sample }: { metric: Metric; sample: number }) {
  const lower = metric.lower[sample] ?? null;
  const upper = metric.upper[sample] ?? null;
  const limits = [
    ...(lower === null ? [] : [`below ${short.format(lower)}`]),
    ...(upper === null ? [] : [`above ${short.format(upper)}`]),
  ];
  return (
    <Histogram
      title={metric.title}
      caption={limits.length > 0 ? `Fails ${limits.join(' or ')}` : 'No limit'}
      histogram={metric}
      sample={sample}
      lines={[lower, upper]}
    />
  );
}
