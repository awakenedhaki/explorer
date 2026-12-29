/** The deck.gl views and layers, as drawn on screen and in exported figures. */
import { OrthographicView } from '@deck.gl/core';
import { DataFilterExtension } from '@deck.gl/extensions';
import { PolygonLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';

import type { RegionOutline } from '../api/client';
import { labelPoint } from '../lib/regions';
import { categoryColour } from '../lib/palettes';
import type { ImageDisplay } from '../lib/channels';
import type { ShownImage } from '../lib/landmarks';
import type { CellStyle, SampleInfo } from '../state/spatial';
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

/** Told apart from both black and white by at least 3 to 1. */
export const NEUTRAL = [141, 141, 141] as const;
const neutral = new WeakMap<object, PointData>();

/** The same points in one colour. They keep their opacity, which shows the selection. */
function inNeutral(data: NonNullable<PointData>): PointData {
  const known = neutral.get(data);
  if (known) return known; // the same object, so that it is not sent again
  const value = data.attributes.getFillColor.value.slice();
  for (let i = 0; i < value.length; i += 4) value.set(NEUTRAL, i);
  const points = { ...data, attributes: { ...data.attributes, getFillColor: { value, size: 4 } } };
  neutral.set(data, points);
  return points;
}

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
  image: ShownImage | null,
  imageOpacity: number,
  display?: ImageDisplay,
  cells: CellStyle = 'colour',
  minPixels = 0.5,
) {
  const under = image ? [imageLayer(image, imageOpacity, display)] : [];
  if (data === null || info === null || cells === 'hidden') return under;
  const points = new ScatterplotLayer({
    id: 'points',
    data: cells === 'neutral' ? inNeutral(data) : data,
    radiusUnits: 'common',
    getRadius: info.radius,
    radiusMinPixels: minPixels,
    ...POINTS,
  });
  return [...under, points];
}

/** More names than this would hide the tissue. */
const MAX_REGION_NAMES = 150;

/** Outlines of the regions that cells were assigned to, coloured as `region_id`. */
export function regionLayers(outlines: readonly RegionOutline[], dark: boolean, scale = 1) {
  if (outlines.length === 0) return [];
  const parts = outlines.flatMap(({ code, polygons }) =>
    polygons.map((rings) => ({ code, rings })),
  );
  const lines = new PolygonLayer<(typeof parts)[number]>({
    id: 'regions',
    data: parts,
    getPolygon: (part) => part.rings,
    getLineColor: (part) => [...categoryColour(part.code, dark)],
    getLineWidth: 2 * scale,
    lineWidthUnits: 'pixels',
    filled: false,
    updateTriggers: { getLineColor: dark },
  });
  if (outlines.length > MAX_REGION_NAMES) return [lines];
  const ink: [number, number, number] = dark ? [244, 244, 244] : [22, 22, 22];
  const paper: [number, number, number, number] = dark ? [22, 22, 22, 190] : [255, 255, 255, 190];
  const names = new TextLayer<RegionOutline>({
    id: 'region-names',
    data: outlines,
    getPosition: (region) => labelPoint(region.polygons),
    getText: (region) => region.id,
    getSize: 12 * scale,
    getColor: ink,
    background: true,
    getBackgroundColor: paper,
    backgroundPadding: [3 * scale, scale],
    getAlignmentBaseline: 'bottom',
    fontFamily: "'IBM Plex Sans', sans-serif",
    characterSet: 'auto',
    updateTriggers: { getColor: dark, getBackgroundColor: dark },
  });
  return [lines, names];
}
