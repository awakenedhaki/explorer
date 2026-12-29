/** How images are drawn. Kept by image name, so that samples are drawn alike. */
import { create } from 'zustand';

import { fetchImageRanges, type ImageRanges } from '../api/client';
import type { ChannelDisplay, ImageDisplay } from '../lib/channels';
import type { ShownImage } from '../lib/landmarks';
import { useDataset } from './dataset';

type ByName<T> = Readonly<Record<string, T>>;
type Settings = Omit<ImageDisplay, 'shared'>;
const UNCHANGED: Settings = { channels: {} };

interface ChannelsState {
  images: ByName<Settings>;
  opacities: ByName<number>;
  /** What the samples share, for the dataset's own images that were asked for. */
  ranges: ByName<ImageRanges>;
  /** Change some settings of one channel. */
  setChannel: (image: string, channel: string, change: Partial<ChannelDisplay>) => void;
  setOpacity: (image: string, opacity: number) => void;
  loadRanges: (image: string) => Promise<void>;
}

export const useChannels = create<ChannelsState>((set, get) => {
  const asked = new Set<string>();
  // Images of another dataset may have the same names.
  useDataset.subscribe(({ info }, previous) => {
    if (info?.checksum === previous.info?.checksum) return;
    asked.clear();
    set({ images: {}, opacities: {}, ranges: {} });
  });

  return {
    images: {},
    opacities: {},
    ranges: {},
    setChannel: (image, channel, to) =>
      set(({ images }) => {
        const { channels } = images[image] ?? UNCHANGED;
        const changed = { ...channels, [channel]: { ...channels[channel], ...to } };
        return { images: { ...images, [image]: { channels: changed } } };
      }),
    setOpacity: (image, opacity) =>
      set(({ opacities }) => ({ opacities: { ...opacities, [image]: opacity } })),
    loadRanges: async (image) => {
      if (asked.has(image)) return;
      asked.add(image);
      const dataset = useDataset.getState().info?.checksum;
      try {
        const found = await fetchImageRanges(image);
        if (useDataset.getState().info?.checksum !== dataset) return;
        set({ ranges: { ...get().ranges, [image]: found } });
      } catch {
        asked.delete(image); // until then each sample uses its own range
      }
    },
  };
});

/** How an image is drawn now. */
export function displayOf(
  { images, ranges }: Pick<ChannelsState, 'images' | 'ranges'>,
  { source, run }: ShownImage,
): ImageDisplay {
  const { channels } = images[source] ?? UNCHANGED;
  // An added image lies on one sample, so it shares nothing.
  const shared = run !== undefined ? null : (ranges[source]?.ranges ?? null);
  return { channels, shared };
}
