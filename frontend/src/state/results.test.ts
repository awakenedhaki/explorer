/** What the map shows once a step that the user started is done. */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import * as client from '../api/client';
import type { DatasetInfo, RunState, Session, StepInfo } from '../api/client';
import { useDataset } from './dataset';
import { useView } from './view';
import { useWorkflow } from './workflow';

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof client>()),
  fetchArray: vi.fn(),
  api: { GET: vi.fn() },
  fetchRun: vi.fn(),
  fetchRecord: vi.fn(),
  fetchDiagnostic: vi.fn(),
  startStep: vi.fn(),
  fetchTables: vi.fn(() => Promise.resolve([])),
  fetchRegionFiles: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../lib/colourer', () => ({
  computeColours: vi.fn(() =>
    Promise.resolve({ colours: null, positions: null, order: null, visible: null, range: null }),
  ),
}));

const NAMES = ['umap_a', 'umap_b', 'clustering', 'labels_manual'];
// The source has an X_umap_a and a cell_label of its own.
const info = {
  n_obs: 3,
  embeddings: ['X_umap', 'X_umap_a', 'X_umap_a (umap_a)', 'X_umap_b'],
  embedding_steps: { 'X_umap_a (umap_a)': 'umap_a', X_umap_b: 'umap_b' },
  columns: [
    { name: 'cluster', kind: 'categorical', step: null },
    { name: 'batch', kind: 'categorical', step: null },
    { name: 'leiden_r0.5', kind: 'categorical', step: 'clustering' },
    { name: 'leiden_r1', kind: 'categorical', step: 'clustering' },
    { name: 'cell_label', kind: 'categorical', step: null },
    { name: 'cell_label (labels_manual)', kind: 'categorical', step: 'labels_manual' },
  ],
} as unknown as DatasetInfo;
const RESOLUTIONS = [
  { name: 'leiden_r0.5', resolution: 0.5 },
  { name: 'leiden_r1', resolution: 1 },
];

let jobs: Record<string, string>;
let finished: Record<string, string>;
let run: string;
let runs = 0;
/** Loads that wait for the test, by the name of what they load. */
let held: Set<string>;
let waiting: Record<string, { answer: () => void; refuse: () => void }>;

const state = (name: string): RunState =>
  ({
    name,
    steps: NAMES.map((step) => ({
      name: step,
      status: jobs[step] ?? 'not run',
      outputs: finished[step] ? 'done' : null,
      finished: finished[step] ?? null,
      job: jobs[step] && { id: step, state: jobs[step] },
    })),
  }) as unknown as RunState;

