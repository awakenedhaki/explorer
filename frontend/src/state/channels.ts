/** How images are drawn. Kept by image name, so that samples are drawn alike. */
import type { KeyboardEvent } from 'react';
import { create } from 'zustand';

import { fetchImageRanges, type ImageRanges, type Session } from '../api/client';
import {
  colourAt,
  MAX_CHANNELS,
  settingsOf,
  type Palette,
  type ChannelDisplay,
  type ImageDisplay,
} from '../lib/channels';
import {
  viewsOf,
  type ImageType,
  type StainDisplay,
  type StainView,
  type Vector,
} from '../lib/stains';
import type { ShownImage } from '../lib/landmarks';
import { useDataset } from './dataset';

type ByName<T> = Readonly<Record<string, T>>;
type Settings = Omit<ImageDisplay, 'shared'> & {
  /** Use each sample's own automatic range. */
  perSample: boolean;
};
const UNCHANGED: Settings = {
  channels: {},
  solo: null,
  perSample: false,
  type: 'h&e',
  view: 'original',
  stains: {},
  other: [],
  background: null,
};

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
  setType: (image: string, type: ImageType) => void;
  setView: (image: string, view: StainView) => void;
  /** Change some settings of one stain, or of the residual. */
  setStain: (image: string, stain: string, change: Partial<StainDisplay>) => void;
  /** Name the stains of an image of the type `other`. */
  setOther: (image: string, names: readonly string[]) => void;
  setBackground: (image: string, background: Vector | null) => void;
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
    setType: (image, type) => change(image, () => ({ type })),
    setView: (image, view) => change(image, () => ({ view })),
    setStain: (image, stain, to) =>
      change(image, ({ stains }) => ({
        stains: { ...stains, [stain]: { ...stains[stain], ...to } },
      })),
    setOther: (image, other) => change(image, () => ({ other })),
    setBackground: (image, background) => change(image, () => ({ background })),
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
  const { perSample, ...display } = images[source] ?? UNCHANGED;
  // An added image lies on one sample, so it shares nothing.
  const shared = perSample || run !== undefined ? null : (ranges[source]?.ranges ?? null);
  return { ...display, shared };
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

/** Give every channel its colour from a palette. */
export function recolour({ source, channels }: ShownImage, palette: Palette): void {
  const { setChannel } = useChannels.getState();
  channels.forEach(({ name }, i) => setChannel(source, name, { colour: colourAt(palette, i) }));
}

/**
 * Keys for the image in the pane with the focus: 1 to 8 show and hide its
 * channels, or 1 to 4 choose the view of its stains.
 */
export function onChannelKey(event: KeyboardEvent, image: ShownImage | null): void {
  const { key, ctrlKey, metaKey, altKey, repeat } = event;
  if (ctrlKey || metaKey || altKey || repeat || !image || !/^[1-8]$/.test(key)) return;
  const place = Number(key) - 1;
  if (image.kind === 'channels') return toggleChannel(image, place);
  const state = useChannels.getState();
  const chosen = viewsOf(displayOf(state, image))[place];
  if (chosen) state.setView(image.source, chosen.view);
}

type Saved = Session['spatial']['images'];

/** The settings of all images, as a session keeps them. */
export function savedDisplays(): Saved {
  const { images, opacities } = useChannels.getState();
  const names = new Set([...Object.keys(images), ...Object.keys(opacities)]);
  const saved = [...names].map((name) => {
    const { perSample, type, ...display } = images[name] ?? UNCHANGED;
    const opacity = opacities[name] ?? null;
    return [name, { ...display, image_type: type, per_sample: perSample, opacity }];
  });
  return Object.fromEntries(saved) as Saved;
}

/** Settings by name, without the nulls that stand for a default. */
const changes = <T extends object>(saved: Record<string, T>) =>
  Object.fromEntries(
    Object.entries(saved).map(([name, settings]) => [
      name,
      Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== null)),
    ]),
  );

export function restoreDisplays(saved: Saved): void {
  const images: Record<string, Settings> = {};
  const opacities: Record<string, number> = {};
  for (const [name, { opacity, ...one }] of Object.entries(saved)) {
    images[name] = {
      channels: changes(one.channels),
      solo: one.solo ?? null,
      perSample: one.per_sample,
      type: one.image_type,
      view: one.view,
      stains: changes(one.stains) as Settings['stains'],
      other: one.other,
      background: (one.background ?? null) as Vector | null,
    };
    if (opacity != null) opacities[name] = opacity;
  }
  useChannels.setState({ images, opacities });
}
