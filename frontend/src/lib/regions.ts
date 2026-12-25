/** Regions drawn in the spatial view, and GeoJSON made from them. */

export type Position = [number, number];

/** As the regions step takes it: closed rings, the outline first, then holes. */
export interface DrawnRegion {
  id: string;
  sample: string;
  polygon: Position[][];
}

export interface PolygonFeature {
  type: 'Feature';
  id?: string;
  properties: Record<string, unknown>;
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}

export interface PolygonCollection {
  type: 'FeatureCollection';
  features: PolygonFeature[];
}

/** The first free one of `region-1`, `region-2` and so on. */
export function nextId(drawn: readonly DrawnRegion[]): string {
  const taken = new Set(drawn.map((region) => region.id));
  let n = 1;
  while (taken.has(`region-${n}`)) n++;
  return `region-${n}`;
}

/** The regions of one sample as GeoJSON, in the sample's coordinates. */
export function toCollection(drawn: readonly DrawnRegion[], sample: string): PolygonCollection {
  return {
    type: 'FeatureCollection',
    features: drawn
      .filter((region) => region.sample === sample)
      .map(({ id, polygon }) => ({
        type: 'Feature',
        id,
        properties: { name: id },
        geometry: { type: 'Polygon', coordinates: polygon },
      })),
  };
}

/**
 * Put one sample's edited outlines back among all regions. The features come
 * in the order of `toCollection`; any more are new.
 */
export function withEdits(
  drawn: readonly DrawnRegion[],
  sample: string,
  features: readonly PolygonFeature[],
): DrawnRegion[] {
  const outlines = features.map((feature) => feature.geometry.coordinates.map(withoutRepeats));
  let i = 0;
  const out = drawn.map((region) =>
    region.sample === sample ? { ...region, polygon: outlines[i++] ?? region.polygon } : region,
  );
  for (const polygon of outlines.slice(i)) out.push({ id: nextId(out), sample, polygon });
  return out;
}

/** A double click leaves the same corner twice. */
function withoutRepeats(ring: readonly Position[]): Position[] {
  return ring
    .map(([x, y]): Position => [x, y])
    .filter(([x, y], i, all) => i === 0 || x !== all[i - 1]?.[0] || y !== all[i - 1]?.[1]);
}

/** Where a region's name goes: the middle of its top edge. */
export function labelPoint(polygons: readonly (readonly (readonly number[])[])[][]): Position {
  let [low, high, top] = [Infinity, -Infinity, Infinity];
  for (const rings of polygons) {
    for (const [x = 0, y = 0] of rings[0] ?? []) {
      low = Math.min(low, x);
      high = Math.max(high, x);
      top = Math.min(top, y); // y points down
    }
  }
  return [(low + high) / 2, top];
}
