import { create } from 'zustand';

import { api, fetchArray, runQuery, type Session } from '../api/client';
import { placed } from '../lib/bounds';
import { lruCache } from '../lib/cache';
import { computeColours } from '../lib/colourer';
import type { ColourMap } from '../lib/colourmaps';
import type { Range } from '../lib/continuous';
import { reorder } from '../lib/gather';
import { useDataset } from './dataset';

export interface Camera {
  target: [number, number, number];
  zoom: number;
}

export interface Hover {
  /** The view the pointer is over; its tooltip shows there. */
  view: 'embedding' | 'spatial';
  /** The cell's index. */
  index: number;
  x: number;
  y: number;
}

/** What colours the cells: a cell column of either kind, or a gene. */
export type ColourKind = 'categorical' | 'continuous' | 'gene';

/** A choice of what to colour by: a gene, a cell column, or nothing when `name` is null. */
interface Colouring {
  name: string | null;
  gene: boolean;
  layer: string | null;
  /** Set for a choice the app makes itself: asked once loaded, and false drops it. */
  wanted?: () => boolean;
}

interface ViewState {
  embedding: string | null;
  /** The embedding being loaded, and its camera; `embedding` is the one drawn until then. */
  loadingEmbedding: { name: string; camera: Camera | null; wanted?: () => boolean } | null;
  coords: Float32Array | null;
  /** A column name or a gene symbol, as `colourKind` says. */
  colourBy: string | null;
  colourKind: ColourKind | null;
  /** The choice being loaded. The rest tells of the one before until its colours are ready. */
  loading: Colouring | null;
  /** The expression layer genes are read from; null for the main matrix. */
  layer: string | null;
  codes: Int32Array | null;
  /** Per-cell values when colouring by a gene or a continuous column. */
  values: Float32Array | null;
  colourMap: ColourMap;
  /** The range chosen by the user; null for the default. */
  range: Range | null;
  /** The range the colours were drawn with. */
  shownRange: Range | null;
  zerosGrey: boolean;
  categories: string[];
  counts: number[];
  missing: number;
  hidden: boolean[];
  pointSize: number;
  opacity: number;
  dark: boolean;
  /** RGBA per drawn point. */
  colours: Uint8Array | null;
  /** x, y per drawn point: `coords`, reordered when `order` is set. */
  positions: Float32Array | null;
  /** The cell drawn in position k is `order[k]`; null when unordered. */
  order: Uint32Array | null;
  /** 1 or 0 per drawn point, for category filters; null when all are visible. */
  visible: Float32Array | null;
  /** `visible`, without cells that have no position in the embedding. */
  embedded: Float32Array | null;
  /** 1 per selected cell; null when nothing is selected. */
  selected: Uint8Array | null;
  /** `performance.now()` of the first frame drawn with data, for benchmark S1. */
  firstFrameAt: number | null;
  hover: Hover | null;
  /** The embedding view's camera; null until fitted to the data. */
  camera: Camera | null;
  /** Whether the camera should be fitted to `coords`, rather than kept. */
  fit: boolean;
  error: string | null;
  /** How often the user has chosen what the map shows; the app's own changes do not count. */
  picks: number;
  /** As the three setters below, for a choice the user made. */
  pickEmbedding: (name: string) => Promise<void>;
  pickColumn: (name: string | null) => Promise<void>;
  pickGene: (name: string) => Promise<void>;
  /** Show an embedding, fitted to the view unless a camera is given; null for none. */
  setEmbedding: (
    name: string | null,
    camera?: Camera | null,
    wanted?: () => boolean,
  ) => Promise<void>;
  /** Colour by a cell column, or by nothing when `name` is null. */
  setColourBy: (name: string | null, wanted?: () => boolean) => Promise<void>;
  setGene: (name: string) => Promise<void>;
  setLayer: (layer: string | null) => Promise<void>;
  setColourMap: (map: ColourMap) => void;
  setRange: (range: Range | null) => void;
  setZerosGrey: (on: boolean) => void;
  toggleCategory: (code: number) => void;
  setPointSize: (size: number) => void;
  setOpacity: (opacity: number) => void;
  setDark: (dark: boolean) => void;
  setHover: (hover: Hover | null) => void;
  /** Highlight these cells in both views; null clears the highlight. */
  setSelected: (selected: Uint8Array | null) => void;
  setCamera: (camera: Camera) => void;
  markFrame: () => void;
  /** Show the embedding and colouring a session holds. */
  restore: (session: Session) => Promise<void>;
}

