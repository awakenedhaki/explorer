/// <reference lib="webworker" />
/**
 * Chooses the points one view draws, off the main thread. It keeps the last
 * source, so moving the camera sends only the new bounds.
 */
import type { Bounds } from '../lib/bounds';
import { choosePoints, type LodPoints, type LodSource } from '../lib/lod';

export interface LodRequest {
  id: number;
  /** Null to reuse the last one. */
  source: LodSource | null;
  bounds: Bounds;
  budget: number;
}
export type LodResponse = LodPoints & { id: number };

let source: LodSource | null = null;

self.onmessage = ({ data }: MessageEvent<LodRequest>) => {
  source = data.source ?? source;
  if (source === null) return;
  const points = choosePoints(source, data.bounds, data.budget);
  const response: LodResponse = { id: data.id, ...points };
  (self as DedicatedWorkerGlobalScope).postMessage(response, [
    points.positions.buffer as ArrayBuffer,
    points.colours.buffer as ArrayBuffer,
    points.cells.buffer as ArrayBuffer,
  ]);
};
