/// <reference lib="webworker" />
/**
 * Computes colour buffers off the main thread. Result buffers are
 * transferred back, not copied.
 */
import { continuousColours, type ContinuousOptions, type Range } from '../lib/continuous';
import { gatherSample } from '../lib/gather';
import { highlight, type HighlightOptions } from '../lib/highlight';
import { categoricalColours, type ColourOptions } from '../lib/palettes';

export type ColourRequest =
  | ({ id: number; kind: 'categorical'; n: number } & ColourOptions & HighlightOptions)
  | ({
      id: number;
      kind: 'continuous';
      values: Float32Array;
      coords: Float32Array | null;
    } & ContinuousOptions &
      HighlightOptions)
  | {
      id: number;
      kind: 'gather';
      colours: Uint8Array;
      order: Uint32Array | null;
      visible: Float32Array | null;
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
  /** 1 or 0 per drawn point; null when all are visible. */
  visible: Float32Array | null;
  range: Range | null;
}

function respond(request: ColourRequest): ColourResponse {
  if (request.kind === 'gather') {
    const { id, colours, order, visible, indices, coords } = request;
    const sample = gatherSample(colours, order, visible, indices, coords);
    return { id, ...sample, order: sample.cells, range: null };
  }
  const { codes, hidden, selected } = request;
  if (request.kind === 'categorical') {
    const colours = categoricalColours(codes, request.n, request);
    const visible = highlight(colours, null, { codes, hidden, selected });
    return { id: request.id, colours, order: null, positions: null, visible, range: null };
  }
  const { id, values, coords, ...options } = request;
  const result = continuousColours(values, coords, options);
  const visible = highlight(result.colours, result.order, { codes, hidden, selected });
  return { id, ...result, visible };
}

self.onmessage = (event: MessageEvent<ColourRequest>) => {
  const response = respond(event.data);
  const transfer = [
    response.colours.buffer,
    response.order?.buffer,
    response.positions?.buffer,
    response.visible?.buffer,
  ];
  (self as DedicatedWorkerGlobalScope).postMessage(
    response,
    transfer.filter((b): b is ArrayBuffer => b !== undefined),
  );
};
