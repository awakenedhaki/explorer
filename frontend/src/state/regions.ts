/** Regions in the spatial view: the outlines a run used, and the drawing tool. */
import { create } from 'zustand';

import { fetchOutlines, type RegionOutline } from '../api/client';
import { useSelection } from './selection';

export type RegionTool = 'draw' | 'hole' | 'edit';

/** The drawing code is large, and loaded only when it may be needed. */
export const loadDrawing = () => import('../views/drawing');

interface RegionsState {
  /** What a click in the spatial view does; null to move the view. */
  tool: RegionTool | null;
  /** The drawing code; there whenever a tool is chosen. */
  drawing: Awaited<ReturnType<typeof loadDrawing>> | null;
  /** Why the last outline was not taken. */
  problem: string | null;
  /** The outlines of one sample, as the open run used them. */
  outlines: { sample: string; regions: RegionOutline[] } | null;
  showOutlines: boolean;
  /** Choose a tool. It is chosen once it works, so that no click is lost. */
  setTool: (tool: RegionTool | null) => Promise<void>;
  /** Load a sample's outlines; without a run or sample there are none. */
  load: (run: string | null, sample: string | null) => Promise<void>;
}

/** Latest-wins guards, for loading outlines and for choosing a tool. */
let loadSeq = 0;
let toolSeq = 0;

export const useRegions = create<RegionsState>((set, get) => {
  // Only one tool can have the pointer.
  useSelection.subscribe(({ tool }) => {
    if (tool !== 'pan') void get().setTool(null);
  });
  return {
    tool: null,
    drawing: null,
    problem: null,
    outlines: null,
    showOutlines: true,
    setTool: async (tool) => {
      const seq = ++toolSeq;
      if (tool === null) {
        if (get().tool !== null || get().problem !== null) set({ tool, problem: null });
        return;
      }
      useSelection.getState().setTool('pan');
      try {
        const drawing = await loadDrawing();
        if (seq === toolSeq) set({ tool, drawing, problem: null });
      } catch {
        if (seq === toolSeq)
          set({ problem: 'The drawing tool could not be loaded. Reload the page.' });
      }
    },
    load: async (run, sample) => {
      const seq = ++loadSeq;
      if (run === null || sample === null) {
        set({ outlines: null });
        return;
      }
      const regions = await fetchOutlines(run, sample);
      if (seq === loadSeq) set({ outlines: { sample, regions } });
    },
  };
});

const NONE: RegionOutline[] = [];

/** The outlines to draw over a sample. */
export function shownOutlines(sample: string | null): RegionOutline[] {
  const { outlines, showOutlines } = useRegions.getState();
  return showOutlines && outlines?.sample === sample ? outlines.regions : NONE;
}
