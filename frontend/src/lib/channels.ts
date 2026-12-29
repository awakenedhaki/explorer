/** How the channels of an image are drawn: the user's settings, and their defaults. */
import { difference, rgbOf } from './colour';
import type { LegendEntry } from './figure';
import type { ImageInfo } from './imageTiles';
import {
  stainLegend,
  type ImageType,
  type StainDisplay,
  type StainView,
  type Vector,
} from './stains';

/** More channels than this are not drawn at once. */
export const MAX_CHANNELS = 8;
/** Further channels are hidden until they are turned on. */
const SHOWN_AT_FIRST = 4;

export interface ChannelDisplay {
  visible: boolean;
  /** `#RRGGBB`. */
  colour: string;
  /** In the source's values; null for the automatic range. */
  range: readonly [number, number] | null;
  /** 1 is linear. */
  gamma: number;
}

type Range = readonly [number, number];

/** How one image is drawn. */
export interface ImageDisplay {
  /** The settings that were changed, by channel name. */
  channels: Readonly<Record<string, Partial<ChannelDisplay>>>;
  /** The only channel shown, in grey; null to show those that are visible. */
  solo: string | null;
  /** Automatic ranges over all samples, by channel name; null for those of the image. */
  shared: Readonly<Record<string, Range>> | null;
  /** Of a colour image: what it is, and which of its stains is shown. */
  type: ImageType;
  view: StainView;
  /** The settings that were changed, by the name of a stain, and of the residual. */
  stains: Readonly<Record<string, Partial<StainDisplay>>>;
  /** The names of the stains of the type `other`. */
  other: readonly string[];
  /** The colour of a place without tissue, from 1 to 255; null for white. */
  background: Vector | null;
}

export const DEFAULT_DISPLAY: ImageDisplay = {
  channels: {},
  solo: null,
  shared: null,
  type: 'h&e',
  view: 'original',
  stains: {},
  other: [],
  background: null,
};

/** One visible channel, as the graphics card needs it. */
export interface ChannelStyle {
  /** Its place in the image. */
  channel: number;
  /** Red, green and blue, from 0 to 1. */
  colour: readonly [number, number, number];
  /** The stored values drawn at 0 and at full brightness. */
  range: readonly [number, number];
  gamma: number;
}

export interface Palette {
  name: string;
  /** In channel order; further channels take them in turn. */
  colours: readonly string[];
}

const TWO: Palette = { name: 'Two channels', colours: ['#0080FF', '#FF7F00'] };
const THREE: Palette = { name: 'Three channels', colours: ['#0060FF', '#D06000', '#FFFFFF'] };
const FOUR: Palette = {
  name: 'Four channels',
  colours: ['#0060FF', '#00FFFF', '#D06060', '#FFFF00'],
};
export const PALETTES: readonly Palette[] = [
  TWO,
  { name: 'Two channels, magenta and green', colours: ['#FF00FF', '#00FF00'] },
  THREE,
  FOUR,
  {
    name: 'Classic, not friendly to colour blindness',
    colours: ['#0000FF', '#00FF00', '#FF0000', '#FFFFFF'],
  },
];

/** The palette for a number of channels; one channel alone is grey. */
export function defaultPalette(n: number): Palette {
  if (n === 1) return { name: 'Grey', colours: ['#FFFFFF'] };
  return n === 2 ? TWO : n === 3 ? THREE : FOUR;
}

/** The colour a palette gives the channel at a place in the image. */
export const colourAt = ({ colours }: Palette, channel: number) =>
  colours[channel % colours.length] as string;

/** The palette that gives these colours, in channel order; null if none does. */
export const paletteOf = (colours: readonly string[]) =>
  PALETTES.find((palette) => colours.every((colour, i) => colour === colourAt(palette, i))) ?? null;

/** Colours that differ by less, on the measure of `difference`, are pointed out. Provisional. */
const LEAST_DIFFERENCE = 20;

