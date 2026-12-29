import { useState } from 'react';

import { SelectionBar } from '../components/SelectionBar';
import { useImages } from '../state/images';
import { useCentre } from '../state/layout';
import { useWorkflow } from '../state/workflow';
import { EmbeddingView } from './EmbeddingView';
import { LandmarkTool } from './LandmarkTool';
import { SpatialView } from './SpatialView';
import { SummaryPanel } from './SummaryPanel';

/** Plots, the map, or both. The map is the embedding and the tissue. */
export function Centre() {
  const centre = useCentre();
  const placing = useImages((s) => s.placing);
  const run = useWorkflow((s) => s.run?.name);
  const [maximised, setMaximised] = useState<'embedding' | 'spatial' | null>(null);
  return (
    <main className={`centre show-${centre}`} aria-label="Views">
      <section className="plots" aria-label="Plots">
        <SummaryPanel />
      </section>
      <div className={`views${placing ? ' placing' : maximised ? ` maximised-${maximised}` : ''}`}>
        {placing && run !== undefined && <LandmarkTool placing={placing} run={run} />}
        <EmbeddingView
          maximised={maximised === 'embedding'}
          onMaximise={() => setMaximised(maximised === 'embedding' ? null : 'embedding')}
        />
        <SpatialView
          maximised={maximised === 'spatial'}
          onMaximise={() => setMaximised(maximised === 'spatial' ? null : 'spatial')}
        />
      </div>
      <SelectionBar />
    </main>
  );
}
