/**
 * The analysis run that is open, its steps, and what their forms hold.
 *
 * While a step runs, the run's state is read again every `POLL_MS`. When a
 * step's outputs change, the views that show them are loaded again.
 */
import { create } from 'zustand';

import {
  cancelJob,
  createRun,
  fetchRecord,
  fetchRegionFiles,
  fetchRun,
  fetchRuns,
  fetchSteps,
  fetchTables,
  startStep,
  uploadRegions,
  uploadTable,
  type RegionFileInfo,
  type RunState,
  type RunSummary,
  type StepInfo,
  type TableInfo,
} from '../api/client';
import { changedSteps, columnStep, defaultColumn, defaultEmbedding } from '../lib/outputs';
import { formFields, initialValues } from '../lib/schema';
import { useDataset } from './dataset';
import { useSummaries } from './summaries';
import { useView } from './view';

const POLL_MS = 400;

/** What a step's form holds. */
export interface StepForm {
  params: Record<string, unknown>;
  seed: number;
}

interface WorkflowState {
  steps: StepInfo[];
  runs: RunSummary[];
  /** The open run; null while only the source is shown. */
  run: RunState | null;
  /** The tables kept with the open run. */
  tables: TableInfo[];
  /** The files of regions kept with the open run. */
  regionFiles: RegionFileInfo[];
  forms: Record<string, StepForm>;
  /** Memory each step plans for, in GiB. */
  memory: number;
  error: string | null;
  /** Read the steps and the dataset's runs. */
  load: () => Promise<void>;
  create: (name: string) => Promise<void>;
  /** Show a run's outputs, or only the source; throws if it cannot. */
  open: (name: string | null) => Promise<void>;
  setForm: (step: string, form: StepForm) => void;
  /** Keep a copy of a table with the run; returns the name it has there. */
  upload: (file: File) => Promise<string>;
  /** The same for a GeoJSON file of regions. */
  uploadRegions: (file: File) => Promise<string>;
  start: (step: string) => Promise<void>;
  cancel: (step: string) => Promise<void>;
  /** Read the open run again. */
  refresh: () => Promise<void>;
  /** Do something, showing its error if it fails. */
  attempt: (action: () => Promise<unknown>) => Promise<void>;
}

/**
 * Load the dataset again with a run's outputs. A view that shows an output of
 * a changed step loads it again, keeping its camera; one that shows an output
 * that is gone returns to the default.
 */
