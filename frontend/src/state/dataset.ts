import { create } from 'zustand';

import { fetchDataset, type DatasetInfo } from '../api/client';

interface DatasetState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  info: DatasetInfo | null;
  error: string | null;
  load: () => Promise<void>;
}

export const useDataset = create<DatasetState>((set) => ({
  status: 'idle',
  info: null,
  error: null,
  load: async () => {
    set({ status: 'loading', error: null });
    try {
      set({ status: 'ready', info: await fetchDataset() });
    } catch (error) {
      set({ status: 'error', error: error instanceof Error ? error.message : String(error) });
    }
  },
}));
