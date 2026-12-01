import { describe, expect, it } from 'vitest';

import { boundsOf, fitBounds } from './bounds';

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
