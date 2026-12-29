import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { takeTokenFromUrl } from './api/token';
import { App } from './App';
import { useDataset } from './state/dataset';
import { useImages } from './state/images';
import { useLayout } from './state/layout';
import { useLod } from './state/lod';
import { useSelection } from './state/selection';
import { useChannels } from './state/channels';
import { useSession } from './state/session';
import { useSpatial } from './state/spatial';
import { useSummaries } from './state/summaries';
import { useWorkflow } from './state/workflow';
import { frameCounter, useView } from './state/view';
import './styles.scss';

takeTokenFromUrl();

// End-to-end tests read app state through this hook. The condition is
// replaced at build time, so release builds do not contain it.
if (import.meta.env.MODE === 'e2e') {
  window.__tessellum = {
    dataset: () => useDataset.getState(),
    view: () => useView.getState(),
    spatial: () => useSpatial.getState(),
    selection: () => useSelection.getState(),
    lod: () => useLod.getState(),
    session: () => useSession.getState(),
    summaries: () => useSummaries.getState(),
    workflow: () => useWorkflow.getState(),
    images: () => useImages.getState(),
    channels: () => useChannels.getState(),
    layout: () => useLayout.getState().layout,
    frames: () => frameCounter.count,
  };
}

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root element');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