/** The two most similar of some colours, by place, if they are hard to tell apart. */
export function hardToTell(colours: readonly string[]): [number, number] | null {
  let least = LEAST_DIFFERENCE;
  let found: [number, number] | null = null;
  colours.forEach((a, i) =>
    colours.slice(0, i).forEach((b, j) => {
      const d = difference(a, b);
      if (d < least) [least, found] = [d, [j, i]];
    }),
  );
  return found;
}

/** A channel's settings as they are in force, with its automatic range. */
export function settingsOf(
  info: ImageInfo,
  channel: number,
  { channels, shared }: ImageDisplay,
): ChannelDisplay & { range: Range; auto: Range } {
  const { name, auto: own, limits } = info.channels[channel] as ImageInfo['channels'][number];
  // The automatic range has no width when nearly every pixel is the same.
  const auto = shared?.[name] ?? (own[0] < own[1] ? own : limits);
  const changed = channels[name];
  return {
    visible: changed?.visible ?? channel < SHOWN_AT_FIRST,
    colour: changed?.colour ?? colourAt(defaultPalette(info.channels.length), channel),
    range: changed?.range ?? auto,
    gamma: changed?.gamma ?? 1,
    auto,
  };
}

/** The channels to draw, at most `MAX_CHANNELS`. */
export function channelStyles(info: ImageInfo, display = DEFAULT_DISPLAY): ChannelStyle[] {
  const solo = info.channels.some(({ name }) => name === display.solo) ? display.solo : null;
  return info.channels
    .flatMap(({ name }, channel) => {
      const { visible, colour, range, gamma } = settingsOf(info, channel, display);
      if (solo === null ? !visible : name !== solo) return [];
      const [scale, offset] = info.scaling?.[channel] ?? [1, 0];
      return {
        channel,
        colour: rgbOf(solo === null ? colour : '#FFFFFF'),
        range: [(range[0] - offset) / scale, (range[1] - offset) / scale] as const,
        gamma,
      };
    })
    .slice(0, MAX_CHANNELS);
}

/** The stains of 10x Genomics' cell segmentation, by what they are for. */
const XENIUM: Record<string, string> = {
  dapi: 'Nuclear',
  'atp1a1/cd45/e-cadherin': 'Boundary',
  '18s': 'Interior RNA',
  'alphasma/vimentin': 'Interior protein',
};
const markers = (name: string) => name.toLowerCase().split('/').map((s) => s.trim()).sort(); // prettier-ignore

/** What each channel is for, when the image has all of Xenium's stains; else null. */
export function purposes(names: readonly string[]): (string | null)[] {
  const found = names.map((name) => XENIUM[markers(name).join('/')] ?? null);
  const all = Object.values(XENIUM).every((purpose) => found.includes(purpose));
  return found.map((purpose) => (all ? purpose : null));
}

/** Whether a channel's name lists several markers. */
export const isMixed = (name: string) => markers(name).filter((s) => s !== '').length > 1;

/** As many digits as the panel shows. */
const digits = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });

/** Each channel or stain that is drawn, with its colour and settings, for a figure. */
export function channelLegend(info: ImageInfo, display = DEFAULT_DISPLAY): LegendEntry[] {
  if (info.kind !== 'channels') return stainLegend(info, display);
  const labels = purposes(info.channels.map(({ name }) => name));
  return channelStyles(info, display).map(({ channel, colour }) => {
    const { range, gamma } = settingsOf(info, channel, display);
    const name = info.channels[channel]?.name ?? '';
    const label = labels[channel] ? `${labels[channel]} (${name})` : name;
    const [r, g, b] = colour.map((part) => Math.round(255 * part)) as [number, number, number];
    const [low, high] = range.map((value) => digits.format(value));
    return { rgb: [r, g, b], label: `${label}: ${low} to ${high}, gamma ${digits.format(gamma)}` };
  });
}
