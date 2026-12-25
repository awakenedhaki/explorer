import { Button } from '@carbon/react';
import { useState } from 'react';

import { useWorkflow } from '../../state/workflow';
import { CompareUmaps } from './CompareUmaps';

/** What `workflow/steps/umap.py` reports. */
export interface UmapData {
  facts: { cells: number; embedding: string };
}

const number = new Intl.NumberFormat();

/** Where the result is, and a way to see both results together. */
export function UmapReport({ data: { facts } }: { data: UmapData }) {
  const run = useWorkflow((s) => s.run);
  const [open, setOpen] = useState(false);
  const both = ['umap_a', 'umap_b'].every(
    (name) => run?.steps.find((s) => s.name === name)?.outputs != null,
  );
  return (
    <div className="step-report" data-testid="umap-report">
      <p className="summary-hint">
        {number.format(facts.cells)} cells placed. Choose {facts.embedding} in the embedding view to
        see them.
      </p>
      {both ? (
        <Button size="sm" kind="tertiary" onClick={() => setOpen(true)}>
          Compare A and B
        </Button>
      ) : (
        <p className="summary-hint">Run both UMAP steps to compare two settings side by side.</p>
      )}
      {open && run && <CompareUmaps run={run} onClose={() => setOpen(false)} />}
    </div>
  );
}