async function showOutputs(run: string | null, changed: readonly string[]): Promise<void> {
  const before = useDataset.getState().info;
  await useDataset.getState().showRun(run);
  const info = useDataset.getState().info;
  if (info === null) return;
  const isChanged = (old: string | null, now: string | null) =>
    old !== now || (now !== null && changed.includes(now));

  const view = useView.getState();
  const embedding = view.embedding;
  if (embedding === null || !info.embeddings.includes(embedding)) {
    await view.setEmbedding(defaultEmbedding(info));
  } else {
    const step = (of: typeof info | null) => of?.embedding_steps[embedding] ?? null;
    if (isChanged(step(before), step(info))) await view.setEmbedding(embedding, view.camera);
  }

  /** The column to load instead of `name`; undefined to leave it as it is. */
  const reload = (name: string | null, otherwise: string | null) => {
    if (name === null) return undefined;
    if (!info.columns.some((c) => c.name === name)) return otherwise;
    return isChanged(columnStep(before, name), columnStep(info, name)) ? name : undefined;
  };
  if (view.colourKind !== 'gene') {
    const column = reload(view.colourBy, defaultColumn(info));
    if (column !== undefined) await view.setColourBy(column);
  }
  const summaries = useSummaries.getState();
  const composition = reload(summaries.compositionColumn, null);
  if (composition !== undefined) await summaries.setCompositionColumn(composition);
  const groups = reload(summaries.groupColumn, null);
  if (groups !== undefined) await summaries.setGroupColumn(groups);
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const useWorkflow = create<WorkflowState>((set, get) => {
  let timer: number | undefined;
  /** Counts opened runs, so an answer about an earlier one is dropped. */
  let opened = 0;

  async function refresh(): Promise<void> {
    window.clearTimeout(timer);
    const { run } = get();
    if (run === null) return;
    const seq = opened;
    const now = await fetchRun(run.name);
    if (seq !== opened) return;
    const changed = changedSteps(get().run, now);
    set({ run: now });
    if (changed.length > 0) await showOutputs(now.name, changed);
    if (seq === opened) follow(now);
  }

  function follow(run: RunState): void {
    window.clearTimeout(timer);
    if (run.steps.some((s) => s.status === 'running')) {
      timer = window.setTimeout(() => void poll(), POLL_MS);
    }
  }

  /** Read the run again; if that fails, say so and keep trying. */
  async function poll(): Promise<void> {
    const seq = opened;
    try {
      await refresh();
    } catch (error) {
      const { run } = get();
      if (seq !== opened || run === null) return;
      set({ error: message(error) });
      follow(run);
    }
  }

  async function attempt(action: () => Promise<unknown>): Promise<void> {
    set({ error: null });
    try {
      await action();
    } catch (error) {
      set({ error: message(error) });
    }
  }

  /** Each step's defaults, or what it last ran with in this run. */
  async function formsOf(run: RunState | null): Promise<Record<string, StepForm>> {
    const forms = get().steps.map(async (step): Promise<[string, StepForm]> => {
      const params = initialValues(formFields(step.parameters));
      const done = run?.steps.find((s) => s.name === step.name)?.outputs != null;
      if (run === null || !done) return [step.name, { params, seed: 0 }];
      const record = await fetchRecord(run.name, step.name);
      return [step.name, { params: { ...params, ...record.parameters }, seed: record.seed }];
    });
    return Object.fromEntries(await Promise.all(forms));
  }

  return {
    steps: [],
    runs: [],
    run: null,
    tables: [],
    regionFiles: [],
    forms: {},
    memory: 4,
    error: null,
    attempt,
    refresh,

    load: async () => {
      const steps = await fetchSteps();
      const { server } = useDataset.getState();
      // In quarters of a GB, rounded down.
      if (server) set({ memory: Math.floor(server.step_memory_bytes / 2 ** 28) / 4 });
      // Without steps there is no workflow to show, nor runs to list.
      set({ steps, runs: steps.length > 0 ? await fetchRuns() : [] });
    },
    create: async (name) => {
      const run = await createRun(name);
      set({ runs: [...get().runs, run] });
      await get().open(run.name);
    },
    open: async (name) => {
      if (name === (get().run?.name ?? null)) return;
      const seq = ++opened;
      window.clearTimeout(timer);
      const run = name === null ? null : await fetchRun(name);
      const forms = await formsOf(run);
      const [tables, regionFiles] =
        run === null
          ? [[], []]
          : await Promise.all([fetchTables(run.name), fetchRegionFiles(run.name)]);
      if (seq !== opened) return;
      set({ run, forms, tables, regionFiles });
      await showOutputs(name, []);
      if (run !== null && seq === opened) follow(run);
    },
    setForm: (step, form) => set({ forms: { ...get().forms, [step]: form } }),
    upload: async (file) => {
      const { run } = get();
      if (run === null) throw new Error('open a run first');
      const table = await uploadTable(run.name, file);
      if (get().run?.name === run.name) {
        set({ tables: [...get().tables.filter((t) => t.name !== table.name), table] });
      }
      return table.name;
    },
    uploadRegions: async (file) => {
      const { run } = get();
      if (run === null) throw new Error('open a run first');
      const added = await uploadRegions(run.name, file);
      if (get().run?.name === run.name) {
        set({ regionFiles: [...get().regionFiles.filter((f) => f.name !== added.name), added] });
      }
      return added.name;
    },
    start: async (step) => {
      const { run, forms, memory } = get();
      const form = forms[step];
      if (run === null || form === undefined) return;
      await startStep(run.name, step, { ...form, memory_budget_bytes: memory * 2 ** 30 });
      await refresh();
    },
    cancel: async (step) => {
      const job = get().run?.steps.find((s) => s.name === step)?.job;
      if (!job) return;
      await cancelJob(job.id);
      await refresh();
    },
  };
});
