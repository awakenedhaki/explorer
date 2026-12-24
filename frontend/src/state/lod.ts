import { create } from 'zustand';

import { fetchArray } from '../api/client';
import { POINT_BUDGET, type LodPoints } from '../lib/lod';
import type { ViewName } from '../views/layers';

interface LodState {
  /** The most points a view draws at once. */
  budget: number;
  /** Every cell in a seeded random order; loaded when first needed. */
  order: Uint32Array | null;
  /** What each view draws; null while it draws every point. */
  drawn: Record<ViewName, LodPoints | null>;
  error: string | null;
  setBudget: (budget: number) => void;
  loadOrder: () => Promise<void>;
  setDrawn: (view: ViewName, points: LodPoints | null) => void;
}

let loading = false;

export const useLod = create<LodState>((set, get) => ({
  budget: POINT_BUDGET,
  order: null,
  drawn: { embedding: null, spatial: null },
  error: null,
  setBudget: (budget) => set({ budget }),
  loadOrder: async () => {
    if (loading || get().order !== null) return;
    loading = true;
    try {
      set({ order: (await fetchArray('/api/lod', {})).data as Uint32Array });
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      loading = false;
    }
  },
  setDrawn: (view, points) => set({ drawn: { ...get().drawn, [view]: points } }),
}));
