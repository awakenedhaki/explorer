import { create } from 'zustand';

import {
  cancelJob,
  fetchDataset,
  fetchDatasets,
  fetchJob,
  fetchServer,
  openDataset,
  type DatasetEntry,
  type DatasetInfo,
  type JobStatus,
  type ServerInfo,
} from '../api/client';

export const POLL_MS = 500;

interface DatasetState {
  /** `choosing`: the server has a folder of datasets, and none is open yet. */
  status: 'idle' | 'loading' | 'choosing' | 'ready' | 'error';
  /** What the server offers; null until it has answered. */
  server: ServerInfo | null;
  /** The datasets in the server's folder. */
  entries: DatasetEntry[];
  /** The dataset being opened, and the job that prepares it. */
  opening: { path: string; job: JobStatus | null } | null;
  info: DatasetInfo | null;
  error: string | null;
  /** The analysis run whose outputs `info` includes; null for the source alone. */
  run: string | null;
  load: () => Promise<void>;
  /** List the folder again. */
  list: () => Promise<void>;
  /** Open a dataset of the folder, preparing it first unless told not to; `again` replaces its copy. */
  open: (path: string, prepare: boolean, again?: boolean) => Promise<void>;
  /** Stop preparing. */
  cancelOpening: () => Promise<void>;
  /** Describe the dataset again, with a run's outputs; throws if it cannot. */
  showRun: (run: string | null) => Promise<void>;
}

/** Latest-wins guard for `showRun`. */
let shown = 0;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const useDataset = create<DatasetState>((set, get) => ({
  status: 'idle',
  server: null,
  entries: [],
  opening: null,
  info: null,
  error: null,
  run: null,
  load: async () => {
    set({ status: 'loading', error: null });
    try {
      const server = await fetchServer();
      set({ server });
      if (server.choose) {
        set({ status: 'choosing' });
        await get().list();
      } else {
        set({ status: 'ready', info: await fetchDataset(null), run: null });
      }
    } catch (error) {
      set({ status: 'error', error: message(error) });
    }
  },
  list: async () => {
    try {
      set({ entries: await fetchDatasets(), error: null });
    } catch (error) {
      set({ error: message(error) });
    }
  },
  open: async (path, prepare, again = false) => {
    if (get().opening !== null) return;
    set({ opening: { path, job: null }, error: null });
    try {
      let job = await openDataset(path, prepare, again);
      while (job !== null) {
        set({ opening: { path, job } });
        if (job.state === 'failed') throw new Error(job.error ?? 'it could not be prepared');
        if (job.state === 'cancelled') return;
        if (job.state === 'done') {
          job = await openDataset(path, prepare);
        } else {
          await wait(POLL_MS);
          job = await fetchJob(job.id);
        }
      }
      set({ status: 'ready', info: await fetchDataset(null), run: null });
    } catch (error) {
      set({ error: `${path}: ${message(error)}` });
    } finally {
      set({ opening: null });
    }
  },
  cancelOpening: async () => {
    const job = get().opening?.job;
    if (!job) return;
    try {
      await cancelJob(job.id);
    } catch (error) {
      set({ error: message(error) });
    }
  },
  showRun: async (run) => {
    const seq = ++shown;
    const info = await fetchDataset(run);
    if (seq === shown) set({ info, run });
  },
}));
