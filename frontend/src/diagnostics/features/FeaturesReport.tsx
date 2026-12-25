import { memo } from 'react';

import { GeneScatter } from '../charts/GeneScatter';

/** What `workflow/steps/features.py` reports. */
export interface FeaturesData {
  genes: { mean: number[]; score: number[]; selected: number[] };
  /** The best genes, best first. */
  top: { gene: string[]; mean: number[]; score: number[] };
  facts: {
    flavour: 'seurat' | 'pearson_residuals';
    genes: number;
    selected: number;
    technical: number;
    batches: string[] | null;
  };
}

const number = new Intl.NumberFormat();
const short = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

/** Which genes were selected, and how they compare with the rest. */
export const FeaturesReport = memo(function FeaturesReport({ data }: { data: FeaturesData }) {
  const { genes, top, facts } = data;
  const residuals = facts.flavour === 'pearson_residuals';
  const score = residuals ? 'Residual variance' : 'Normalised dispersion';
  return (
    <div className="step-report" data-testid="features-report">
      <p className="summary-hint">
        {number.format(facts.selected)} of {number.format(facts.genes)} genes selected
        {facts.batches && `, ranked within ${number.format(facts.batches.length)} batches`}.{' '}
        Mitochondrial or ribosomal: {number.format(facts.technical)}.
      </p>
      <GeneScatter
        title={`${score} and expression`}
        caption={residuals ? 'Selected genes in blue. Log scales' : 'Selected genes in blue'}
        xTitle={residuals ? 'mean counts' : 'mean, log1p'}
        yTitle={residuals ? 'variance' : 'dispersion'}
        x={genes.mean}
        y={genes.score}
        logX={residuals}
        logY={residuals}
        selected={genes.selected}
        labels={top.gene.map((gene, i) => ({
          gene,
          x: top.mean[i] as number,
          y: top.score[i] as number,
        }))}
      />
      <details>
        <summary>Top {top.gene.length} genes</summary>
        <table className="chart-table">
          <thead>
            <tr>
              <th scope="col">Gene</th>
              <th scope="col">Mean</th>
              <th scope="col">{score}</th>
            </tr>
          </thead>
          <tbody>
            {top.gene.map((gene, i) => (
              <tr key={i}>
                <th scope="row">{gene}</th>
                <td>{short.format(top.mean[i] as number)}</td>
                <td>{short.format(top.score[i] as number)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
});
