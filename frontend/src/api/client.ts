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
import { getToken } from './token';

export type DatasetInfo = components['schemas']['DatasetInfo'];

/** The page's own directory: `/` normally, `/prefix/` behind a proxy. */
export function baseUrl(base: string = document.baseURI): string {
  return new URL('.', base).href.replace(/\/$/, '');
}

const auth: Middleware = {
  onRequest({ request }) {
    const token = getToken();
    if (token !== null) request.headers.set('Authorization', `Bearer ${token}`);
    return request;
  },
};

export const api = createClient<paths>({ baseUrl: baseUrl() });
api.use(auth);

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
      ? String(error.detail)
      : response.statusText;
  throw new ApiError(response.status, detail);
}

export async function fetchDataset(): Promise<DatasetInfo> {
  const { data, error, response } = await api.GET('/api/dataset');
  if (data === undefined) fail(response, error);
  return data;
}

type BinaryPath =
  | '/api/obs/{name}'
  | '/api/embeddings/{name}'
  | '/api/spatial/{sample}'
  | '/api/spatial/{sample}/indices'
  | '/api/expression/{gene}';

/** Fetch a binary route and decode it into a typed array. */
export async function fetchArray<P extends BinaryPath>(
  path: P,
  params: Record<string, unknown>,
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
  )(path, { params, parseAs: 'arrayBuffer' });
  if (data === undefined) fail(response, error);
  return decodeArray(
    data,
    response.headers.get('X-Dtype') ?? '',
    response.headers.get('X-Shape') ?? '',
  );
}

export type SelectionRequest = components['schemas']['Selection'];

/** Cells inside a polygon, as decided by the backend: sorted `uint32`. */
export async function selectCells(body: SelectionRequest): Promise<Uint32Array> {
  const { data, error, response } = await api.POST('/api/select', {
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
