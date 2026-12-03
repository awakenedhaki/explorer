import { create } from 'zustand';

import { api, fetchArray } from '../api/client';
import type { components } from '../api/schema';
import type { ImageInfo } from '../lib/imageTiles';
import { computeColours } from '../lib/colourer';
import type { Camera } from './view';
import { useView } from './view';

export type SampleInfo = components['schemas']['SampleInfo'];

interface SpatialState {
  sample: string | null;
  info: SampleInfo | null;
  /** x, y of each of the sample's points, as stored. */
  coords: Float32Array | null;
  /** The cell of each stored point. */
  indices: Int32Array | null;
  /** RGBA per drawn point, gathered from the embedding view's colours. */
  colours: Uint8Array | null;
  /** x, y per drawn point. */
  positions: Float32Array | null;
  /** The cell drawn at each point. */
  cells: Uint32Array | null;
  /** 1 or 0 per drawn point; null when all are visible. */
  visible: Float32Array | null;
  camera: Camera | null;
  /** The sample's tissue image; null when it has none. */
  image: ImageInfo | null;
  showImage: boolean;
  imageOpacity: number;
  /** `performance.now()` of the first frame drawn with colours. */
  firstFrameAt: number | null;
  error: string | null;
  setSample: (name: string) => Promise<void>;
  setCamera: (camera: Camera) => void;
  setShowImage: (show: boolean) => void;
  setImageOpacity: (opacity: number) => void;
  markFrame: () => void;
}

/** Latest-wins guard for gathering. */
let gatherSeq = 0;

export const useSpatial = create<SpatialState>((set, get) => {
  async function gather() {
    const { coords, indices } = get();
    const { colours, order, visible } = useView.getState();
    if (coords === null || indices === null || colours === null) return;
    const seq = ++gatherSeq;
    const result = await computeColours({
      kind: 'gather',
      colours,
      order,
      visible,
      indices,
      coords,
    });
    if (seq !== gatherSeq) return;
    set({
      colours: result.colours,
      positions: result.positions,
      cells: result.order,
      visible: result.visible,
    });
  }

  // Recolour whenever the embedding view's colours change.
  useView.subscribe((state, previous) => {
    if (state.colours !== previous.colours) void gather();
  });

  return {
    sample: null,
    info: null,
    coords: null,
    indices: null,
    colours: null,
    positions: null,
    cells: null,
    visible: null,
    camera: null,
    image: null,
    showImage: true,
    imageOpacity: 1,
    firstFrameAt: null,
    error: null,

    setSample: async (name) => {
      set({ sample: name, error: null });
      try {
        const path = { sample: name };
        const [coords, indices, info] = await Promise.all([
          fetchArray('/api/spatial/{sample}', { path }),
          fetchArray('/api/spatial/{sample}/indices', { path }),
          api.GET('/api/spatial/{sample}/info', { params: { path } }),
        ]);
        const image = info.data?.has_image
          ? await api.GET('/api/images/{sample}/info', { params: { path } })
          : { data: undefined };
        if (get().sample !== name) return;
        if (info.data === undefined) throw new Error(`no information for sample ${name}`);
        set({
          coords: coords.data as Float32Array,
          indices: indices.data as Int32Array,
          info: info.data,
          image: image.data ?? null,
          colours: null,
          positions: null,
          cells: null,
        });
        await gather();
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) });
      }
    },
    setCamera: (camera) => set({ camera }),
    setShowImage: (showImage) => set({ showImage }),
    setImageOpacity: (imageOpacity) => set({ imageOpacity }),
    markFrame: () => {
      if (get().firstFrameAt === null && get().colours !== null) {
        set({ firstFrameAt: performance.now() });
      }
    },
  };
});
