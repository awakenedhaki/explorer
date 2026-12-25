/** Regions in the spatial view: the outlines a run used, and the drawing tool. */
import { create } from 'zustand';

import { fetchOutlines, type RegionOutline } from '../api/client';
import { useSelection } from './selection';

export type RegionTool = 'draw' | 'hole' | 'edit';

interface RegionsState {
  /** What a click in the spatial view does; null to move the view. */
  tool: RegionTool | null;
  /** Why the last outline was not taken. */
  problem: string | null;
  /** The outlines of one sample, as the open run used them. */
  outlines: { sample: string; regions: RegionOutline[] } | null;
  showOutlines: boolean;
  setTool: (tool: RegionTool | null) => void;
  /** Load a sample's outlines; without a run or sample there are none. */
  load: (run: string | null, sample: string | null) => Promise<void>;
}

/** Latest-wins guard for loading. */
let loadSeq = 0;

export const useRegions = create<RegionsState>((set, get) => {
  // Only one tool can have the pointer.
  useSelection.subscribe(({ tool }) => {
    if (tool !== 'pan' && get().tool !== null) set({ tool: null });
  });
  return {
    tool: null,
    problem: null,
    outlines: null,
    showOutlines: true,
    setTool: (tool) => {
      if (tool !== null) useSelection.getState().setTool('pan');
      set({ tool, problem: null });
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
