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
  reviewStep,
  startStep,
  uploadRegions,
  uploadTable,
  type RegionFileInfo,
  type RunState,
  type RunSummary,
  type StepInfo,
  type TableInfo,
} from '../api/client';
import { openResolution, type ClusteringData } from '../diagnostics/clustering/data';
import { askDiagnostic } from '../diagnostics/useDiagnostic';
import {
  changedSteps,
  columnStep,
  defaultColumn,
  defaultEmbedding,
  stepColumn,
  stepEmbedding,
} from '../lib/outputs';
import { formFields, initialValues } from '../lib/schema';
import { sameValue } from '../lib/stepRows';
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
  /** What each step with results last ran with. */
  ran: Record<string, StepForm>;
  /** The step that runs and those that follow it, which start one by one. */
  queue: string[];
  /** Memory each step plans for, in GiB. */
  memory: number;
  error: string | null;
  /** Reminders about reviews that the user has put away. */
  dismissed: string[];
  /** The resolution chosen in the clustering report of each analysis. */
  resolutions: Record<string, string>;
  /** Open a resolution in an analysis's clustering report. */
  lookAt: (run: string, resolution: string) => void;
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
  /** Put back the settings that a step's results come from. */
  revert: (step: string) => void;
  /** Run steps in order. If one fails or is cancelled, the rest do not start. */
  start: (steps: string[]) => Promise<void>;
  /** Stop the step that runs, and start none after it. */
  cancel: () => Promise<void>;
  /** Note that the flags of a step were reviewed, or take that back. */
  review: (step: string, reviewed: boolean) => Promise<void>;
  dismiss: (reminder: string) => void;
  /** Read the open run again. */
  refresh: () => Promise<void>;
  /** Do something, showing its error if it fails. */
  attempt: (action: () => Promise<unknown>) => Promise<void>;
}

/**
 * Load the dataset again with a run's outputs. A view that shows an output of
 * a changed step loads it again, keeping its camera; one that shows an output
 * that is gone returns to the default. Another run's outputs are other data,
 * even under the same names, so they are all loaded and the embedding is fitted:
 * where the camera was says nothing about the new positions.
 */
async function showOutputs(run: string | null, changed: readonly string[]): Promise<void> {
  const { info: before, run: runBefore } = useDataset.getState();
  const switched = run !== runBefore;
  await useDataset.getState().showRun(run);
  const info = useDataset.getState().info;
  if (info === null) return;
  const isNew = (old: string | null, now: string | null) =>
    old !== now || (now !== null && (switched || changed.includes(now)));

  const view = useView.getState();
  // A choice still loading was asked of the run before, so it is the one to load again.
  // Not one the app was loading by itself: that is dropped if no longer wanted.
  const chosen = view.loadingEmbedding?.wanted ? null : view.loadingEmbedding;
  const { name: embedding, camera } = chosen ?? {
    name: view.embedding,
    camera: view.camera,
  };
  if (embedding === null || !info.embeddings.includes(embedding)) {
    await view.setEmbedding(defaultEmbedding(info));
  } else {
    const step = (of: typeof info | null) => of?.embedding_steps[embedding] ?? null;
    if (isNew(step(before), step(info))) {
      await view.setEmbedding(embedding, switched ? null : camera);
    }
  }

  /** The column to load instead of `name`; undefined to leave it as it is. */
  const reload = (name: string | null, otherwise: string | null) => {
    if (name === null) return undefined;
    if (!info.columns.some((c) => c.name === name)) return otherwise;
    return isNew(columnStep(before, name), columnStep(info, name)) ? name : undefined;
  };
  // The same for a colouring still loading.
  const loading = view.loading?.wanted ? null : view.loading;
  const { name, gene } = loading ?? { name: view.colourBy, gene: view.colourKind === 'gene' };
  if (!gene) {
    const column = reload(name, defaultColumn(info));
    if (column !== undefined) await view.setColourBy(column);
  }
  const summaries = useSummaries.getState();
  const composition = reload(summaries.compositionColumn, null);
  if (composition !== undefined) await summaries.setCompositionColumn(composition);
  const groups = reload(summaries.groupColumn, null);
  if (groups !== undefined) await summaries.setGroupColumn(groups);
}

