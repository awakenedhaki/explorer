import { create } from 'zustand';

import { api, fetchArray, type Session } from '../api/client';
import type { components } from '../api/schema';
import type { ImageInfo } from '../lib/imageTiles';
import { computeColours } from '../lib/colourer';
import type { Camera } from './view';
import { useView } from './view';

export type SampleInfo = components['schemas']['SampleInfo'];
/** Cells in their colours, all in one neutral colour, or not drawn. */
export type CellStyle = 'colour' | 'neutral' | 'hidden';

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
  /** Whether the camera should be fitted to `coords`, rather than kept. */
  fit: boolean;
  /** The one of the sample's own tissue images that was chosen; null when it has none. */
  image: ImageInfo | null;
  showImage: boolean;
  imageOpacity: number;
  cellStyle: CellStyle;
  /** `performance.now()` of the first frame drawn with colours. */
  firstFrameAt: number | null;
  error: string | null;
  /** Show a sample, fitted to the view unless a camera is given. */
  setSample: (name: string, camera?: Camera | null) => Promise<void>;
  setCamera: (camera: Camera) => void;
  /** Choose one of the sample's own images. */
  setImage: (name: string) => Promise<void>;
  setShowImage: (show: boolean) => void;
  setImageOpacity: (opacity: number) => void;
  setCellStyle: (style: CellStyle) => void;
  markFrame: () => void;
  /** Show the sample and image settings a session holds. */
  restore: (state: Session['spatial']) => Promise<void>;
}

/** Latest-wins guards for gathering, and for loading a sample or an image. */
let gatherSeq = 0;
let sampleSeq = 0;
let imageSeq = 0;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function fetchImage(sample: string, name: string): Promise<ImageInfo> {
  const { data } = await api.GET('/api/images/{sample}/info', {
    params: { path: { sample }, query: { name } },
  });
  if (data === undefined) throw new Error(`the image ${name} could not be read`);
  return data as ImageInfo; // tuples, widened to number[]
}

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
    fit: true,
    image: null,
    showImage: true,
    imageOpacity: 1,
    cellStyle: 'colour',
    firstFrameAt: null,
    error: null,

    setSample: async (name, camera = null) => {
      const seq = ++sampleSeq;
      set({ sample: name, error: null });
      try {
        const path = { sample: name };
        const [coords, indices, info] = await Promise.all([
          fetchArray('/api/spatial/{sample}', { path }),
          fetchArray('/api/spatial/{sample}/indices', { path }),
          api.GET('/api/spatial/{sample}/info', { params: { path } }),
        ]);
        if (info.data === undefined) throw new Error(`no information for sample ${name}`);
        // The same image as before, when this sample has one of that name.
        const { images } = info.data;
        const wanted = images.find((i) => i === get().image?.source) ?? images[0];
        let image: ImageInfo | null = null;
        let problem: string | null = null; // the cells are shown without it
        try {
          if (wanted !== undefined) image = await fetchImage(name, wanted);
        } catch (error) {
          problem = message(error);
        }
        if (seq !== sampleSeq) return;
        imageSeq++;
        set({
          coords: coords.data as Float32Array,
          indices: indices.data as Int32Array,
          info: info.data,
          image,
          error: problem,
          colours: null,
          positions: null,
          cells: null,
          fit: camera === null,
          ...(camera && { camera }),
        });
        await gather();
      } catch (error) {
        set({ error: message(error) });
      }
    },
    setCamera: (camera) => set({ camera }),
    setImage: async (name) => {
      const { sample, image: before } = get();
      if (sample === null) return;
      const seq = ++imageSeq; // also stops one still loading
      if (name === before?.source) return;
      try {
        const image = await fetchImage(sample, name);
        if (seq === imageSeq && get().sample === sample) set({ image, error: null });
      } catch (error) {
        if (seq === imageSeq) set({ error: message(error) });
      }
    },
    setShowImage: (showImage) => set({ showImage }),
    setImageOpacity: (imageOpacity) => set({ imageOpacity }),
    setCellStyle: (cellStyle) => set({ cellStyle }),
    markFrame: () => {
      if (get().firstFrameAt === null && get().colours !== null) {
        set({ firstFrameAt: performance.now() });
      }
    },
    restore: async ({ sample, camera, show_image, image_opacity, image, cells }) => {
      // Off until the right image is chosen, so that no other is fetched.
      set({ showImage: false, imageOpacity: image_opacity, cellStyle: cells });
      if (sample !== null) await get().setSample(sample, camera);
      if (image && !image.added) await get().setImage(image.name);
      set({ showImage: show_image });
    },
  };
});
