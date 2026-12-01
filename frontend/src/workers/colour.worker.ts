/// <reference lib="webworker" />
/**
 * Computes colour buffers off the main thread. The result's buffer is
 * transferred back, not copied.
 */
import { categoricalColours, type ColourOptions } from '../lib/palettes';

export interface ColourRequest extends ColourOptions {
  id: number;
  codes: Int32Array | null;
  n: number;
}

export interface ColourResponse {
  id: number;
  colours: Uint8Array;
}

self.onmessage = (event: MessageEvent<ColourRequest>) => {
  const { id, codes, n, ...options } = event.data;
  const colours = categoricalColours(codes, n, options);
  const response: ColourResponse = { id, colours };
  (self as DedicatedWorkerGlobalScope).postMessage(response, [colours.buffer]);
};
