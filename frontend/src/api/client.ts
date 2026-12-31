/**
 * The only way the interface talks to the backend.
 *
 * Paths and JSON types come from `schema.ts`, generated from
 * `backend/openapi.json` by `npm run gen:api`; no fetch call is written by
 * hand. Requests are relative to the page, so the app works under a path
 * prefix.
 */
import createClient, { type Middleware } from 'openapi-fetch';

import { decodeArray, type DecodedArray } from './binary';
import type { components, paths } from './schema';
import { forgetToken, getToken } from './token';

export type DatasetInfo = components['schemas']['DatasetInfo'];

/** The page's own directory: `/` normally, `/prefix/` behind a proxy. */
export function baseUrl(base: string = document.baseURI): string {
  return new URL('.', base).href.replace(/\/$/, '');
}

/** The dataset this tab shows, when it was chosen from the server's folder. */
let datasetId: string | null = null;

const auth: Middleware = {
  onRequest({ request }) {
    const token = getToken();
    if (token !== null) request.headers.set('Authorization', `Bearer ${token}`);
    if (datasetId !== null) request.headers.set('X-Tessellum-Dataset', datasetId);
    return request;
  },
};

/** What the user is told once the backend refuses this page. */
export const ACCESS_LOST = 'Open Tessellum again from where you started it';

/** Told after every request whether it was answered, and whether it was refused. */
let heard: (answered: boolean, refused?: boolean) => void = () => {};

export function onContact(listener: (answered: boolean, refused?: boolean) => void): void {
  heard = listener;
}

const contact: Middleware = {
  onResponse({ response }) {
    const refused = response.status === 401;
    heard(true, refused);
    if (!refused) return undefined;
    forgetToken();
    // Wherever this error is shown, it says what the user can do.
    return Response.json({ detail: ACCESS_LOST }, { status: 401 });
  },
  onError({ error }) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) heard(false);
  },
};

export const api = createClient<paths>({ baseUrl: baseUrl() });
api.use(auth, contact);

export class ApiError extends Error {
  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(detail);
  }
}

function fail(response: Response, error: unknown): never {
  const detail =
    typeof error === 'object' && error !== null && 'detail' in error
      ? describe(error.detail)
      : response.statusText;
  throw new ApiError(response.status, detail);
}

/** The backend's message; for a body that fails validation, each problem. */
function describe(detail: unknown): string {
  if (!Array.isArray(detail)) return String(detail);
  return (detail as components['schemas']['ValidationError'][])
    .map(({ loc, msg }) => `${loc.slice(1).join('.')}: ${msg}`)
    .join('; ');
}

/** The query that adds a run's outputs to a route's columns and embeddings. */
export function runQuery(run: string | null): { run?: string } {
  return run === null ? {} : { run };
}

export type StainBox = components['schemas']['StainBox'];

/** A stain's vector, or the background from 1 to 255, in a box on an image. */
export async function readBox(
  { run, source: name, sample }: { run?: string; source: string; sample: string },
  body: StainBox,
): Promise<[number, number, number]> {
  const { data, error, response } = await (run === undefined
    ? api.POST('/api/images/{sample}/stain', {
        params: { path: { sample }, query: { name } },
        body,
      })
    : api.POST('/api/runs/{run}/images/{name}/stain', { params: { path: { run, name } }, body }));
  if (data === undefined) fail(response, error);
  return data.colour as [number, number, number];
}

export type ServerInfo = components['schemas']['ServerInfo'];
export type DatasetEntry = components['schemas']['DatasetEntry'];

/** Ask only for an answer; `onContact` hears whether there was one. */
export async function ping(): Promise<void> {
  await api.GET('/api/health').catch(() => undefined);
}

/** Whether datasets are chosen from a folder, and the memory for a step. */
export async function fetchServer(): Promise<ServerInfo> {
  const { data, error, response } = await api.GET('/api/server');
  if (data === undefined) fail(response, error);
  return data;
}

/** The datasets in the server's folder. */
export async function fetchDatasets(): Promise<DatasetEntry[]> {
  const { data, error, response } = await api.GET('/api/datasets');
  if (data === undefined) fail(response, error);
  return data;
}

/**
 * Open a dataset of the folder; every later request is then about it.
 * Returns the job that prepares it when that has to be waited for. `again`
 * prepares it even if there is a copy already.
 */
export async function openDataset(
  path: string,
  prepare: boolean,
  again = false,
): Promise<JobStatus | null> {
  const { data, error, response } = await api.POST('/api/datasets/open', {
    body: { path, prepare, again },
  });
  if (data === undefined) fail(response, error);
  if (data.dataset) datasetId = data.dataset;
  return data.job ?? null;
}

