import { describe, expect, it } from 'vitest';

import {
  apply,
  imageBounds,
  invert,
  levelFor,
  pixelsPerUnit,
  tileCorners,
  visibleTiles,
  type ImageInfo,
} from './imageTiles';

// 1225 x 1024 pixels, 2 sample units per pixel, half a pixel shifted.
const scaled: ImageInfo = {
  sample: 's1',
  source: 'hires',
  tile_size: 256,
  levels: [
    { width: 1225, height: 1024, scale_x: 1, scale_y: 1 },
    { width: 613, height: 512, scale_x: 2, scale_y: 2 },
    { width: 307, height: 256, scale_x: 4, scale_y: 4 },
  ],
  to_sample: [
    [2, 0, -1],
    [0, 2, -1],
    [0, 0, 1],
  ],
  kind: 'colour',
  channels: [],
  scaling: null,
  cutoffs: null,
};

// Rotated by 90 degrees, as the fixture's second sample.
const rotated: ImageInfo = {
  ...scaled,
  to_sample: [
    [0, 2, -1],
    [-2, 0, 2049],
    [0, 0, 1],
  ],
};

describe('affine', () => {
  it('inverts', () => {
    const back = invert(rotated.to_sample);
    for (const p of [
      [0, 0],
      [10, 3],
      [-7.5, 200],
    ] as [number, number][]) {
      const [x, y] = apply(back, apply(rotated.to_sample, p));
      expect(x).toBeCloseTo(p[0]);
      expect(y).toBeCloseTo(p[1]);
    }
  });
});

describe('tileCorners', () => {
  it('places a level-0 tile through the affine, clipped at the image edge', () => {
    expect(tileCorners(scaled, 0, 4, 3)).toEqual([
      [2 * 1024 - 1, 2 * 1024 - 1],
      [2 * 1024 - 1, 2 * 768 - 1],
      [2 * 1225 - 1, 2 * 768 - 1],
      [2 * 1225 - 1, 2 * 1024 - 1],
    ]);
  });

  it('scales coarser levels back to level-0 pixels', () => {
    expect(tileCorners(scaled, 1, 0, 0)[2]).toEqual([2 * 256 * 2 - 1, -1]);
  });

  it('turns with a rotated image', () => {
    const [bottomLeft, topLeft] = tileCorners(rotated, 0, 0, 0);
    expect(topLeft).toEqual([-1, 2049]);
    expect(bottomLeft).toEqual([2 * 256 - 1, 2049]);
  });
});

describe('levelFor', () => {
  it('chooses the coarsest level at least as sharp as the screen', () => {
    expect(pixelsPerUnit(scaled)).toBeCloseTo(0.5);
    expect(levelFor(scaled, 1)).toBe(0); // zoomed in past the image
    expect(levelFor(scaled, 0.5)).toBe(0);
    expect(levelFor(scaled, 0.25)).toBe(1);
    expect(levelFor(scaled, 0.1)).toBe(2);
  });
});

describe('visibleTiles', () => {
  it('lists the tiles a view touches, within the image', () => {
    // Sample units 0..600 map to pixels 0.5..300.5: the first two tile columns.
    const view: [number, number][] = [
      [0, 0],
      [600, 0],
      [600, 600],
      [0, 600],
    ];
    expect(visibleTiles(scaled, 0, view)).toEqual([
      { col: 0, row: 0 },
      { col: 1, row: 0 },
      { col: 0, row: 1 },
      { col: 1, row: 1 },
    ]);
    const all: [number, number][] = [
      [-1e6, -1e6],
      [1e6, -1e6],
      [1e6, 1e6],
      [-1e6, 1e6],
    ];
    expect(visibleTiles(scaled, 2, all)).toEqual([
      { col: 0, row: 0 },
      { col: 1, row: 0 },
    ]);
  });
});

describe('imageBounds', () => {
  it('bounds the whole image, rotated or not', () => {
    expect(imageBounds(scaled)).toEqual([-1, -1, 2 * 1225 - 1, 2 * 1024 - 1]);
    expect(imageBounds(rotated)).toEqual([-1, 2049 - 2 * 1225, 2 * 1024 - 1, 2049]);
  });
});
