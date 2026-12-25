import { memo, useMemo, useState } from 'react';

import { DensityPlot } from '../charts/DensityPlot';
import { GeneScatter } from '../charts/GeneScatter';
import { Histogram } from '../charts/Histogram';
import type { LogDensity, LogHistogram } from '../charts/logScale';
import { SamplePicker } from '../charts/SamplePicker';

/** What `workflow/steps/normalise.py` reports. */
export interface NormaliseData {
  samples: string[];
  size_factors: LogHistogram;
  density: LogDensity | null;
  residual_variance?: { mean: number[]; variance: number[] };
  facts: {
    method: string;
    layer: string | null;
    cells: number;
    genes: number;
    target_sum: number;
    clip: number | null;
  };
}

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

/** How size factors are spread, and how residual variance follows expression. */
export const NormaliseReport = memo(function NormaliseReport({ data }: { data: NormaliseData }) {
  const { samples, size_factors, density, residual_variance, facts } = data;
  const [sample, setSample] = useState(0);
  // On a log scale, so that the few fullest bins do not hide the rest.
  const crowd = useMemo(() => density?.cells.map(Math.log10) ?? [], [density]);
  return (
    <div className="step-report" data-testid="normalise-report">
      <p className="summary-hint">
        {number.format(facts.cells)} cells and {number.format(facts.genes)} genes from{' '}
        {facts.layer ?? 'the main matrix'}, scaled to {number.format(facts.target_sum)} counts per
        cell.
        {facts.clip !== null && ` Residuals are limited to ±${number.format(facts.clip)}.`} Markers
        and cell identification use the log-normalised values.
      </p>
      <h4>Size factors</h4>
      <SamplePicker id="normalise-sample" samples={samples} sample={sample} onChange={setSample} />
      <Histogram
        title="Cells by size factor"
        caption="1 is a cell with the target total"
        histogram={size_factors}
        sample={sample}
        lines={[1]}
      />
      {density && (
        <DensityPlot
          title="Size factor and genes detected"
          density={density}
          xTitle="size factor"
          yTitle="genes"
          colours={crowd}
          colourTitle="cells, log scale"
          formatColour={(value) => number.format(10 ** value)}
        />
      )}
      {residual_variance && (
        <GeneScatter
          title="Residual variance and expression"
          caption="A gene that varies only by chance is near the line at 1. Log scales"
          xTitle="mean counts"
          yTitle="variance"
          x={residual_variance.mean}
          y={residual_variance.variance}
          logX
          logY
          line={1}
        />
      )}
    </div>
  );
});
