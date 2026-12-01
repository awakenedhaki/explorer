import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { takeTokenFromUrl } from './api/token';
import { App } from './App';
import { useDataset } from './state/dataset';
import './styles.scss';

takeTokenFromUrl();

// End-to-end tests read app state through this hook. The condition is
// replaced at build time, so release builds do not contain it.
if (import.meta.env.MODE === 'e2e') {
  window.__explorer = { dataset: () => useDataset.getState() };
}

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root element');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
