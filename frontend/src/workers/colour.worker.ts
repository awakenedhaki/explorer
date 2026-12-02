/// <reference lib="webworker" />
/**
 * Computes colour buffers off the main thread. Result buffers are
 * transferred back, not copied.
 */
import { gatherSample } from '../lib/gather';
import { continuousColours, type ContinuousOptions, type Range } from '../lib/continuous';
import { categoricalColours, type ColourOptions } from '../lib/palettes';

export type ColourRequest =
  | ({ id: number; kind: 'categorical'; codes: Int32Array | null; n: number } & ColourOptions)
  | ({
      id: number;
      kind: 'continuous';
      values: Float32Array;
      coords: Float32Array;
    } & ContinuousOptions)
  | {
      id: number;
      kind: 'gather';
      colours: Uint8Array;
      order: Uint32Array | null;
      indices: Int32Array;
      coords: Float32Array;
    };

export interface ColourResponse {
  id: number;
  colours: Uint8Array;
  /**
   * The cell drawn at each point, and reordered positions; absent when cells
   * keep their order.
   */
  order: Uint32Array | null;
  positions: Float32Array | null;
  range: Range | null;
}

self.onmessage = (event: MessageEvent<ColourRequest>) => {
  const request = event.data;
  let response: ColourResponse;
  if (request.kind === 'categorical') {
    const { id, codes, n, ...options } = request;
    const colours = categoricalColours(codes, n, options);
    response = { id, colours, order: null, positions: null, range: null };
  } else if (request.kind === 'continuous') {
    const { id, values, coords, ...options } = request;
    response = { id, ...continuousColours(values, coords, options) };
  } else {
    const { id, colours, order, indices, coords } = request;
    const sample = gatherSample(colours, order, indices, coords);
    response = { id, ...sample, order: sample.cells, range: null };
  }
  const transfer = [response.colours.buffer, response.order?.buffer, response.positions?.buffer];
  (self as DedicatedWorkerGlobalScope).postMessage(
    response,
    transfer.filter((b): b is ArrayBuffer => b !== undefined),
  );
};
