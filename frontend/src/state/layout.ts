/** Which parts of the window are open, and their sizes; saved with the session. */
import { create } from 'zustand';

import type { components } from '../api/schema';
import { useImages } from './images';
import { usePicking } from './picking';
import { useRegions } from './regions';

export type Layout = components['schemas']['Layout'];
export type Size = 'left_width' | 'right_width' | 'code_height';

/** The least and the most of each size, in pixels. */
export const LIMITS: Record<Size, readonly [number, number]> = {
  left_width: [200, 640],
  right_width: [260, 480],
  code_height: [96, 400],
};

export const DEFAULT_LAYOUT: Layout = {
  left_tab: 'project',
  right_tab: 'view',
  centre: 'map',
  step: null,
  left_width: 226,
  right_width: 300,
  code_height: 160,
  left_open: true,
  right_open: true,
  code_open: false,
  theme: 'system',
};

export const clampSize = (size: Size, value: number): number =>
  Math.round(Math.min(Math.max(value, LIMITS[size][0]), LIMITS[size][1]));

interface LayoutState {
  layout: Layout;
  /** Change some of it; a size outside its limits is moved to the nearest. */
  change: (change: Partial<Layout>) => void;
}

export const useLayout = create<LayoutState>((set, get) => ({
  layout: DEFAULT_LAYOUT,
  change: (change) => {
    const layout = { ...get().layout, ...change };
    for (const size of Object.keys(LIMITS) as Size[]) layout[size] = clampSize(size, layout[size]);
    set({ layout });
  },
}));

/** Open a step: its settings on the right, and its plots in the centre. */
export function openStep(step: string): void {
  const { layout, change } = useLayout.getState();
  change({
    left_open: true,
    left_tab: 'workflow',
    right_open: true,
    right_tab: 'step',
    centre: layout.centre === 'map' ? 'both' : layout.centre,
    step,
  });
}

/** What the centre shows. Drawing on the tissue needs the map, whatever was chosen. */
export function shownCentre(
  centre: Layout['centre'],
  placing: boolean,
  drawing: boolean,
): Layout['centre'] {
  if (placing) return 'map';
  return drawing && centre === 'plots' ? 'both' : centre;
}

export function useCentre(): Layout['centre'] {
  const centre = useLayout((s) => s.layout.centre);
  const placing = useImages((s) => s.placing !== null);
  const picking = usePicking((s) => s.target !== null);
  const outlining = useRegions((s) => s.tool !== null);
  return shownCentre(centre, placing, picking || outlining);
}
