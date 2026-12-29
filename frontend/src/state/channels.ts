/** How images are drawn. Kept by image name, so that samples are drawn alike. */
import { create } from 'zustand';

import { fetchImageRanges, type ImageRanges } from '../api/client';
import { MAX_CHANNELS, settingsOf, type ChannelDisplay, type ImageDisplay } from '../lib/channels';
import type { ShownImage } from '../lib/landmarks';
import { useDataset } from './dataset';

type ByName<T> = Readonly<Record<string, T>>;
type Settings = Omit<ImageDisplay, 'shared'> & {
  /** Use each sample's own automatic range. */
  perSample: boolean;
};
const UNCHANGED: Settings = { channels: {}, solo: null, perSample: false };

interface ChannelsState {
  images: ByName<Settings>;
  opacities: ByName<number>;
  /** What the samples share, for the dataset's own images that were asked for. */
  ranges: ByName<ImageRanges>;
  /** Change some settings of one channel. */
  setChannel: (image: string, channel: string, change: Partial<ChannelDisplay>) => void;
  setSolo: (image: string, channel: string | null) => void;
  setPerSample: (image: string, perSample: boolean) => void;
  setOpacity: (image: string, opacity: number) => void;
  loadRanges: (image: string) => Promise<void>;
}

export const useChannels = create<ChannelsState>((set, get) => {
  const change = (image: string, next: (before: Settings) => Partial<Settings>) =>
    set(({ images }) => {
      const before = images[image] ?? UNCHANGED;
      return { images: { ...images, [image]: { ...before, ...next(before) } } };
    });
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
      change(image, ({ channels, solo }) => ({
        channels: { ...channels, [channel]: { ...channels[channel], ...to } },
        solo: to.visible === undefined ? solo : null,
      })),
    setSolo: (image, solo) => change(image, () => ({ solo })),
    setPerSample: (image, perSample) => change(image, () => ({ perSample })),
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
  const { channels, solo, perSample } = images[source] ?? UNCHANGED;
  // An added image lies on one sample, so it shares nothing.
  const shared = perSample || run !== undefined ? null : (ranges[source]?.ranges ?? null);
  return { channels, solo, shared };
}

/** Show or hide a channel, unless as many as can be drawn are shown. */
export function toggleChannel(image: ShownImage, channel: number): void {
  const state = useChannels.getState();
  const display = displayOf(state, image);
  const visible = image.channels.map((_, i) => settingsOf(image, i, display).visible);
  const name = image.channels[channel]?.name;
  if (name === undefined) return;
  if (!visible[channel] && visible.filter(Boolean).length >= MAX_CHANNELS) return;
  state.setChannel(image.source, name, { visible: !visible[channel] });
}
