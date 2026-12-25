import { describe, expect, it } from 'vitest';

import { boundsOf, placed, fitBounds } from './bounds';

describe('bounds', () => {
  it('finds the extent of interleaved coordinates', () => {
    expect(boundsOf(new Float32Array([1, 5, -2, 3, 4, -1]))).toEqual({
      minX: -2,
      maxX: 4,
      minY: -1,
      maxY: 5,
    });
  });

  it('fits the larger extent with a margin, centred', () => {
    const view = fitBounds({ minX: 0, maxX: 100, minY: 0, maxY: 50 }, 1000, 1000);
    expect(view.target).toEqual([50, 25, 0]);
    expect(2 ** view.zoom).toBeCloseTo(9); // 1000 px for 100 units, times 0.9
  });

  it('survives a single point', () => {
    const view = fitBounds({ minX: 3, maxX: 3, minY: 3, maxY: 3 }, 100, 100);
    expect(Number.isFinite(view.zoom)).toBe(true);
  });
});

describe('placed', () => {
  const positions = new Float32Array([0, 1, Number.NaN, Number.NaN, 2, 3]);

  it('hides points without a position', () => {
    expect(placed(positions, null)).toEqual(new Float32Array([1, 0, 1]));
    const visible = new Float32Array([0, 1, 1]);
    expect(placed(positions, visible)).toEqual(new Float32Array([0, 0, 1]));
    expect(visible).toEqual(new Float32Array([0, 1, 1])); // other views use it
  });

  it('changes nothing when every point has one', () => {
    const visible = new Float32Array([0, 1]);
    expect(placed(positions.subarray(0, 2), null)).toBeNull();
    expect(placed(new Float32Array(4), visible)).toBe(visible);
  });
});