/**
 * Show on the map what a step made: a UMAP's layout, or the colours of the
 * clusters or labels. `wanted` is asked again once everything has been loaded.
 * Throws if it cannot be shown; the view before then stays.
 */
async function showResult(run: RunState, step: string, wanted: () => boolean): Promise<void> {
  const info = useDataset.getState().info;
  if (info === null || !wanted()) return;
  if (step.startsWith('umap_')) {
    const name = stepEmbedding(info, step);
    const { embedding, loadingEmbedding, setEmbedding } = useView.getState();
    if (name === undefined || name === (loadingEmbedding?.name ?? embedding)) return;
    await setEmbedding(name, null, wanted);
  } else {
    let column: string | undefined;
    if (step === 'clustering') {
      const finished = run.steps.find((s) => s.name === step)?.finished ?? '';
      const { data } = await askDiagnostic(run.name, step, finished);
      const { results } = data as unknown as ClusteringData;
      const open = openResolution(results, useWorkflow.getState().resolutions[run.name]);
      column = open && stepColumn(info, step, open.name);
    } else if (step === 'labels_manual') {
      column = stepColumn(info, step);
    }
    const { loading, colourBy, colourKind, setColourBy } = useView.getState();
    const next = loading ?? { name: colourBy, gene: colourKind === 'gene' };
    if (column === undefined || !wanted() || (column === next.name && !next.gene)) return;
    await setColourBy(column, wanted);
  }
  const { error } = useView.getState();
  if (error !== null) throw new Error(error);
}

const defaults = (step: StepInfo): StepForm => ({
  params: initialValues(formFields(step.parameters)),
  seed: 0,
});

