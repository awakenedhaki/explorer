import { create } from 'zustand';

import { fetchDataset, type DatasetInfo } from '../api/client';

interface DatasetState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  info: DatasetInfo | null;
  error: string | null;
  /** The analysis run whose outputs `info` includes; null for the source alone. */
  run: string | null;
  load: () => Promise<void>;
  /** Describe the dataset again, with a run's outputs; throws if it cannot. */
  showRun: (run: string | null) => Promise<void>;
}

/** Latest-wins guard for `showRun`. */
let shown = 0;

export const useDataset = create<DatasetState>((set) => ({
  status: 'idle',
  info: null,
  error: null,
  run: null,
  load: async () => {
    set({ status: 'loading', error: null });
    try {
      set({ status: 'ready', info: await fetchDataset(null), run: null });
    } catch (error) {
      set({ status: 'error', error: error instanceof Error ? error.message : String(error) });
    }
  },
  showRun: async (run) => {
    const seq = ++shown;
    const info = await fetchDataset(run);
    if (seq === shown) set({ info, run });
  },
}));
