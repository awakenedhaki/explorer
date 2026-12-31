import { create } from 'zustand';

import { api, runQuery } from '../api/client';
import type { components } from '../api/schema';
import { useDataset } from './dataset';
import { useSelection } from './selection';
import { useView } from './view';

export type Composition = components['schemas']['Composition'];
export type ExpressionSummary = components['schemas']['ExpressionSummary'];
export type Ranking = components['schemas']['Ranking'];
export type JobStatus = components['schemas']['JobStatus'];

/** Cells for a ranking side: the current selection, a saved set, or the rest. */
export interface Side {
  label: string;
  cells: Uint32Array | null;
}

interface SummaryState {
  compositionColumn: string | null;
  composition: Composition | null;
  genes: string[];
  groupColumn: string | null;
  /** Summarise only the selected cells, rather than all. */
  onlySelected: boolean;
  expression: ExpressionSummary | null;
  job: JobStatus | null;
  ranking: Ranking | null;
  /** What A and B were when the ranking was started. */
  rankedSides: [string, string] | null;
  error: string | null;
  setCompositionColumn: (column: string | null) => Promise<void>;
  setGenes: (genes: string[]) => Promise<void>;
  setGroupColumn: (column: string | null) => Promise<void>;
  setOnlySelected: (only: boolean) => Promise<void>;
  startRanking: (a: Side, b: Side) => Promise<void>;
  cancelRanking: () => Promise<void>;
}

const POLL_MS = 400;
const BINS = 64;

function message(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'detail' in error) {
    return JSON.stringify(error.detail);
  }
  return error instanceof Error ? error.message : String(error);
}

/** Latest-wins guards: another run may have a column of the same name. */
let compositionSeq = 0;
let expressionSeq = 0;

export const useSummaries = create<SummaryState>((set, get) => {
  async function loadComposition() {
    const seq = ++compositionSeq;
    const column = get().compositionColumn;
    const cells = useSelection.getState().cells;
    if (column === null || cells === null) {
      set({ composition: null });
      return;
    }
    const { data, error } = await api.POST('/api/summaries/composition', {
      params: { query: runQuery(useDataset.getState().run) },
      body: { column, cells: [...cells] },
    });
    if (seq !== compositionSeq) return;
    set(data ? { composition: data } : { error: message(error) });
  }

  async function loadExpression() {
    const seq = ++expressionSeq;
    const { genes, groupColumn, onlySelected } = get();
    if (genes.length === 0 || groupColumn === null) {
      set({ expression: null });
      return;
    }
    const cells = useSelection.getState().cells;
    const { layer } = useView.getState();
    const { data, error } = await api.POST('/api/summaries/expression', {
      params: { query: runQuery(useDataset.getState().run) },
      body: {
        genes,
        group_column: groupColumn,
        cells: onlySelected && cells !== null ? [...cells] : null,
        layer,
        bins: BINS,
      },
    });
    if (seq !== expressionSeq) return;
    set(data ? { expression: data } : { error: message(error) });
  }

  async function poll(id: string) {
    const { data } = await api.GET('/api/jobs/{job_id}', { params: { path: { job_id: id } } });
    if (data === undefined || get().job?.id !== id) return;
    set({ job: data });
    if (data.state === 'done') set({ ranking: data.result ?? null });
    else if (data.state === 'queued' || data.state === 'running') {
      window.setTimeout(() => void poll(id), POLL_MS);
    }
  }

  // Summaries of the selection follow it.
  useSelection.subscribe((state, previous) => {
    if (state.cells === previous.cells) return;
    void loadComposition();
    if (get().onlySelected) void loadExpression();
  });

  return {
    compositionColumn: null,
    composition: null,
    genes: [],
    groupColumn: null,
    onlySelected: false,
    expression: null,
    job: null,
    ranking: null,
    rankedSides: null,
    error: null,

    setCompositionColumn: async (compositionColumn) => {
      set({ compositionColumn, error: null });
      await loadComposition();
    },
    setGenes: async (genes) => {
      set({ genes, error: null });
      await loadExpression();
    },
    setGroupColumn: async (groupColumn) => {
      set({ groupColumn, error: null });
      await loadExpression();
    },
    setOnlySelected: async (onlySelected) => {
      set({ onlySelected, error: null });
      await loadExpression();
    },

    startRanking: async (a, b) => {
      if (a.cells === null) return;
      set({ ranking: null, error: null, rankedSides: [a.label, b.label] });
      const { data, error } = await api.POST('/api/summaries/rank', {
        body: {
          a: [...a.cells],
          b: b.cells === null ? null : [...b.cells],
          layer: useView.getState().layer,
        },
      });
      if (data === undefined) {
        set({ error: message(error) });
        return;
      }
      set({ job: data });
      void poll(data.id);
    },

    cancelRanking: async () => {
      const job = get().job;
      if (job === null) return;
      const { data } = await api.DELETE('/api/jobs/{job_id}', {
        params: { path: { job_id: job.id } },
      });
      if (data) set({ job: data });
    },
  };
});
