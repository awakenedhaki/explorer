import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { api, fetchArray, type DatasetInfo, type Session } from '../api/client';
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
/** All that says which embedding is drawn, and where. */
const placement = () => {
  const { embedding, coords, positions, embedded, camera } = useView.getState();
  return { embedding, coords, positions, embedded, camera };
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

const UMAP = Float32Array.of(0, 1, 2, 3, 4, 5);
const PCA = Float32Array.of(9, 8, 7, 6, NaN, NaN);
/** A dataset with two embeddings, the first of them shown. */
async function withEmbeddings() {
  const info = useDataset.getState().info as DatasetInfo;
  useDataset.setState({ info: { ...info, embeddings: ['X_umap', 'X_pca'] } });
  const columns = vi.mocked(fetchArray).getMockImplementation() as typeof fetchArray;
  vi.mocked(fetchArray).mockImplementation(((path: string, options: never) => {
    if (path !== '/api/embeddings/{name}') return columns(path as never, options);
    const { name } = (options as { path: { name: string } }).path;
    return new Promise((resolve, reject) => {
      requests[name] = {
        answer: () => resolve({ data: name === 'X_umap' ? UMAP : PCA }),
        refuse: () => reject(new Error(`no ${name}`)),
      };
      if (!held) answer(name);
    });
  }) as never);
  await useView.getState().setEmbedding('X_umap', { target: [1, 1, 0], zoom: 2 });
}

test('an embedding that fails to load leaves the one before, and its name', async () => {
  await withEmbeddings();
  const before = placement();
  expect(before).toMatchObject({ embedding: 'X_umap', coords: UMAP, positions: UMAP });

  held = true;
  const loading = useView.getState().setEmbedding('X_pca');
  expect(placement()).toEqual(before);
  refuse('X_pca');
  await loading;
  expect(placement()).toEqual(before);
  expect(useView.getState()).toMatchObject({ error: 'no X_pca', loadingEmbedding: null });
});

test('the name, coordinates and positions of an embedding change together', async () => {
  await withEmbeddings();
  // Drawn in another order, as by a gene's values.
  useView.setState({
    order: Uint32Array.of(2, 0, 1),
    positions: Float32Array.of(4, 5, 0, 1, 2, 3),
  });
  const seen = new Set<string>();
  const stop = useView.subscribe(({ embedding, coords, positions, embedded }) =>
    seen.add([embedding, coords?.[0], positions?.[2], embedded].join('|')),
  );
  await useView.getState().setEmbedding('X_pca');
  stop();
  // The cell without a position is drawn first, then third once the order is dropped.
  expect([...seen]).toEqual(['X_umap|0|0|', 'X_pca|9|9|0,1,1', 'X_pca|9|7|1,1,0']);
});

test('the latest embedding wins, and an earlier one that fails says nothing', async () => {
  await withEmbeddings();
  held = true;
  const { setEmbedding } = useView.getState();
  const first = setEmbedding('X_pca');
  const second = setEmbedding('X_umap');
  refuse('X_pca');
  await first;
  answer('X_umap');
  await second;
  expect(useView.getState()).toMatchObject({ embedding: 'X_umap', coords: UMAP, error: null });
});

test('an embedding loaded while a column is coloured keeps both', async () => {
  await withEmbeddings();
  let finish = () => {};
  vi.mocked(computeColours).mockImplementationOnce(
    () => new Promise((resolve) => (finish = () => resolve({} as never))),
  );
  const colouring = useView.getState().setColourBy('batch');
  await settle();
  await useView.getState().setEmbedding('X_pca');
  finish();
  await colouring;
  expect(placement()).toMatchObject({ embedding: 'X_pca', coords: PCA, positions: PCA });
  expect(shown()).toMatchObject({ colourBy: 'batch', categories: ['x', 'y', 'z'] });
});

test('a session whose embedding fails to load says so, and brings back the rest', async () => {
  await withEmbeddings();
  held = true;
  const restoring = useView.getState().restore({
    embedding: { name: 'X_pca', camera: null },
    colouring: { kind: 'categorical', name: 'cluster', hidden: ['b'], colour_map: 'viridis' },
    point_size: 3,
    opacity: 0.5,
  } as unknown as Session);
  held = false;
  refuse('X_pca');
  await restoring;
  expect(useView.getState()).toMatchObject({
    embedding: 'X_umap',
    coords: UMAP,
    colourBy: 'cluster',
    hidden: [false, true],
    error: 'no X_pca',
  });
});