/** Frames drawn so far; outside the store so counting does not re-render. */
export const frameCounter = { count: 0 };

/** The last 8 expression vectors, keyed by layer and gene. */
const expressionCache = lruCache<Float32Array>(8);

/** Latest-wins guards, so a slow earlier request cannot overwrite a newer one. */
let recolourSeq = 0;
let embeddingSeq = 0;
let colourSeq = 0;

const NO_COLOUR = {
  codes: null,
  values: null,
  categories: [],
  counts: [],
  missing: 0,
  hidden: [],
  range: null,
};

export const useView = create<ViewState>((set, get) => {
  /** Compute the colours; `next` is a new colouring, which is shown together with them. */
  async function recolour(next: Partial<ViewState> = {}): Promise<void> {
    const { codes, values, coords, hidden, selected, opacity, dark, ...rest } = {
      ...get(),
      ...next,
    };
    const info = useDataset.getState().info;
    // Without an embedding there is nothing to wait for: the spatial view
    // still needs the colours.
    if (info === null || (coords === null && info.embeddings.length > 0)) {
      set(next);
      return;
    }
    const marks = { codes, hidden, selected };
    const seq = ++recolourSeq;
    const choice = colourSeq;
    const { colourMap: map, range, zerosGrey } = rest;
    const result =
      values !== null && values.length === info.n_obs
        ? await computeColours({
            kind: 'continuous',
            values,
            coords,
            map,
            range,
            zerosGrey,
            opacity,
            dark,
            ...marks,
          })
        : await computeColours({
            kind: 'categorical',
            n: info.n_obs,
            opacity,
            dark,
            ...marks,
          });
    if (seq !== recolourSeq) {
      // A setting changed meanwhile, with the colouring before: do this one again.
      if ('colourBy' in next && choice === colourSeq) await recolour(next);
      return;
    }
    const positions = result.positions ?? coords;
    set({
      ...next,
      colours: result.colours,
      positions,
      order: result.order,
      visible: result.visible,
      embedded: placed(positions, result.visible),
      shownRange: result.range,
    });
  }

  async function expression(gene: string, layer: string | null): Promise<Float32Array> {
    const key = `${layer ?? ''}\u0000${gene}`;
    const cached = expressionCache.get(key);
    if (cached !== undefined) return cached;
    const query = layer === null ? {} : { layer };
    const { data } = await fetchArray('/api/expression/{gene}', { path: { gene }, query });
    expressionCache.set(key, data as Float32Array);
    return data as Float32Array;
  }

  async function embeddingCoords(name: string): Promise<Float32Array> {
    const query = runQuery(useDataset.getState().run);
    const { data } = await fetchArray('/api/embeddings/{name}', { path: { name }, query });
    return data as Float32Array;
  }

  function fail(error: unknown) {
    set({ error: error instanceof Error ? error.message : String(error) });
  }

  /** The name, kind and values of a cell column. */
  async function column(name: string): Promise<Partial<ViewState>> {
    const kind = useDataset.getState().info?.columns.find((c) => c.name === name)?.kind;
    if (kind === 'unsupported' || kind === undefined) throw new Error(`cannot colour by ${name}`);
    const query = runQuery(useDataset.getState().run);
    const named = { ...NO_COLOUR, colourBy: name, colourKind: kind };
    if (kind === 'continuous') {
      const { data } = await fetchArray('/api/obs/{name}', { path: { name }, query });
      return { ...named, values: data as Float32Array, zerosGrey: false };
    }
    const [codes, info] = await Promise.all([
      fetchArray('/api/obs/{name}', { path: { name }, query }),
      api.GET('/api/obs/{name}/categories', { params: { path: { name }, query } }),
    ]);
    if (info.data === undefined) throw new Error(`no categories for ${name}`);
    const { categories, counts, missing } = info.data;
    const hidden = categories.map(() => false);
    return { ...named, codes: codes.data as Int32Array, categories, counts, missing, hidden };
  }

  /** Load a choice and show it whole; if that fails, the one before stays. */
  async function colour(choice: Colouring): Promise<void> {
    const { name, gene, layer, wanted = () => true } = choice;
    const seq = ++colourSeq;
    set({ loading: choice, error: null });
    try {
      let next: Partial<ViewState> = { ...NO_COLOUR, colourBy: null, colourKind: null };
      if (name !== null && gene) {
        const values = await expression(name, layer);
        next = { ...NO_COLOUR, colourBy: name, colourKind: 'gene', values, zerosGrey: true };
      } else if (name !== null) {
        next = await column(name);
      }
      if (seq === colourSeq && wanted()) await recolour({ ...next, layer });
    } catch (error) {
      if (seq === colourSeq && wanted()) fail(error);
    } finally {
      if (seq === colourSeq) set({ loading: null });
    }
  }

  /** The layer chosen last, whether or not it has loaded. */
  const chosenLayer = () => (get().loading ?? get()).layer;

  const picked = () => set({ picks: get().picks + 1 });

  return {
    embedding: null,
    loadingEmbedding: null,
    coords: null,
    colourBy: null,
    colourKind: null,
    loading: null,
    layer: null,
    codes: null,
    values: null,
    colourMap: 'viridis',
    range: null,
    shownRange: null,
    zerosGrey: false,
    categories: [],
    counts: [],
    missing: 0,
    hidden: [],
    pointSize: 2,
    opacity: 0.8,
    dark: false,
    colours: null,
    positions: null,
    embedded: null,
    order: null,
    visible: null,
    selected: null,
    firstFrameAt: null,
    hover: null,
    camera: null,
    fit: true,
    error: null,
    picks: 0,

    pickEmbedding: (name) => {
      picked();
      return get().setEmbedding(name);
    },
    pickColumn: (name) => {
      picked();
      return get().setColourBy(name);
    },
    pickGene: (name) => {
      picked();
      return get().setGene(name);
    },

    setEmbedding: async (name, camera = null, wanted) => {
      const seq = ++embeddingSeq;
      const loading = name === null ? null : { name, camera, wanted };
      set({ loadingEmbedding: loading, error: null });
      try {
        const coords = name === null ? null : await embeddingCoords(name);
        if (seq !== embeddingSeq) return;
        if (wanted?.() === false) return set({ loadingEmbedding: null });
        const { order, visible } = get();
        const positions = coords && order ? reorder(coords, order) : coords;
        set({
          embedding: name,
          loadingEmbedding: null,
          coords,
          positions,
          embedded: placed(positions, visible),
          hover: null,
          fit: camera === null,
          ...(camera && { camera }),
        });
        // Also replaces colours under way, which come with the positions before.
        await recolour();
      } catch (error) {
        if (seq !== embeddingSeq) return;
        set({ loadingEmbedding: null });
        if (wanted?.() !== false) fail(error);
      }
    },

    setColourBy: (name, wanted) => colour({ name, gene: false, layer: chosenLayer(), wanted }),
    setGene: (name) => colour({ name, gene: true, layer: chosenLayer() }),

    setLayer: async (layer) => {
      const { loading, colourBy, colourKind } = get();
      // The layer of a gene is part of what the user has chosen to see.
      if (colourKind === 'gene' || loading?.gene) picked();
      // A gene that is drawn stays, over colours the app is loading by itself.
      const pending = loading?.wanted && colourKind === 'gene' ? null : loading;
      if (pending !== null) await colour({ ...pending, layer });
      else if (colourKind === 'gene') await colour({ name: colourBy, gene: true, layer });
      else set({ layer });
    },

    setColourMap: (colourMap) => {
      set({ colourMap });
      void recolour();
    },
    setRange: (range) => {
      set({ range });
      void recolour();
    },
    setZerosGrey: (zerosGrey) => {
      set({ zerosGrey });
      void recolour();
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
    setSelected: (selected) => {
      set({ selected });
      void recolour();
    },
    setCamera: (camera) => set({ camera }),
    markFrame: () => {
      frameCounter.count += 1;
      if (get().firstFrameAt === null && get().colours !== null) {
        set({ firstFrameAt: performance.now() });
      }
    },

    restore: async ({ embedding, colouring, point_size, opacity }) => {
      const { kind, name, layer, value_range, zeros_grey, hidden } = colouring;
      set({ colourMap: colouring.colour_map, pointSize: point_size, opacity });
      let error: string | null = null;
      if (embedding.name !== null) {
        await get().setEmbedding(embedding.name, embedding.camera);
        error = get().error; // choosing a colouring clears it
      }
      await colour({ name, gene: kind === 'gene', layer: layer ?? null });
      if (get().error !== null) return;
      // Choosing a colouring resets these, so they come last.
      set({
        range: value_range && { min: value_range[0], max: value_range[1] },
        zerosGrey: zeros_grey,
        hidden: get().categories.map((label) => hidden.includes(label)),
        error,
      });
      await recolour();
    },
  };
});
