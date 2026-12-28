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

/** The settings that were changed, by channel name. */
export type ImageDisplay = Readonly<Record<string, Partial<ChannelDisplay>>>;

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

/**
 * The visible channels, at most `MAX_CHANNELS`. The first is shown in grey
 * until settings say otherwise.
 */
export function channelStyles(info: ImageInfo, display: ImageDisplay = {}): ChannelStyle[] {
  return info.channels
    .flatMap(({ name, auto, limits }, channel) => {
      const own = display[name];
      if (!(own?.visible ?? channel === 0)) return [];
      // The automatic range has no width when nearly every pixel is the same.
      const automatic = auto[0] < auto[1] ? auto : limits;
      const [scale, offset] = info.scaling?.[channel] ?? [1, 0];
      const [low, high] = own?.range ?? automatic;
      return {
        channel,
        colour: rgb(own?.colour ?? '#FFFFFF'),
        range: [(low - offset) / scale, (high - offset) / scale] as const,
        gamma: own?.gamma ?? 1,
      };
    })
    .slice(0, MAX_CHANNELS);
}
