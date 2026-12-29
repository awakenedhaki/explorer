import { describe, expect, it } from 'vitest';

import { difference } from './colour';

describe('difference', () => {
  // From scikit-image 0.26: rgb2lab and deltaE_ciede2000, after the matrices of Machado 2009.
  it.each([
    ['#0080FF', '#FF7F00', 55.501],
    ['#FF00FF', '#00FF00', 61.7426],
    ['#0060FF', '#FFFFFF', 39.4025],
    ['#00FFFF', '#FFFF00', 31.0267],
    ['#00FF00', '#FF0000', 19.4086],
    ['#123456', '#654321', 33.5997],
    ['#808080', '#7F8081', 0.6279],
    ['#FF0000', '#0000FF', 52.8814],
  ])('of %s and %s agrees with scikit-image', (a, b, expected) => {
    expect(difference(a, b)).toBeCloseTo(expected, 2);
    expect(difference(b, a)).toBeCloseTo(expected, 2);
    expect(difference(a, a)).toBe(0);
  });
});
