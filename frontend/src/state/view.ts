import { create } from 'zustand';

import { api, fetchArray } from '../api/client';
import { computeColours } from '../lib/colourer';

export interface Camera {
  target: [number, number, number];
  zoom: number;
}

export interface Hover {
  index: number;
  x: number;
  y: number;
}

interface ViewState {
  embedding: string | null;
  coords: Float32Array | null;
  colourBy: string | null;
  codes: Int32Array | null;
  categories: string[];
  counts: number[];
  missing: number;
  hidden: boolean[];
  pointSize: number;
  opacity: number;
  dark: boolean;
  colours: Uint8Array | null;
  /** `performance.now()` of the first frame drawn with data, for benchmark S1. */
  firstFrameAt: number | null;
  hover: Hover | null;
  /** The embedding view's camera; null until fitted to the data. */
  camera: Camera | null;
  error: string | null;
  setEmbedding: (name: string) => Promise<void>;
  setColourBy: (name: string | null) => Promise<void>;
  toggleCategory: (code: number) => void;
  setPointSize: (size: number) => void;
  setOpacity: (opacity: number) => void;
  setDark: (dark: boolean) => void;
  setHover: (hover: Hover | null) => void;
  setCamera: (camera: Camera) => void;
  markFrame: () => void;
}

/** Frames drawn so far; outside the store so counting does not re-render. */
export const frameCounter = { count: 0 };

/** Latest-wins guard, so a slow earlier request cannot overwrite a newer one. */
let recolourSeq = 0;

export const useView = create<ViewState>((set, get) => {
  async function recolour() {
    const { codes, coords, hidden, opacity, dark } = get();
    if (coords === null) return;
    const seq = ++recolourSeq;
    const colours = await computeColours(codes, coords.length / 2, { hidden, opacity, dark });
    if (seq === recolourSeq) set({ colours });
  }

  function fail(error: unknown) {
    set({ error: error instanceof Error ? error.message : String(error) });
  }

  return {
    embedding: null,
    coords: null,
    colourBy: null,
    codes: null,
    categories: [],
    counts: [],
    missing: 0,
    hidden: [],
    pointSize: 2,
    opacity: 0.8,
    dark: false,
    colours: null,
    firstFrameAt: null,
    hover: null,
    camera: null,
    error: null,

    setEmbedding: async (name) => {
      set({ embedding: name, error: null });
      try {
        const { data } = await fetchArray('/api/embeddings/{name}', { path: { name } });
        if (get().embedding !== name) return;
        set({ coords: data as Float32Array, hover: null });
        await recolour();
      } catch (error) {
        fail(error);
      }
    },

    setColourBy: async (name) => {
      set({ colourBy: name, error: null });
      if (name === null) {
        set({ codes: null, categories: [], counts: [], missing: 0, hidden: [] });
        await recolour();
        return;
      }
      try {
        const [codes, info] = await Promise.all([
          fetchArray('/api/obs/{name}', { path: { name } }),
          api.GET('/api/obs/{name}/categories', { params: { path: { name } } }),
        ]);
        if (get().colourBy !== name) return;
        if (info.data === undefined) throw new Error(`no categories for ${name}`);
        set({
          codes: codes.data as Int32Array,
          categories: info.data.categories,
          counts: info.data.counts,
          missing: info.data.missing,
          hidden: info.data.categories.map(() => false),
        });
        await recolour();
      } catch (error) {
        fail(error);
      }
    },

    toggleCategory: (code) => {
      const hidden = [...get().hidden];
      hidden[code] = !hidden[code];
      set({ hidden });
      void recolour();
    },
    setPointSize: (pointSize) => set({ pointSize }),
    setOpacity: (opacity) => {
      set({ opacity });
      void recolour();
    },
    setDark: (dark) => {
      if (dark === get().dark) return;
      set({ dark });
      void recolour();
    },
    setHover: (hover) => set({ hover }),
    setCamera: (camera) => set({ camera }),
    markFrame: () => {
      frameCounter.count += 1;
      if (get().firstFrameAt === null && get().colours !== null) {
        set({ firstFrameAt: performance.now() });
      }
    },
  };
});
