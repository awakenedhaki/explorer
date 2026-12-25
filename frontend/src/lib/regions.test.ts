import { describe, expect, it } from 'vitest';

import {
  labelPoint,
  nextId,
  toCollection,
  withEdits,
  type DrawnRegion,
  type PolygonFeature,
  type Position,
} from './regions';

const ring = (x: number): Position[] => [
  [x, 0],
  [x + 1.1, 0],
  [x, 1 / 3],
  [x, 0],
];
const drawn: DrawnRegion[] = [
  { id: 'a', sample: 's1', polygon: [ring(0)] },
  { id: 'region-1', sample: 's2', polygon: [ring(5)] },
  { id: 'b', sample: 's1', polygon: [ring(9)] },
];

describe('drawn regions', () => {
  it('are written as GeoJSON that holds the same numbers', () => {
    const read = JSON.parse(JSON.stringify(toCollection(drawn, 's1')));
    expect(read.features.map((f: { id: string }) => f.id)).toEqual(['a', 'b']);
    expect(read.features[1].geometry.coordinates).toEqual([ring(9)]);
    expect(read.features[1].properties).toEqual({ name: 'b' });
  });

  it('take edits to one sample only, in order, and give new ones an ID', () => {
    const { features } = toCollection(drawn, 's1');
    const [first, second] = features as [PolygonFeature, PolygonFeature];
    const doubled = [...ring(20).slice(0, 3), [20, 1 / 3], [20, 0]] as Position[];
    const moved = { ...first, geometry: { type: 'Polygon' as const, coordinates: [ring(3)] } };
    const added = { ...second, geometry: { type: 'Polygon' as const, coordinates: [doubled] } };
    expect(withEdits(drawn, 's1', [moved, second, added])).toEqual([
      { ...drawn[0], polygon: [ring(3)] },
      drawn[1],
      drawn[2],
      { id: 'region-2', sample: 's1', polygon: [ring(20)] },
    ]);
  });

  it('get the first free name', () => {
    expect(nextId([])).toBe('region-1');
    expect(nextId(drawn)).toBe('region-2');
  });
});

it('a name goes above the middle of all parts', () => {
  expect(labelPoint([[ring(0)], [ring(9)]])).toEqual([5.05, 0]);
});
