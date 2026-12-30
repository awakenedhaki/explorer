import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { api, fetchArray, type DatasetInfo } from '../api/client';
import { computeColours } from '../lib/colourer';
import { useDataset } from './dataset';
import { useView } from './view';

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  fetchArray: vi.fn(),
  api: { GET: vi.fn() },
}));
vi.mock('../lib/colourer', () => ({ computeColours: vi.fn() }));

const CLUSTERS = { categories: ['a', 'b'], counts: [2, 1], missing: 0 };
const BATCHES = { categories: ['x', 'y', 'z'], counts: [1, 1, 1], missing: 0 };

/** Requests under way, by column or gene, and by layer when there is one. */
let requests: Record<string, { answer: () => void; refuse: () => void }>;
const answer = (key: string) => requests[key]?.answer();
const refuse = (key: string) => requests[key]?.refuse();
/** Whether requests wait for the test to answer them. */
let held: boolean;

const initial = useView.getState();
beforeEach(() => {
  requests = {};
  held = false;
  const columns = [
    { name: 'cluster', kind: 'categorical' },
    { name: 'batch', kind: 'categorical' },
    { name: 'depth', kind: 'continuous' },
    { name: 'dates', kind: 'unsupported' },
  ];
  useDataset.setState({ info: { n_obs: 3, embeddings: [], columns } as unknown as DatasetInfo });
  vi.mocked(fetchArray).mockImplementation(((
    _: string,
    { path, query }: { path: { name?: string; gene?: string }; query: { layer?: string } },
  ) => {
    const name = path.gene ?? path.name ?? '';
    const key = query.layer === undefined ? name : `${name}/${query.layer}`;
    const data = ['cluster', 'batch'].includes(name)
      ? Int32Array.of(0, 0, 1)
      : Float32Array.of(1, 2, 3);
    return new Promise((resolve, reject) => {
      requests[key] = {
        answer: () => resolve({ data }),
        refuse: () => reject(new Error(`no ${key}`)),
      };
      if (!held) answer(key);
    });
  }) as never);
  vi.mocked(api.GET).mockImplementation(((_: string, options: never) => {
    const { name } = (options as { params: { path: { name: string } } }).params.path;
    return Promise.resolve({ data: name === 'cluster' ? CLUSTERS : BATCHES });
  }) as never);
  vi.mocked(computeColours).mockImplementation((request) =>
    Promise.resolve({
      colours: Uint8Array.of(request.kind === 'categorical' ? 1 : 2),
      positions: null,
      order: null,
      visible: null,
      range: request.kind === 'categorical' ? null : { min: 1, max: 3 },
    } as never),
  );
});
afterEach(() => {
  useView.setState(initial, true);
  vi.clearAllMocks();
});

/** All that says what the colours are of. */
const shown = () => {
  const { colourBy, colourKind, layer, codes, values, categories, counts, colours, shownRange } =
    useView.getState();
  return { colourBy, colourKind, layer, codes, values, categories, counts, colours, shownRange };
};
/** Let everything that can go on do so. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

test('a column that fails to load leaves the one before, and its name', async () => {
  const { setColourBy } = useView.getState();
  await setColourBy('cluster');
  const before = shown();
  expect(before).toMatchObject({ colourBy: 'cluster', categories: ['a', 'b'], counts: [2, 1] });

  held = true;
  const loading = setColourBy('batch');
  expect(shown()).toEqual(before);
  refuse('batch');
  await loading;
  expect(shown()).toEqual(before);
  expect(useView.getState().error).toBe('no batch');
});

test('a gene that fails to load leaves the column before, and its name', async () => {
  await useView.getState().setColourBy('cluster');
  const before = shown();
  held = true;
  const loading = useView.getState().setGene('FAILS');
  expect(shown()).toEqual(before);
  refuse('FAILS');
  await loading;
  expect(shown()).toEqual(before);
  expect(useView.getState().error).toBe('no FAILS');
});

test('a layer that fails to load leaves the one before, and its name', async () => {
  await useView.getState().setGene('LAYERED');
  const before = shown();
  held = true;
  const loading = useView.getState().setLayer('raw');
  refuse('LAYERED/raw');
  await loading;
  expect(shown()).toEqual(before);
  expect(useView.getState().error).toBe('no LAYERED/raw');
});

test('a column that cannot be shown leaves the one before, and its name', async () => {
  await useView.getState().setColourBy('cluster');
  const before = shown();
  await useView.getState().setColourBy('dates');
  expect(shown()).toEqual(before);
  expect(useView.getState().error).toBe('cannot colour by dates');
});

test('the name, values, range and colours change together', async () => {
  await useView.getState().setColourBy('cluster');
  const seen = new Set<string>();
  const stop = useView.subscribe(() => {
    const { colourBy, values, shownRange, colours } = shown();
    seen.add([colourBy, values !== null, shownRange !== null, colours?.[0]].join());
  });
  await useView.getState().setColourBy('depth');
  stop();
  expect([...seen]).toEqual(['cluster,false,false,1', 'depth,true,true,2']);
});

test('the latest choice wins, and an earlier one that fails says nothing', async () => {
  held = true;
  const { setColourBy, setGene } = useView.getState();
  const first = setColourBy('depth');
  const second = setGene('LATEST');
  answer('LATEST');
  await second;
  refuse('depth');
  await first;
  expect(useView.getState()).toMatchObject({ colourBy: 'LATEST', colourKind: 'gene', error: null });
});

test('a layer chosen while a gene loads is the one that gene is read from', async () => {
  held = true;
  const { setGene, setLayer } = useView.getState();
  void setGene('PENDING');
  const loading = setLayer('raw');
  answer('PENDING');
  answer('PENDING/raw');
  await loading;
  expect(shown()).toMatchObject({ colourBy: 'PENDING', colourKind: 'gene', layer: 'raw' });
});

test('a setting changed while colours are computed does not lose the choice', async () => {
  await useView.getState().setColourBy('cluster');
  let finish = () => {};
  vi.mocked(computeColours).mockImplementationOnce(
    () => new Promise((resolve) => (finish = () => resolve({} as never))),
  );
  const loading = useView.getState().setColourBy('batch');
  await settle();
  useView.getState().setOpacity(0.5);
  finish();
  await loading;
  expect(shown()).toMatchObject({ colourBy: 'batch', categories: ['x', 'y', 'z'] });
  expect(vi.mocked(computeColours).mock.lastCall?.[0]).toMatchObject({ opacity: 0.5 });
});
