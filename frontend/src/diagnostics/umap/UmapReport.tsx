import { Button } from '@carbon/react';
import { useState } from 'react';

import { useReport } from '../../report/context';
import { useWorkflow } from '../../state/workflow';
import { BinsSvg } from '../charts/BinsSvg';
import { binPositions } from '../charts/pixels';
import { CompareUmaps } from './CompareUmaps';

/** What `workflow/steps/umap.py` reports. */
export interface UmapData {
  facts: { cells: number; embedding: string; metric?: string };
}

const number = new Intl.NumberFormat();
const BINS = 160;

/** Where the result is, and a way to see both results together. */
export function UmapReport({ data: { facts } }: { data: UmapData }) {
  const run = useWorkflow((s) => s.run);
  const report = useReport();
  const [open, setOpen] = useState(false);
  const compared = `Cells were compared by ${facts.metric ?? 'euclidean'} distance, which is set under Neighbour graph.`;
  const both = ['umap_a', 'umap_b'].every(
    (name) => run?.steps.find((s) => s.name === name)?.outputs != null,
  );
  if (report) {
    const coords = report.umaps[facts.embedding.replace('X_', '')];
    if (coords === undefined) return null;
    const { x, y, cells } = binPositions(coords, BINS);
    return (
      <div className="step-report">
        <p>
          {number.format(facts.cells)} cells placed. {compared}
        </p>
        <figure className="gene-scatter">
          <figcaption>
            <strong>Cells by position</strong> Lighter where there are more cells, on a log scale
          </figcaption>
          <BinsSvg
            bins={BINS}
            x={x}
            y={y}
            colours={cells.map((n) => Math.log10(1 + n))}
            label="Cells by position"
          />
        </figure>
      </div>
    );
  }
  return (
    <div className="step-report" data-testid="umap-report">
      <p className="summary-hint">
        {number.format(facts.cells)} cells placed. Choose UMAP{' '}
        {facts.embedding === 'X_umap_b' ? 'B' : 'A'} (this analysis) in the embedding view to see
        them. {compared}
      </p>
      {/* With both, the button is once, under the second. */}
      {both && facts.embedding === 'X_umap_b' && (
        <Button size="sm" kind="tertiary" onClick={() => setOpen(true)}>
          Compare A and B
        </Button>
      )}
      {!both && (
        <p className="summary-hint">
          To compare two settings side by side, change those of the other UMAP and run it.
        </p>
      )}
      {open && run && <CompareUmaps run={run} onClose={() => setOpen(false)} />}
    </div>
  );
}
