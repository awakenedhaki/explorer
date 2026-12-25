import { describe, expect, it } from 'vitest';

import {
  addPoint,
  complete,
  fromScreen,
  movePoint,
  placeImage,
  toScreen,
  type Pair,
  type RunImageInfo,
} from './landmarks';

describe('landmark pairs', () => {
  it('fills the last pair before starting another', () => {
    let pairs: Pair[] = addPoint([], 'image', [1, 2]);
    expect(complete(pairs)).toEqual([]);
    pairs = addPoint(pairs, 'image', [3, 4]); // the same side again: moved
    expect(pairs).toEqual([{ image: [3, 4] }]);
    pairs = addPoint(pairs, 'sample', [5, 6]);
    expect(pairs).toEqual([{ image: [3, 4], sample: [5, 6] }]);
    pairs = addPoint(pairs, 'sample', [7, 8]);
    expect(pairs).toHaveLength(2);
    expect(complete(pairs)).toHaveLength(1);
  });

  it('moves one side of one pair', () => {
    const pairs: Pair[] = [
      { image: [0, 0], sample: [0, 0] },
      { image: [1, 1], sample: [1, 1] },
    ];
    expect(movePoint(pairs, 1, 'sample', [9, 9])).toEqual([
      pairs[0],
      { image: [1, 1], sample: [9, 9] },
    ]);
    expect(pairs[1]?.sample).toEqual([1, 1]);
  });
});

describe('the screen', () => {
  const camera = { target: [100, 50, 0] as [number, number, number], zoom: 1 };
  const size = { width: 400, height: 200 };

  it('has the camera target in the middle, and y pointing down', () => {
    expect(toScreen([100, 50], camera, size)).toEqual([200, 100]);
    expect(toScreen([110, 60], camera, size)).toEqual([220, 120]);
  });

  it('leads back', () => {
    expect(fromScreen(toScreen([12.5, -3], camera, size), camera, size)).toEqual([12.5, -3]);
  });
});

describe('placeImage', () => {
  const image = {
    name: 'he',
    levels: [
      [600, 700],
      [300, 350],
    ],
    tile_size: 256,
    cutoffs: null,
  } as unknown as RunImageInfo;
  const matrix = [
    [2, 0, 5],
    [0, 2, 5],
    [0, 0, 1],
  ];

  it('gives the same object for the same matrix, and another for another', () => {
    const info = placeImage(image, matrix, 'r', 's1');
    expect(info.levels[1]).toEqual({ height: 300, width: 350, scale_x: 2, scale_y: 2 });
    expect(placeImage(image, matrix, 'r', 's1')).toBe(info);
    expect(placeImage(image, structuredClone(matrix), 'r', 's1')).not.toBe(info);
  });
});
