/** Promise wrapper around the colour worker; only the latest request is kept. */
import type { ColourOptions } from './palettes';
import type { ColourRequest, ColourResponse } from '../workers/colour.worker';

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, (colours: Uint8Array) => void>();

function getWorker(): Worker {
  if (worker === null) {
    worker = new Worker(new URL('../workers/colour.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<ColourResponse>) => {
      pending.get(event.data.id)?.(event.data.colours);
      pending.delete(event.data.id);
    };
  }
  return worker;
}

/** Compute an RGBA buffer for `n` cells in the worker. */
export function computeColours(
  codes: Int32Array | null,
  n: number,
  options: ColourOptions,
): Promise<Uint8Array> {
  const id = nextId++;
  const request: ColourRequest = { id, codes, n, ...options };
  return new Promise((resolve) => {
    pending.set(id, resolve);
    getWorker().postMessage(request);
  });
}
