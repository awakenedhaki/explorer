import { Theme } from '@carbon/react';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { SessionControls, SessionError, SessionPrompt } from './components/SessionControls';
import { SidePanel } from './components/SidePanel';
import { ViewControls } from './components/ViewControls';
import { useDataset } from './state/dataset';
import { useSession } from './state/session';
import { useView } from './state/view';
import { useSpatial } from './state/spatial';
import { EmbeddingView } from './views/EmbeddingView';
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

export function App() {
  const dark = usePrefersDark();
  const { info, load } = useDataset();
  const [maximised, setMaximised] = useState<'embedding' | 'spatial' | null>(null);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => useView.getState().setDark(dark), [dark]);
  useEffect(() => {
    // Sensible first view: a UMAP if there is one, coloured by cluster.
    if (info === null) return;
    const view = useView.getState();
    const embedding = info.embeddings.includes('X_umap') ? 'X_umap' : info.embeddings[0];
    if (embedding !== undefined) void view.setEmbedding(embedding);
    const categorical = info.columns.filter((c) => c.kind === 'categorical').map((c) => c.name);
    const colourBy = categorical.includes('cluster') ? 'cluster' : (categorical[0] ?? null);
    void view.setColourBy(colourBy);
    const sample = info.samples[0];
    if (sample !== undefined) void useSpatial.getState().setSample(sample);
    void useSession.getState().start();
  }, [info]);

  return (
    <Theme theme={dark ? 'g100' : 'g10'} className="app">
      <header className="app-header">
        <h1>{info?.name ?? 'Tessellum'}</h1>
        {info && <span>{number.format(info.n_obs)} cells</span>}
        <SessionControls />
      </header>
      <SessionError />
      <SessionPrompt />
      <div className="app-body">
        <SidePanel title="Controls" side="left">
          <ViewControls />
        </SidePanel>
        <main className={`views${maximised ? ` maximised-${maximised}` : ''}`} aria-label="Views">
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
    </Theme>
  );
}
