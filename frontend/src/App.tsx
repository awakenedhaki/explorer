import { Theme } from '@carbon/react';
import { useEffect, useSyncExternalStore } from 'react';

import { DatasetSummary } from './components/DatasetSummary';
import { SidePanel } from './components/SidePanel';
import { useDataset } from './state/dataset';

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

  return (
    <Theme theme={dark ? 'g100' : 'g10'} className="app">
      <header className="app-header">
        <h1>{info?.name ?? 'Explorer'}</h1>
        {info && <span>{number.format(info.n_obs)} cells</span>}
      </header>
      <div className="app-body">
        <SidePanel title="Controls" side="left">
          <p>Colouring and selection controls appear here once the views are built.</p>
        </SidePanel>
        <main className="views" aria-label="Views">
          <section className="view-pane" aria-label="Embedding view">
            <h2>Embedding</h2>
            <div className="view-placeholder">The embedding view is not built yet.</div>
          </section>
          <section className="view-pane" aria-label="Spatial view">
            <h2>Spatial</h2>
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
