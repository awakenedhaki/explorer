/** The deck.gl views and layers, as drawn on screen and in exported figures. */
import { OrthographicView } from '@deck.gl/core';
import { DataFilterExtension } from '@deck.gl/extensions';
import { ScatterplotLayer } from '@deck.gl/layers';

import type { ImageInfo } from '../lib/imageTiles';
import type { SampleInfo } from '../state/spatial';
import { imageLayer } from './imageLayer';

export type ViewName = 'embedding' | 'spatial';

export const VIEWS = {
  // y points up, as in scanpy plots.
  embedding: new OrthographicView({ id: 'embedding', flipY: false }),
  // y points down, so tissue appears as in its image.
  spatial: new OrthographicView({ id: 'spatial', flipY: true }),
};

const FILTER = new DataFilterExtension({ filterSize: 1 });

// Hidden categories are left out of drawing and picking.
const POINTS = {
  stroked: false,
  pickable: true,
  extensions: [FILTER],
  getFilterValue: 1,
  filterRange: [0.5, 1] as [number, number],
  parameters: { depthCompare: 'always' as const },
};

/** Drawn points as binary attributes; null until colours match positions. */
export function pointData(
  positions: Float32Array | null,
  colours: Uint8Array | null,
  visible: Float32Array | null,
) {
  if (!positions || !colours || positions.length / 2 !== colours.length / 4) return null;
  return {
    length: positions.length / 2,
    attributes: {
      getPosition: { value: positions, size: 2 },
      getFillColor: { value: colours, size: 4 },
      ...(visible ? { getFilterValue: { value: visible, size: 1 } } : {}),
    },
  };
}
export type PointData = ReturnType<typeof pointData>;

/** Cells of an embedding, `radius` pixels in radius. */
export function embeddingLayers(data: PointData, radius: number) {
  if (data === null) return [];
  return [
    new ScatterplotLayer({
      id: 'cells',
      data,
      radiusUnits: 'pixels',
      getRadius: radius,
      ...POINTS,
    }),
  ];
}

/**
 * A sample's points over its tissue image, when there is one.
 *
 * Spots and bins are sized in tissue units, so they keep their true size.
 */
export function spatialLayers(
  data: PointData,
  info: SampleInfo | null,
  image: ImageInfo | null,
  imageOpacity: number,
  minPixels = 0.5,
) {
  const under = image ? [imageLayer(image, imageOpacity)] : [];
  if (data === null || info === null) return under;
  const points = new ScatterplotLayer({
    id: 'points',
    data,
    radiusUnits: 'common',
    getRadius: info.radius,
    radiusMinPixels: minPixels,
    ...POINTS,
  });
  return [...under, points];
}