/** Whether a step's form differs from what its results come from, or from a new one. */
export function settingsChanged(
  { forms, ran }: Pick<WorkflowState, 'forms' | 'ran'>,
  step: StepInfo,
): boolean {
  const form = forms[step.name];
  if (form === undefined) return false;
  const last = ran[step.name] ?? defaults(step);
  return !sameValue(form.params, last.params) || (step.random && form.seed !== last.seed);
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const useWorkflow = create<WorkflowState>((set, get) => {
  let timer: number | undefined;
  /** Counts opened runs, so an answer about an earlier one is dropped. */
  let opened = 0;
  /** The forms that steps were started with. */
  let sent: Record<string, StepForm> = {};
  /** While a step is being started, the run still tells of the job before. */
  let starting = false;
  /** Counts started steps, for the same reason. */
  let submitted = 0;
  /** The user's choices of view when the queue was started; a later one holds. */
  let picks = 0;

  async function refresh(): Promise<void> {
    window.clearTimeout(timer);
    const { run } = get();
    if (run === null) return;
    const seq = opened;
    const asked = submitted;
    const now = await fetchRun(run.name);
    if (seq !== opened) return;
    const changed = changedSteps(get().run, now);
    const records = await ranWith(now, changed);
    if (seq !== opened) return;
    // The record may write the same settings in another way, such as with a default filled in.
    const same = Object.entries(records).filter(([step]) => get().forms[step] === sent[step]);
    set({
      run: now,
      ran: { ...get().ran, ...records },
      forms: { ...get().forms, ...Object.fromEntries(same) },
    });
    if (changed.length > 0) await showOutputs(now.name, changed);
    // An answer from before a step was started says nothing of it.
    if (seq === opened && asked === submitted && !starting) await goOn(now);
    if (seq === opened) follow(get().run ?? now);
  }

  /** Show a step's result, unless the user has chosen another view or run meanwhile. */
  async function showOnMap(run: RunState, step: string): Promise<void> {
    const [seq, since] = [opened, picks];
    const wanted = () => seq === opened && useView.getState().picks === since;
    try {
      await showResult(run, step, wanted);
    } catch (error) {
      if (wanted()) set({ error: `The result could not be shown: ${message(error)}` });
    }
  }

  /** Start the next step in the queue once the one before it is done. */
  async function goOn(run: RunState): Promise<void> {
    const [current, ...rest] = get().queue;
    const job = run.steps.find((s) => s.name === current)?.job?.state;
    if (current === undefined || job === 'queued' || job === 'running') return;
    set({ queue: job === 'done' ? rest : [] });
    // Not awaited: the next step does not wait for the map. Shown once the job is
    // done; its outputs may have appeared a poll before.
    if (job === 'done') void showOnMap(run, current);
    const [next] = get().queue;
    if (next === undefined) return;
    try {
      await submit(run.name, next);
    } catch (error) {
      set({ queue: [], error: message(error) });
    }
  }

  async function submit(run: string, step: string): Promise<void> {
    const { forms, memory } = get();
    const form = forms[step];
    if (form === undefined) throw new Error(`no settings for ${step}`);
    sent[step] = form;
    starting = true;
    try {
      await startStep(run, step, { ...form, memory_budget_bytes: memory * 2 ** 30 });
    } finally {
      starting = false;
      submitted += 1;
    }
  }

  function follow(run: RunState): void {
    window.clearTimeout(timer);
    if (get().queue.length > 0 || run.steps.some((s) => s.status === 'running')) {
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

  /** What those of the named steps that have results last ran with. */
  async function ranWith(run: RunState, names: string[]): Promise<Record<string, StepForm>> {
    const done = get().steps.filter(
      ({ name }) => names.includes(name) && run.steps.find((s) => s.name === name)?.outputs != null,
    );
    const forms = done.map(async (step): Promise<[string, StepForm]> => {
      const record = await fetchRecord(run.name, step.name);
      const params = { ...defaults(step).params, ...record.parameters };
      return [step.name, { params, seed: record.seed }];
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
    ran: {},
    queue: [],
    memory: 4,
    error: null,
    dismissed: [],
    resolutions: {},
    attempt,
    refresh,
    lookAt: (run, resolution) => set({ resolutions: { ...get().resolutions, [run]: resolution } }),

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
      const names = get().steps.map((s) => s.name);
      const ran = run === null ? {} : await ranWith(run, names);
      const forms = {
        ...Object.fromEntries(get().steps.map((s) => [s.name, defaults(s)])),
        ...ran,
      };
      const [tables, regionFiles] =
        run === null
          ? [[], []]
          : await Promise.all([fetchTables(run.name), fetchRegionFiles(run.name)]);
      if (seq !== opened) return;
      sent = {};
      set({ run, forms, ran, queue: [], dismissed: [], tables, regionFiles });
      await showOutputs(name, []);
      if (run !== null && seq === opened) follow(run);
    },
    setForm: (step, form) => set({ forms: { ...get().forms, [step]: form } }),
    upload: async (file) => {
      const { run } = get();
      if (run === null) throw new Error('open an analysis first');
      const table = await uploadTable(run.name, file);
      if (get().run?.name === run.name) {
        set({ tables: [...get().tables.filter((t) => t.name !== table.name), table] });
      }
      return table.name;
    },
    uploadRegions: async (file) => {
      const { run } = get();
      if (run === null) throw new Error('open an analysis first');
      const added = await uploadRegions(run.name, file);
      if (get().run?.name === run.name) {
        set({ regionFiles: [...get().regionFiles.filter((f) => f.name !== added.name), added] });
      }
      return added.name;
    },
    review: async (step, reviewed) => {
      const { run } = get();
      if (run === null) return;
      await reviewStep(run.name, step, reviewed);
      await refresh();
    },
    dismiss: (reminder) => set({ dismissed: [...get().dismissed, reminder] }),
    revert: (step) => {
      const last = get().ran[step];
      if (last) get().setForm(step, last);
    },
    start: async (steps) => {
      const { run, queue } = get();
      const [first] = steps;
      if (run === null || first === undefined || queue.length > 0) return;
      set({ queue: steps });
      picks = useView.getState().picks;
      try {
        await submit(run.name, first);
      } catch (error) {
        set({ queue: [] });
        throw error;
      }
      await poll();
    },
    cancel: async () => {
      const { run, queue } = get();
      const job = run?.steps.find((s) => s.status === 'running')?.job;
      set({ queue: queue.slice(0, 1) });
      if (!job) return;
      await cancelJob(job.id);
      await refresh();
    },
  };
});
