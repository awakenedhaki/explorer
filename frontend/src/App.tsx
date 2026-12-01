import { Theme } from '@carbon/react';
import { useEffect, useSyncExternalStore } from 'react';

import { DatasetSummary } from './components/DatasetSummary';
import { SidePanel } from './components/SidePanel';
import { ViewControls } from './components/ViewControls';
import { useDataset } from './state/dataset';
import { useView } from './state/view';
import { EmbeddingView } from './views/EmbeddingView';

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
  }, [info]);

  return (
    <Theme theme={dark ? 'g100' : 'g10'} className="app">
      <header className="app-header">
        <h1>{info?.name ?? 'Explorer'}</h1>
        {info && <span>{number.format(info.n_obs)} cells</span>}
      </header>
      <div className="app-body">
        <SidePanel title="Controls" side="left">
          <ViewControls />
        </SidePanel>
        <main className="views" aria-label="Views">
          <EmbeddingView />
          <section className="view-pane" aria-label="Spatial view">
            <div className="view-pane-header">
              <h2>Spatial</h2>
            </div>
            <div className="view-placeholder">The spatial view is not built yet.</div>
          </section>
        </main>
        <SidePanel title="Summary" side="right">
          <DatasetSummary />
        </SidePanel>
      </div>
    </Theme>
  );
}
