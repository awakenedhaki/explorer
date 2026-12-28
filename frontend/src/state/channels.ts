/** How images are drawn. Kept by image name, so that samples are drawn alike. */
import { create } from 'zustand';

import type { ChannelDisplay, ImageDisplay } from '../lib/channels';

interface ChannelsState {
  images: Readonly<Record<string, ImageDisplay>>;
  /** Change some settings of one channel. */
  setChannel: (image: string, channel: string, change: Partial<ChannelDisplay>) => void;
}

export const useChannels = create<ChannelsState>((set) => ({
  images: {},
  setChannel: (image, channel, change) =>
    set(({ images }) => {
      const before = images[image];
      const settings = { ...before, [channel]: { ...before?.[channel], ...change } };
      return { images: { ...images, [image]: settings } };
    }),
}));
