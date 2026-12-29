import { useState } from 'react';

import { SelectionBar } from '../components/SelectionBar';
import { useImages } from '../state/images';
import { useCentre, useLayout } from '../state/layout';
import { useOpenRow } from '../state/openRow';
import { useWorkflow } from '../state/workflow';
import { EmbeddingView } from './EmbeddingView';
import { LandmarkTool } from './LandmarkTool';
import { SpatialView } from './SpatialView';
import { StepPlots } from './StepPlots';
import { SummaryPanel } from './SummaryPanel';

/** Whether the plots are those of the open step, and not the summaries of the selection. */
function useShowsStep(): boolean {
  const open = useOpenRow() !== null;
  return useLayout((s) => s.layout.left_tab !== 'sets') && open;
}

/** Plots, the map, or both. The map is the embedding and the tissue. */
export function Centre() {
  const centre = useCentre();
  const placing = useImages((s) => s.placing);
  const run = useWorkflow((s) => s.run?.name);
  const showsStep = useShowsStep();
  const [maximised, setMaximised] = useState<'embedding' | 'spatial' | null>(null);
  return (
    <main className={`centre show-${centre}`} aria-label="Views">
      <section className="plots" tabIndex={0} aria-label="Plots">
        {/* Both stay, so that going from one to the other loses nothing. */}
        <div hidden={showsStep}>
          <SummaryPanel />
        </div>
        <div hidden={!showsStep}>
          <StepPlots />
        </div>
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
