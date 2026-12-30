import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import * as client from '../api/client';
import type { RunState, StepInfo } from '../api/client';
import { useDataset } from './dataset';
import { useView } from './view';
import { settingsChanged, useWorkflow } from './workflow';

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof client>()),
  fetchRun: vi.fn(),
  fetchRecord: vi.fn(),
  startStep: vi.fn(),
  cancelJob: vi.fn(),
}));

const parameters = { properties: { k: { type: 'integer', default: 10 } } };
const steps = ['a', 'b'].map(
  (name) => ({ name, title: name, depends_on: [], random: true, parameters }) as StepInfo,
);
type Job = 'running' | 'done' | 'failed' | 'cancelled';
let jobs: Record<string, Job>;
const started = () => vi.mocked(client.startStep).mock.calls.map(([, step]) => step);
const state = (): RunState =>
  ({
    name: 'run',
    steps: steps.map(({ name }) => {
      const job = jobs[name];
      return {
        name,
        status: job === undefined || job === 'cancelled' ? 'not run' : job,
        outputs: job === 'done' ? 'done' : null,
        finished: job === 'done' ? `${name} done` : null,
        flags: [],
        reviewed: null,
        unreviewed_inputs: [],
        changed_inputs: [],
        job: job && { id: name, state: job },
      };
    }),
  }) as unknown as RunState;

const initial = useWorkflow.getState();
const initialView = useView.getState();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  jobs = {};
  vi.mocked(client.fetchRun).mockImplementation(() => Promise.resolve(state()));
  vi.mocked(client.startStep).mockImplementation((_, step) => {
    jobs[step] = 'running';
    return Promise.resolve({} as never);
  });
  // The record names a default that the form was sent without.
  vi.mocked(client.fetchRecord).mockResolvedValue({ parameters: { k: 5, l: 1 }, seed: 3 } as never);
  useDataset.setState({ showRun: () => Promise.resolve() });
  const form = { params: { k: 5 }, seed: 3 };
  useWorkflow.setState({ steps, run: state(), forms: { a: form, b: form } });
});
afterEach(() => {
  useWorkflow.setState(initial, true);
  useView.setState(initialView, true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const poll = () => vi.advanceTimersByTimeAsync(500);

test('the second step starts once the first is done, with its results as they were set', async () => {
  await useWorkflow.getState().start(['a', 'b']);
  await poll();
  expect(started()).toEqual(['a']);
  jobs.a = 'done';
  await poll();
  expect(started()).toEqual(['a', 'b']);
  jobs.b = 'done';
  await poll();
  expect(useWorkflow.getState().queue).toEqual([]);
  // The record says more than the form did; that is not a change the user made.
  for (const step of steps) expect(settingsChanged(useWorkflow.getState(), step)).toBe(false);
});

test('an answer from before a step was started does not end the queue', async () => {
  jobs.a = 'failed'; // the time before
  let answer: (run: RunState) => void = () => undefined;
  vi.mocked(client.fetchRun).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const [old, early] = [state(), useWorkflow.getState().refresh()];
  await useWorkflow.getState().start(['a', 'b']);
  answer(old);
  await early;
  expect(useWorkflow.getState().queue).toEqual(['a', 'b']);
});

test.each(['failed', 'cancelled'] as const)('nothing follows a step that %s', async (end) => {
  await useWorkflow.getState().start(['a', 'b']);
  jobs.a = end;
  await poll();
  await poll();
  expect(started()).toEqual(['a']);
  expect(useWorkflow.getState().queue).toEqual([]);
});

test('a step that cannot start is reported, and nothing waits for it', async () => {
  vi.mocked(client.startStep).mockRejectedValueOnce(new Error('refused'));
  const { attempt, start } = useWorkflow.getState();
  await attempt(() => start(['a', 'b']));
  expect(useWorkflow.getState()).toMatchObject({ queue: [], error: 'refused' });
  await start(['a', 'b']);
  jobs.a = 'done';
  vi.mocked(client.startStep).mockRejectedValueOnce(new Error('refused too'));
  await poll();
  expect(useWorkflow.getState()).toMatchObject({ queue: [], error: 'refused too' });
});

test('a changed setting is seen, and can be taken back', async () => {
  await useWorkflow.getState().start(['a']);
  jobs.a = 'done';
  await poll();
  const [a] = steps as [StepInfo];
  const changed = () => settingsChanged(useWorkflow.getState(), a);
  useWorkflow.getState().setForm('a', { params: { k: 6, l: 1 }, seed: 3 });
  expect(changed()).toBe(true);
  useWorkflow.getState().revert('a');
  expect(changed()).toBe(false);
  useWorkflow.getState().setForm('a', { params: { l: 1, k: 5 }, seed: 4 });
  expect(changed()).toBe(true);
});

/** Open a run that writes `made`, with `chosen` loading over X_umap; what is loaded for it. */
async function openWhileLoading(chosen: string, made: string[]) {
  const info = (steps: Record<string, string>) =>
    ({
      embeddings: ['X_umap', ...made],
      embedding_steps: steps,
      columns: [],
    }) as unknown as client.DatasetInfo;
  useDataset.setState({
    info: info({}),
    showRun: () => {
      useDataset.setState({ info: info(Object.fromEntries(made.map((name) => [name, 'a']))) });
      return Promise.resolve();
    },
  });
  const camera = { target: [0, 0, 0] as [number, number, number], zoom: 1 };
  const setEmbedding = vi.fn(() => Promise.resolve());
  const loadingEmbedding = { name: chosen, camera: null };
  useView.setState({ embedding: 'X_umap', camera, loadingEmbedding, setEmbedding });
  useWorkflow.setState({ steps: [] });
  await useWorkflow.getState().open(null);
  return setEmbedding.mock.calls;
}

test('an embedding still loading when a run opens is loaded from that run, and fitted', async () => {
  expect(await openWhileLoading('X_pca', ['X_pca'])).toEqual([['X_pca', null]]);
});

test('an embedding still loading that the run does not have gives way to the default', async () => {
  expect(await openWhileLoading('X_gone', [])).toEqual([['X_umap']]);
});

test('an embedding still loading that the run did not make is left to load', async () => {
  expect(await openWhileLoading('X_umap', ['X_pca'])).toEqual([]);
});
