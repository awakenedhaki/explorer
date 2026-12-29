/** Reading a stain, or the background, from a box that the user draws on an image. */
import { create } from 'zustand';

import { readBox, type StainBox } from '../api/client';
import type { ImageDisplay } from '../lib/channels';
import { apply, invert, type Point } from '../lib/imageTiles';
import type { ShownImage } from '../lib/landmarks';
import { viewsOf, WHITE } from '../lib/stains';
import { displayOf, useChannels } from './channels';

interface Target {
  image: ShownImage;
  /** Null for the background. */
  stain: string | null;
}

interface PickingState {
  /** What the next box is for; null when none is to be drawn. */
  target: Target | null;
  /** Why the last box was refused. */
  error: string | null;
  start: (target: Target) => void;
  stop: () => void;
  /** Read a box, given its corners in the sample's coordinates. */
  read: (corners: readonly Point[]) => Promise<void>;
}

export const usePicking = create<PickingState>((set, get) => ({
  target: null,
  error: null,
  start: (target) => set({ target, error: null }),
  stop: () => set({ target: null, error: null }),
  read: async (corners) => {
    const { target } = get();
    if (target === null) return;
    const { image, stain } = target;
    const { background } = displayOf(useChannels.getState(), image);
    const toImage = invert(image.to_sample);
    try {
      const found = await readBox(image, {
        read: stain === null ? 'background' : 'stain',
        corners: corners.map((at) => apply(toImage, at)) as StainBox['corners'],
        background: [...(background ?? WHITE)],
      });
      if (get().target !== target) return; // stopped meanwhile
      const channels = useChannels.getState();
      if (stain === null) channels.setBackground(image.source, found);
      else {
        channels.setStain(image.source, stain, { vector: found });
        const views = viewsOf(displayOf(useChannels.getState(), image));
        const view = views.find(({ name }) => name === stain)?.view;
        if (view) channels.setView(image.source, view);
      }
      set({ target: null, error: null });
    } catch (error) {
      // The box can be drawn again.
      if (get().target === target)
        set({ error: error instanceof Error ? error.message : String(error) });
    }
  },
}));

/** Boxes are drawn on the original, whichever stain is shown otherwise. */
export const whilePicking = (
  display: ImageDisplay,
  image: ShownImage,
  target: Target | null,
): ImageDisplay => (target?.image === image ? { ...display, view: 'original' } : display);
