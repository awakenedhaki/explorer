/** How the channels of an image are drawn: the user's settings, and their defaults. */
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
  /** Automatic ranges over all samples, by channel name; null for those of the image. */
  shared: Readonly<Record<string, Range>> | null;
}

export const DEFAULT_DISPLAY: ImageDisplay = { channels: {}, shared: null };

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
  return info.channels
    .flatMap((_, channel) => {
      const { visible, colour, range, gamma } = settingsOf(info, channel, display);
      if (!visible) return [];
      const [scale, offset] = info.scaling?.[channel] ?? [1, 0];
      return {
        channel,
        colour: rgb(colour),
        range: [(range[0] - offset) / scale, (range[1] - offset) / scale] as const,
        gamma,
      };
    })
    .slice(0, MAX_CHANNELS);
}
