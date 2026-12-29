/** An image whose channels are combined on the graphics card, as a `TileLayer`. */
import { TileLayer } from '@deck.gl/geo-layers';

import { fetchArray } from '../api/client';
import { lruCache } from '../lib/cache';
import { channelStyles, type ChannelStyle, type ImageDisplay } from '../lib/channels';
import { tileCorners, type Point } from '../lib/imageTiles';
import type { ShownImage } from '../lib/landmarks';
import { eightBit, stainStyle } from '../lib/stains';
import { ChannelTileLayer, type ChannelPixels } from './channelTile';
import { tiling, type TileIndex } from './imageLayer';

const newCache = () => lruCache<ChannelPixels>(512); // 64 MB at 16 bits
/** Tiles that were loaded, so that showing a channel again needs no request. */
const caches = new WeakMap<ShownImage, ReturnType<typeof newCache>>();

async function fetchChannel(
  info: ShownImage,
  at: { level: number; col: number; row: number },
  channel: number,
  signal?: AbortSignal,
): Promise<ChannelPixels> {
  const { run, source: name, sample } = info;
  const tiles = caches.get(info) ?? newCache();
  caches.set(info, tiles);
  const key = [at.level, at.col, at.row, channel].join();
  const known = tiles.get(key);
  if (known) return known;
  const { data, shape } = await (run === undefined
    ? fetchArray(
        '/api/images/{sample}/raw/{level}/{col}/{row}',
        { path: { sample, ...at }, query: { name, channel } },
        signal,
      )
    : fetchArray(
        '/api/runs/{run}/images/{name}/raw/{level}/{col}/{row}',
        { path: { run, name, ...at }, query: { channel } },
        signal,
      ));
  const [height, width] = shape as [number, number];
  const pixels = { data: data as Uint8Array | Uint16Array, width, height };
  tiles.set(key, pixels);
  return pixels;
}

/** The colours of an image, from the light that the original draws at 0 to that at 255. */
function inEightBits(info: ShownImage, styles: ChannelStyle[], tiles: Map<number, ChannelPixels>) {
  const wide = [...tiles.values()].some(({ data }) => data instanceof Uint16Array);
  const ranges = eightBit(info, wide ? 16 : 8);
  return styles.map((style) => ({ ...style, range: ranges[style.channel] ?? style.range }));
}

/** The layer for an image with channels, or for a separated stain; draw it before the points. */
export function channelLayer(info: ShownImage, opacity: number, display?: ImageDisplay) {
  const stain = display ? stainStyle(info, display) : null;
  // A stain is separated from the three colours, whatever their settings.
  const styles: ChannelStyle[] = stain
    ? [0, 1, 2].map((channel) => ({ channel, colour: [1, 1, 1], range: [0, 255], gamma: 1 }))
    : channelStyles(info, display);
  const position = ({ x, y, z }: TileIndex) => ({
    level: info.levels.length - 1 - z,
    col: x,
    row: y,
  });
  return new TileLayer<Map<number, ChannelPixels>>({
    ...tiling(info, stain ? '-stains' : ''),
    opacity,
    getTileData: async ({ index, signal }) => {
      const at = position(index);
      return new Map(
        await Promise.all(
          styles.map(
            async ({ channel }) =>
              [channel, await fetchChannel(info, at, channel, signal)] as const,
          ),
        ),
      );
    },
    updateTriggers: {
      // Only another choice of channels needs other tiles.
      getTileData: styles.map(({ channel }) => channel).join(),
      renderSubLayers: JSON.stringify([styles, stain]),
    },
    renderSubLayers: ({ id, data, opacity: alpha, tile }) => {
      if (!data) return null;
      const { level, col, row } = position(tile.index);
      // Until its tiles arrive, a channel shown just now is left out.
      const ready = styles.filter(({ channel }) => data.has(channel));
      return new ChannelTileLayer({
        id,
        pixels: ready.map(({ channel }) => data.get(channel) as ChannelPixels),
        styles: stain ? inEightBits(info, ready, data) : ready,
        stain,
        bounds: tileCorners(info, level, col, row) as [Point, Point, Point, Point],
        opacity: alpha,
      });
    },
  });
}
