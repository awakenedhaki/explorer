/** How the channels of an image are drawn: the user's settings, and their defaults. */
import type { LegendEntry } from './figure';
import type { ImageInfo } from './imageTiles';

/** More channels than this are not drawn at once. */
export const MAX_CHANNELS = 8;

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
}

export const DEFAULT_DISPLAY: ImageDisplay = { channels: {}, solo: null, shared: null };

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

function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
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
    // The first is shown in grey until settings say otherwise.
    visible: changed?.visible ?? channel === 0,
    colour: changed?.colour ?? '#FFFFFF',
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
        colour: rgb(solo === null ? colour : '#FFFFFF'),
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

/** Each channel that is drawn, with its colour and settings, for a figure. */
export function channelLegend(info: ImageInfo, display = DEFAULT_DISPLAY): LegendEntry[] {
  if (info.kind !== 'channels') return [];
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
