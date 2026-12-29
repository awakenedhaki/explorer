/**
 * The tissue image as a deck.gl `TileLayer`.
 *
 * Tiles are chosen in image-pixel space, not the view's: a custom tileset
 * maps the view's corners through the inverse affine, picks the level that
 * matches the zoom, and lists the tiles those corners cover. Each tile is
 * drawn as a `BitmapLayer` with four corners placed through the affine, so
 * rotated images align. Index `z` counts from the coarsest level, so a
 * tile's parent (a placeholder while it loads) is one level coarser.
 */
import type { Viewport } from '@deck.gl/core';
import { TileLayer, _Tileset2D as Tileset2D } from '@deck.gl/geo-layers';
import { BitmapLayer } from '@deck.gl/layers';

import { api } from '../api/client';
import type { ImageDisplay } from '../lib/channels';
import type { ShownImage } from '../lib/landmarks';
import { stainShown } from '../lib/stains';
import {
  imageBounds,
  levelFor,
  tileCorners,
  visibleTiles,
  type ImageInfo,
  type Point,
} from '../lib/imageTiles';
import { channelLayer } from './channelLayer';

/** Where a tile is; `z` counts from the coarsest level. */
export interface TileIndex {
  x: number;
  y: number;
  z: number;
}

const tilesets = new WeakMap<ImageInfo, typeof Tileset2D>();

/** A tileset class for one image; classes are cached per image. */
function tilesetFor(info: ImageInfo): typeof Tileset2D {
  const cached = tilesets.get(info);
  if (cached) return cached;
  const levels = info.levels.length;
  const level = (z: number) => levels - 1 - z;

  class ImageTileset extends Tileset2D {
    getTileIndices({ viewport }: { viewport: Viewport }): TileIndex[] {
      const { width, height } = viewport;
      const corners = [
        [0, 0],
        [width, 0],
        [width, height],
        [0, height],
      ].map((p) => viewport.unproject(p).slice(0, 2) as Point);
      const k = levelFor(info, 2 ** viewport.zoom);
      return visibleTiles(info, k, corners).map(({ col, row }) => ({
        x: col,
        y: row,
        z: levels - 1 - k,
      }));
    }

    getTileId({ x, y, z }: TileIndex): string {
      return `${z}/${x}/${y}`;
    }

    getTileZoom({ z }: TileIndex): number {
      return z;
    }

    getParentIndex({ x, y, z }: TileIndex): TileIndex {
      return { x: Math.floor(x / 2), y: Math.floor(y / 2), z: z - 1 };
    }

    getTileMetadata({ x, y, z }: TileIndex): Record<string, unknown> {
      const corners = tileCorners(info, level(z), x, y);
      const xs = corners.map((p) => p[0]);
      const ys = corners.map((p) => p[1]);
      return {
        bbox: {
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        },
      };
    }
  }
  tilesets.set(info, ImageTileset);
  return ImageTileset;
}

function fetchTile(
  info: ShownImage,
  level: number,
  col: number,
  row: number,
  signal?: AbortSignal,
) {
  const { run, source: name, sample } = info;
  if (run === undefined) {
    return api.GET('/api/images/{sample}/tiles/{level}/{col}/{row}', {
      params: { path: { sample, level, col, row }, query: { name } },
      parseAs: 'blob',
      signal,
    });
  }
  return api.GET('/api/runs/{run}/images/{name}/tiles/{level}/{col}/{row}', {
    params: { path: { run, name, level, col, row } },
    parseAs: 'blob',
    signal,
  });
}

/** What the layers of any image have in common. */
export function tiling(info: ShownImage, kind = '') {
  return {
    // A layer keeps its tiles, so an image placed elsewhere needs a new one.
    id: info.run
      ? `image-${info.source}-${info.to_sample.join()}${kind}`
      : `image-${info.sample}-${info.source}${kind}`,
    TilesetClass: tilesetFor(info),
    // Without an extent, TileLayer hides everything below zoom 0, where a
    // whole tissue section usually sits.
    extent: imageBounds(info),
    minZoom: null,
  };
}

/** The layer for an image; draw it before the points. */
export function imageLayer(info: ShownImage, opacity: number, display?: ImageDisplay) {
  // Stains need tiles without loss.
  if (info.kind === 'channels' || (display && stainShown(info, display)))
    return channelLayer(info, opacity, display);
  const levels = info.levels.length;
  return new TileLayer<ImageBitmap | null>({
    ...tiling(info),
    opacity,
    getTileData: async ({ index, signal }) => {
      const level = levels - 1 - index.z;
      const { data } = await fetchTile(info, level, index.x, index.y, signal);
      return data ? createImageBitmap(data as Blob) : null;
    },
    renderSubLayers: (props) => {
      const { x, y, z } = props.tile.index;
      if (!props.data) return null;
      return new BitmapLayer({
        id: props.id,
        image: props.data,
        bounds: tileCorners(info, levels - 1 - z, x, y) as [Point, Point, Point, Point],
        opacity: props.opacity,
      });
    },
  });
}
