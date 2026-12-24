/** Promise wrapper around the colour worker. */
import type { ColourRequest, ColourResponse } from '../workers/colour.worker';

type Request = ColourRequest extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never;

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, (response: ColourResponse) => void>();

function getWorker(): Worker {
  if (worker === null) {
    worker = new Worker(new URL('../workers/colour.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<ColourResponse>) => {
      pending.get(event.data.id)?.(event.data);
      pending.delete(event.data.id);
    };
  }
  return worker;
}

/** Compute colours, and for continuous values the draw order, in the worker. */
export function computeColours(request: Request): Promise<ColourResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    getWorker().postMessage({ ...request, id } as ColourRequest);
  });
}