const initial = [useWorkflow.getState(), useView.getState(), useDataset.getState()] as const;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  jobs = {};
  finished = {};
  held = new Set();
  waiting = {};
  run = `run${++runs}`; // so that no diagnostic of an earlier test is remembered
  vi.mocked(client.fetchArray).mockImplementation(((
    _: string,
    { path }: { path: { name?: string; gene?: string } },
  ) => {
    const name = path.name ?? path.gene ?? '';
    return new Promise((resolve, reject) => {
      const data = Float32Array.of(0, 0, 1, 1, 2, 2);
      waiting[name] = {
        answer: () => resolve({ data }),
        refuse: () => reject(new Error(`no ${name}`)),
      };
      if (!held.has(name)) resolve({ data });
    });
  }) as never);
  vi.mocked(client.api.GET).mockResolvedValue({
    data: { categories: ['a'], counts: [3], missing: 0 },
  } as never);
  vi.mocked(client.fetchRun).mockImplementation((name) => Promise.resolve(state(name)));
  vi.mocked(client.fetchRecord).mockResolvedValue({ parameters: {}, seed: 0 } as never);
  vi.mocked(client.startStep).mockImplementation((_, step) => {
    jobs[step] = 'running';
    return Promise.resolve({} as never);
  });
  vi.mocked(client.fetchDiagnostic).mockResolvedValue({ data: { results: RESOLUTIONS } } as never);
  useDataset.setState({ info, showRun: () => Promise.resolve() });
  const form = { params: {}, seed: 0 };
  useWorkflow.setState({
    steps: NAMES.map((n) => ({ name: n, parameters: { properties: {} } }) as unknown as StepInfo),
    run: state(run),
    forms: Object.fromEntries(NAMES.map((n) => [n, form])),
  });
  await useView.getState().setEmbedding('X_umap');
  await useView.getState().setColourBy('cluster');
});
afterEach(() => {
  useWorkflow.setState(initial[0], true);
  useView.setState(initial[1], true);
  useDataset.setState(initial[2], true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const view = () => useView.getState();
const shown = () => [view().embedding, view().colourBy];
const error = () => useWorkflow.getState().error;
const start = (...steps: string[]) => useWorkflow.getState().start(steps);
const started = () => vi.mocked(client.startStep).mock.calls.map(([, step]) => step);
const settle = () => vi.advanceTimersByTimeAsync(500);
async function end(step: string, job = 'done') {
  jobs[step] = job;
  if (job === 'done') finished[step] = `${step} done`;
  await settle();
}
async function answer(name: string) {
  waiting[name]?.answer();
  await settle();
}

test('each layout of a row is shown, the run’s own where the source has the name', async () => {
  await start('umap_a', 'umap_b');
  await end('umap_a');
  expect(shown()).toEqual(['X_umap_a (umap_a)', 'cluster']);
  await end('umap_b');
  expect(shown()).toEqual(['X_umap_b', 'cluster']);
  expect(view().picks).toBe(0); // the app's own switch is not a choice
});

test('clusters are coloured by resolution 1, and labels by the step’s column', async () => {
  await start('clustering');
  await end('clustering');
  expect(view().colourBy).toBe('leiden_r1');
  await start('labels_manual');
  await end('labels_manual');
  expect(view().colourBy).toBe('cell_label (labels_manual)');
});

test('clusters are coloured by the resolution that the report has open', async () => {
  useWorkflow.getState().lookAt(run, 'leiden_r0.5');
  await start('clustering');
  await end('clustering');
  expect(view().colourBy).toBe('leiden_r0.5');
});

test.each([
  ['an embedding', () => view().pickEmbedding('X_umap_a'), ['X_umap_a', 'cluster']],
  ['a column', () => view().pickColumn('batch'), ['X_umap', 'batch']],
  ['a gene', () => view().pickGene('CD3E'), ['X_umap', 'CD3E']],
])('a choice of %s made while the step runs wins', async (_, choose, expected) => {
  await start('umap_a', 'umap_b');
  await choose();
  await end('umap_a');
  await end('umap_b');
  expect(shown()).toEqual(expected);
});

test('a choice made before the start does not hold the map', async () => {
  await view().pickColumn('batch');
  await start('umap_a');
  await end('umap_a');
  expect(shown()).toEqual(['X_umap_a (umap_a)', 'batch']);
});

test('a choice still loading when the step ends wins', async () => {
  held.add('X_umap_a');
  await start('umap_a');
  void view().pickEmbedding('X_umap_a');
  await end('umap_a');
  await answer('X_umap_a');
  expect(view().embedding).toBe('X_umap_a');
});

test('a choice that fails to load still wins', async () => {
  held.add('batch');
  await start('clustering');
  void view().pickColumn('batch');
  waiting.batch?.refuse();
  await end('clustering');
  expect(view().colourBy).toBe('cluster');
  expect(error()).toBeNull();
});

test('a choice made while the result loads drops the result', async () => {
  held.add('X_umap_a (umap_a)');
  await start('umap_a');
  await end('umap_a');
  await view().pickColumn('batch');
  await answer('X_umap_a (umap_a)');
  expect(shown()).toEqual(['X_umap', 'batch']);
  expect(view().loadingEmbedding).toBeNull();
});

test('a layer chosen for a gene is a choice, also over colours loading by themselves', async () => {
  await view().setGene('CD3E');
  held.add('leiden_r1');
  await start('clustering');
  await end('clustering');
  await view().setLayer('counts');
  await answer('leiden_r1');
  expect(view()).toMatchObject({ colourBy: 'CD3E', layer: 'counts', picks: 1, loading: null });
});

test('a session and the default view are not choices', async () => {
  await start('umap_a');
  await view().restore({
    embedding: { name: 'X_umap_a', camera: null },
    colouring: { kind: 'gene', name: 'CD3E', layer: 'counts', hidden: [] },
  } as unknown as Session);
  await view().setColourBy('batch');
  await view().setLayer(null);
  expect(view().picks).toBe(0);
  await end('umap_a');
  expect(view().embedding).toBe('X_umap_a (umap_a)');
});

test.each(['failed', 'cancelled'])('a step that %s changes nothing', async (job) => {
  await start('umap_a');
  await end('umap_a', job);
  expect(shown()).toEqual(['X_umap', 'cluster']);
});

test('a step this window did not start does not move the map', async () => {
  finished.umap_a = 'done';
  await useWorkflow.getState().refresh();
  expect(view().embedding).toBe('X_umap');
});

test.each(['while the step runs', 'while its result loads'])(
  'nothing is shown once another analysis is open: %s',
  async (when) => {
    held.add('X_umap_a (umap_a)');
    await start('umap_a');
    if (when === 'while its result loads') await end('umap_a');
    await useWorkflow.getState().open('other');
    await end('umap_a');
    await answer('X_umap_a (umap_a)');
    expect(view().embedding).toBe('X_umap');
    expect(view().loadingEmbedding).toBeNull();
  },
);

test.each([
  ['umap_a', 'X_umap_a (umap_a)'],
  ['clustering', 'leiden_r1'],
])('a result of %s that fails to load leaves the view, and is said', async (step, name) => {
  held.add(name);
  await start(step);
  await end(step);
  waiting[name]?.refuse();
  await settle();
  expect(shown()).toEqual(['X_umap', 'cluster']);
  expect(error()).toBe(`The result could not be shown: no ${name}`);
});

test('the next step neither waits for the map nor starts twice', async () => {
  held.add('X_umap_a (umap_a)');
  await start('umap_a', 'umap_b');
  await end('umap_a');
  expect(started()).toEqual(['umap_a', 'umap_b']);
  await useWorkflow.getState().refresh();
  await answer('X_umap_a (umap_a)');
  expect(started()).toEqual(['umap_a', 'umap_b']);
  expect(view().embedding).toBe('X_umap_a (umap_a)');
});

test('a result whose outputs appear a poll before its job is done is still shown', async () => {
  await start('clustering');
  finished.clustering = 'clustering done';
  await settle();
  expect(view().colourBy).toBe('cluster');
  jobs.clustering = 'done';
  await settle();
  expect(view().colourBy).toBe('leiden_r1');
});
