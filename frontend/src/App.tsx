import { Button, Theme } from '@carbon/react';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { restart } from './api/token';
import { DatasetPicker } from './components/DatasetPicker';
import { SessionControls, SessionError, SessionPrompt } from './components/SessionControls';
import { SidePanel } from './components/SidePanel';
import { defaultColumn, defaultEmbedding } from './lib/outputs';
import { useDataset } from './state/dataset';
import { useSession } from './state/session';
import { useImages } from './state/images';
import { useView } from './state/view';
import { useSpatial } from './state/spatial';
import { useWorkflow } from './state/workflow';
import { ControlsPanel } from './views/ControlsPanel';
import { EmbeddingView } from './views/EmbeddingView';
import { LandmarkTool } from './views/LandmarkTool';
import { SpatialView } from './views/SpatialView';
import { SummaryPanel } from './views/SummaryPanel';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function usePrefersDark(): boolean {
  return useSyncExternalStore(
    (notify) => {
      darkQuery.addEventListener('change', notify);
      return () => darkQuery.removeEventListener('change', notify);
    },
    () => darkQuery.matches,
  );
}

const number = new Intl.NumberFormat();

/** Go back to the folder of datasets, once the session is saved. */
async function changeDataset() {
  await useSession.getState().flush();
  if (useSession.getState().error === null) restart();
}

export function App() {
  const dark = usePrefersDark();
  const { status, info, server, load } = useDataset();
  const checksum = info?.checksum;
  const placing = useImages((s) => s.placing);
  const run = useWorkflow((s) => s.run?.name);
  const [maximised, setMaximised] = useState<'embedding' | 'spatial' | null>(null);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => useView.getState().setDark(dark), [dark]);
  useEffect(() => {
    // The first view of a dataset; opening a run later changes `info` but not this.
    const { info } = useDataset.getState();
    if (checksum === undefined || info === null) return;
    const view = useView.getState();
    void view.setEmbedding(defaultEmbedding(info));
    void view.setColourBy(defaultColumn(info));
    const sample = info.samples[0];
    if (sample !== undefined) void useSpatial.getState().setSample(sample);
    const workflow = useWorkflow.getState();
    // The steps first: restoring a session may open a run.
    void workflow.attempt(workflow.load).then(() => useSession.getState().start());
  }, [checksum]);

  return (
    <Theme theme={dark ? 'g100' : 'g10'} className="app">
      <header className="app-header">
        <h1>{info?.name ?? 'Tessellum'}</h1>
        {info && <span>{number.format(info.n_obs)} cells</span>}
        {info && server?.choose && (
          <Button size="sm" kind="ghost" onClick={() => void changeDataset()}>
            Change dataset
          </Button>
        )}
        {status !== 'choosing' && <SessionControls />}
      </header>
      <SessionError />
      <SessionPrompt />
      {status === 'choosing' ? (
        <DatasetPicker />
      ) : (
        <div className="app-body">
          <SidePanel title="Controls" side="left">
            <ControlsPanel />
          </SidePanel>
          <main
            className={`views${placing ? ' placing' : maximised ? ` maximised-${maximised}` : ''}`}
            aria-label="Views"
          >
            {placing && run !== undefined && <LandmarkTool placing={placing} run={run} />}
            <EmbeddingView
              maximised={maximised === 'embedding'}
              onMaximise={() => setMaximised(maximised === 'embedding' ? null : 'embedding')}
            />
            <SpatialView
              maximised={maximised === 'spatial'}
              onMaximise={() => setMaximised(maximised === 'spatial' ? null : 'spatial')}
            />
          </main>
          <SidePanel title="Summary" side="right">
            <SummaryPanel />
          </SidePanel>
        </div>
      )}
    </Theme>
  );
}
