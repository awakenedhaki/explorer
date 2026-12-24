import { useEffect, useMemo, useRef } from 'react';

import { viewBounds, type LodSource } from '../lib/lod';
import { useLod } from '../state/lod';
import type { Camera } from '../state/view';
import type { LodRequest, LodResponse } from '../workers/lod.worker';
import { pointData, type ViewName } from './layers';

const DEBOUNCE_MS = 100;

type Points = {
  positions: Float32Array | null;
  colours: Uint8Array | null;
  visible: Float32Array | null;
  cells: Uint32Array | null;
};

/**
 * The points a view draws: all of them within the budget, otherwise a
 * random sample or every point in view (see `lib/lod.ts`).
 *
 * @returns The layer data; and the cell at each drawn point, null when cells
 *   keep their order.
 */
export function useLevelOfDetail(
  view: ViewName,
  { positions, colours, visible, cells }: Points,
  camera: Camera | null,
  size: { width: number; height: number } | null,
) {
  const { budget, order, loadOrder, setDrawn } = useLod();
  const drawn = useLod((s) => s.drawn[view]);
  const over = positions !== null && positions.length / 2 > budget;
  const worker = useRef<Worker | null>(null);
  const sent = useRef<LodSource | null>(null);
  const latest = useRef(0);

  const source = useMemo<LodSource | null>(
    () =>
      over && order && positions && colours && positions.length / 2 === colours.length / 4
        ? { positions, colours, visible, cells, lodOrder: order }
        : null,
    [over, order, positions, colours, visible, cells],
  );

  useEffect(() => {
    if (over) void loadOrder();
    else if (useLod.getState().drawn[view]) setDrawn(view, null);
  }, [over, loadOrder, setDrawn, view]);

  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
      sent.current = null;
    },
    [],
  );

  useEffect(() => {
    if (source === null || camera === null || size === null) return;
    const send = () => {
      if (worker.current === null) {
        const created = new Worker(new URL('../workers/lod.worker.ts', import.meta.url), {
          type: 'module',
        });
        created.onmessage = ({ data }: MessageEvent<LodResponse>) => {
          if (data.id === latest.current) setDrawn(view, data);
        };
        worker.current = created;
      }
      const request: LodRequest = {
        id: ++latest.current,
        source: sent.current === source ? null : source,
        bounds: viewBounds(camera, size),
        budget,
      };
      sent.current = source;
      worker.current.postMessage(request);
    };
    // New colours are drawn at once; a moving camera waits until it rests.
    if (sent.current !== source) {
      send();
      return;
    }
    const timer = window.setTimeout(send, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [source, camera, size, budget, view, setDrawn]);

  const data = useMemo(() => {
    if (!over) return pointData(positions, colours, visible);
    return drawn && pointData(drawn.positions, drawn.colours, null);
  }, [over, drawn, positions, colours, visible]);
  return { data, cells: over ? (drawn?.cells ?? null) : cells };
}