/** The dataset, with a run's outputs when one is given. */
export async function fetchDataset(run: string | null): Promise<DatasetInfo> {
  const { data, error, response } = await api.GET('/api/dataset', {
    params: { query: runQuery(run) },
  });
  if (data === undefined) fail(response, error);
  return data;
}

type BinaryPath =
  | '/api/lod'
  | '/api/obs/{name}'
  | '/api/embeddings/{name}'
  | '/api/spatial/{sample}'
  | '/api/spatial/{sample}/indices'
  | '/api/expression/{gene}'
  | '/api/images/{sample}/raw/{level}/{col}/{row}'
  | '/api/runs/{run}/images/{name}/raw/{level}/{col}/{row}';

/** Fetch a binary route and decode it into a typed array. */
export async function fetchArray<P extends BinaryPath>(
  path: P,
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<DecodedArray> {
  // openapi-fetch types each path's params; the union here needs a cast.
  const { data, error, response } = await (
    api.GET as (
      p: string,
      o: object,
    ) => Promise<{
      data?: ArrayBuffer;
      error?: unknown;
      response: Response;
    }>
  )(path, { params, parseAs: 'arrayBuffer', signal });
  if (data === undefined) fail(response, error);
  return decodeArray(
    data,
    response.headers.get('X-Dtype') ?? '',
    response.headers.get('X-Shape') ?? '',
  );
}

export type SelectionRequest = components['schemas']['Selection'];

/** Cells inside a polygon, as decided by the backend: sorted `uint32`. */
export async function selectCells(
  body: SelectionRequest,
  run: string | null,
): Promise<Uint32Array> {
  const { data, error, response } = await api.POST('/api/select', {
    params: { query: runQuery(run) },
    body,
    parseAs: 'arrayBuffer',
  });
  if (data === undefined) fail(response, error);
  const decoded = decodeArray(
    data,
    response.headers.get('X-Dtype') ?? '',
    response.headers.get('X-Shape') ?? '',
  );
  return decoded.data as Uint32Array;
}

export type Session = components['schemas']['Session'];
export type CellSet = components['schemas']['CellSet'];

/** The session last saved for this dataset, or null. */
export async function getSession(): Promise<Session | null> {
  const { data, error, response } = await api.GET('/api/session');
  if (data === undefined) fail(response, error);
  // openapi-fetch widens the camera's tuple to number[]; hence the cast.
  return data as Session | null;
}

/** Save a session; the backend checks it and stamps the version and time. */
export async function putSession(session: Session): Promise<Session> {
  const { data, error, response } = await api.PUT('/api/session', { body: session });
  if (data === undefined) fail(response, error);
  return data as Session;
}

/** One set's cell identifiers, as CSV. */
export async function exportCells(body: CellSet): Promise<Blob> {
  const { data, error, response } = await api.POST('/api/export/cells', { body, parseAs: 'blob' });
  if (data === undefined) fail(response, error);
  return data;
}

/** Every cell with one boolean column per set, as CSV. */
export async function exportAnnotations(sets: CellSet[]): Promise<Blob> {
  const { data, error, response } = await api.POST('/api/export/annotations', {
    body: { sets },
    parseAs: 'blob',
  });
  if (data === undefined) fail(response, error);
  return data;
}

export type StepInfo = components['schemas']['StepInfo'];
export type RunSummary = components['schemas']['RunSummary'];
export type RunState = components['schemas']['RunState'];
export type StepState = components['schemas']['StepState'];
export type StepRecord = components['schemas']['StepRecord'];
export type JobStatus = components['schemas']['JobStatus'];

/** The workflow's steps, in order. */
export async function fetchSteps(): Promise<StepInfo[]> {
  const { data, error, response } = await api.GET('/api/workflow/steps');
  if (data === undefined) fail(response, error);
  return data;
}

/** The dataset's runs, oldest first. */
export async function fetchRuns(): Promise<RunSummary[]> {
  const { data, error, response } = await api.GET('/api/runs');
  if (data === undefined) fail(response, error);
  return data;
}

export async function createRun(name: string): Promise<RunSummary> {
  const { data, error, response } = await api.POST('/api/runs', { body: { name } });
  if (data === undefined) fail(response, error);
  return data;
}

/** The state of every step of a run. */
export async function fetchRun(run: string): Promise<RunState> {
  const { data, error, response } = await api.GET('/api/runs/{run}', { params: { path: { run } } });
  if (data === undefined) fail(response, error);
  return data;
}

/** How a step's outputs were made. */
export async function fetchRecord(run: string, step: string): Promise<StepRecord> {
  const { data, error, response } = await api.GET('/api/runs/{run}/steps/{step}/record', {
    params: { path: { run, step } },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** A Python script that repeats a run as a new one. */
export async function fetchScript(run: string): Promise<Blob> {
  const { data, error, response } = await api.GET('/api/runs/{run}/script', {
    params: { path: { run } },
    parseAs: 'blob',
  });
  if (data === undefined) fail(response, error);
  return data as Blob;
}

/** Start a step; its job is then part of the run's state. */
export async function startStep(
  run: string,
  step: string,
  body: components['schemas']['StartStep'],
): Promise<void> {
  const { data, error, response } = await api.POST('/api/runs/{run}/steps/{step}', {
    params: { path: { run, step } },
    body,
  });
  if (data === undefined) fail(response, error);
}

export async function cancelJob(id: string): Promise<void> {
  const { data, error, response } = await api.DELETE('/api/jobs/{job_id}', {
    params: { path: { job_id: id } },
  });
  if (data === undefined) fail(response, error);
}

export type TableInfo = components['schemas']['TableInfo'];

/** The tables kept with a run. */
export async function fetchTables(run: string): Promise<TableInfo[]> {
  const { data, error, response } = await api.GET('/api/runs/{run}/tables', {
    params: { path: { run } },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** Keep a copy of a table with a run. */
export async function uploadTable(run: string, file: File): Promise<TableInfo> {
  const { data, error, response } = await api.POST('/api/runs/{run}/tables', {
    params: { path: { run } },
    body: { name: file.name, text: await file.text() },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** Note that the flags of a step were reviewed, or take that back. */
export async function reviewStep(run: string, step: string, reviewed: boolean): Promise<void> {
  const params = { path: { run, step } };
  const path = '/api/runs/{run}/steps/{step}/review';
  const { error, response } = reviewed
    ? await api.PUT(path, { params })
    : await api.DELETE(path, { params });
  if (!response.ok) fail(response, error);
}

export type Diagnostic = components['schemas']['Diagnostic'];
export type Check = components['schemas']['Check'];

/** What a finished step's diagnostic found; the data of each step has its own shape. */
export async function fetchDiagnostic(run: string, step: string): Promise<Diagnostic> {
  const { data, error, response } = await api.GET('/api/runs/{run}/steps/{step}/diagnostics', {
    params: { path: { run, step } },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** The groups of a categorical cell column, and the cells in each. */
export async function fetchGroups(
  column: string,
  run: string | null,
): Promise<{ name: string; cells: number }[]> {
  const { data, error, response } = await api.POST('/api/summaries/composition', {
    params: { query: runQuery(run) },
    body: { column, cells: [] },
  });
  if (data === undefined) fail(response, error);
  return data.categories.map((name, i) => ({ name, cells: data.total[i] ?? 0 }));
}

type MarkerQuery = NonNullable<paths['/api/runs/{run}/markers']['get']['parameters']['query']>;
export type MarkerEffect = NonNullable<MarkerQuery['effect']>;
export type MarkerSummary = NonNullable<MarkerQuery['summary']>;
export type MarkerRow = components['schemas']['MarkerRow'];

/** The genes that best mark one group of a run's `markers` step. */
export async function fetchMarkers(run: string, query: MarkerQuery): Promise<MarkerRow[]> {
  const { data, error, response } = await api.GET('/api/runs/{run}/markers', {
    params: { path: { run }, query },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** Every gene and summary for one group, as a CSV file. */
export async function fetchMarkersCsv(
  run: string,
  query: Omit<MarkerQuery, 'limit'>,
): Promise<Blob> {
  const { data, error, response } = await api.GET('/api/runs/{run}/markers.csv', {
    params: { path: { run }, query },
    parseAs: 'blob',
  });
  if (data === undefined) fail(response, error);
  return data as Blob;
}

export type DeRow = components['schemas']['DeRow'];
export type DeGenes = components['schemas']['DeGenes'];

/** The genes of one group with the lowest p-values. */
export async function fetchDe(run: string, group: string, limit: number): Promise<DeRow[]> {
  const { data, error, response } = await api.GET('/api/runs/{run}/de', {
    params: { path: { run }, query: { group, limit } },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** Every gene of one group, for its plots. */
export async function fetchDeGenes(run: string, group: string): Promise<DeGenes> {
  const { data, error, response } = await api.GET('/api/runs/{run}/de/genes', {
    params: { path: { run }, query: { group } },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** Every gene of one group, as a CSV file that names its design and samples. */
export async function fetchDeCsv(run: string, group: string): Promise<Blob> {
  const { data, error, response } = await api.GET('/api/runs/{run}/de.csv', {
    params: { path: { run }, query: { group } },
    parseAs: 'blob',
  });
  if (data === undefined) fail(response, error);
  return data as Blob;
}

export type RegionFileInfo = components['schemas']['RegionFileInfo'];
export type RegionOutline = components['schemas']['RegionOutline'];

/** The files of regions kept with a run. */
export async function fetchRegionFiles(run: string): Promise<RegionFileInfo[]> {
  const { data, error, response } = await api.GET('/api/runs/{run}/region-files', {
    params: { path: { run } },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** Keep a copy of a GeoJSON file of regions with a run. */
export async function uploadRegions(run: string, file: File): Promise<RegionFileInfo> {
  const { data, error, response } = await api.POST('/api/runs/{run}/region-files', {
    params: { path: { run } },
    body: { name: file.name, text: await file.text() },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** The regions of a sample, as the regions step used them. */
export async function fetchOutlines(run: string, sample: string): Promise<RegionOutline[]> {
  const { data, error, response } = await api.GET('/api/runs/{run}/regions', {
    params: { path: { run }, query: { sample } },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** The names of a sample's own tissue images, such as `hires`. */
export async function fetchImageNames(sample: string): Promise<string[]> {
  const { data, error, response } = await api.GET('/api/spatial/{sample}/info', {
    params: { path: { sample } },
  });
  if (data === undefined) fail(response, error);
  return data.images;
}

export type Transform = components['schemas']['Transform'];
export type RunImageInfo = components['schemas']['RunImageInfo'];

/** The images added to a run. */
export async function fetchImages(run: string): Promise<RunImageInfo[]> {
  const { data, error, response } = await api.GET('/api/runs/{run}/images', {
    params: { path: { run } },
  });
  if (data === undefined) fail(response, error);
  return data as RunImageInfo[]; // openapi-fetch widens tuples to number[]
}

/** Start copying an image, from a path on the backend's computer, into a run. */
export async function startImage(run: string, path: string, name: string): Promise<JobStatus> {
  const { data, error, response } = await api.POST('/api/runs/{run}/images', {
    params: { path: { run } },
    body: { path, name },
  });
  if (data === undefined) fail(response, error);
  return data;
}

export async function fetchJob(id: string): Promise<JobStatus> {
  const { data, error, response } = await api.GET('/api/jobs/{job_id}', {
    params: { path: { job_id: id } },
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** Where the run's images lie. */
export async function fetchTransforms(run: string): Promise<Transform[]> {
  const { data, error, response } = await api.GET('/api/runs/{run}/transforms', {
    params: { path: { run } },
  });
  if (data === undefined) fail(response, error);
  return data as Transform[]; // openapi-fetch widens tuples to number[]
}

/** Save where an image lies, replacing what was saved before. */
export async function putTransform(
  run: string,
  name: string,
  body: components['schemas']['NewTransform'],
): Promise<Transform> {
  const { data, error, response } = await api.PUT('/api/runs/{run}/transforms/{name}', {
    params: { path: { run, name } },
    body,
  });
  if (data === undefined) fail(response, error);
  return data as Transform; // openapi-fetch widens tuples to number[]
}

/** Read a matrix file; the backend checks it. */
export async function parseMatrix(
  name: string,
  text: string,
): Promise<components['schemas']['FromMatrix']> {
  const { data, error, response } = await api.POST('/api/transforms/matrix', {
    body: { name, text },
  });
  if (data === undefined) fail(response, error);
  return data;
}

type LandmarksToWrite = components['schemas']['LandmarksToWrite'];
export type TextFile = components['schemas']['TextFile'];
export type OpenedLandmarks = components['schemas']['OpenedLandmarks'];

/** Landmarks of an image as a file to share, saved or not. */
export async function writeLandmarks(
  run: string,
  name: string,
  body: LandmarksToWrite,
): Promise<TextFile> {
  const { data, error, response } = await api.POST('/api/runs/{run}/images/{name}/landmarks/file', {
    params: { path: { run, name } },
    body,
  });
  if (data === undefined) fail(response, error);
  return data;
}

/** Read a file of landmarks, checked against an image; nothing is saved. */
export async function readLandmarks(
  run: string,
  name: string,
  body: components['schemas']['LandmarksToRead'],
): Promise<OpenedLandmarks> {
  const { data, error, response } = await api.POST('/api/runs/{run}/images/{name}/landmarks/open', {
    params: { path: { run, name } },
    body,
  });
  if (data === undefined) fail(response, error);
  return data as OpenedLandmarks; // openapi-fetch widens tuples to number[]
}

/** Fit a transform to landmarks, without saving it. */
export async function fitLandmarks(
  body: components['schemas']['FromLandmarks'],
): Promise<components['schemas']['FitResult']> {
  const { data, error, response } = await api.POST('/api/transforms/fit', { body });
  if (data === undefined) fail(response, error);
  return data;
}

export type ImageRanges = components['schemas']['ImageRanges'];

/** The automatic ranges that all samples with an image of this name share. */
export async function fetchImageRanges(name: string): Promise<ImageRanges> {
  const { data, error, response } = await api.GET('/api/image-ranges/{name}', {
    params: { path: { name } },
  });
  if (data === undefined) fail(response, error);
  return data as ImageRanges; // tuples, widened to number[]
}
