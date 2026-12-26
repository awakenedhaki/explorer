import { expect, it } from 'vitest';

import { binPositions, squares } from './pixels';

it('draws each pixel once and leaves out what has no position', () => {
  const points: [number, number][] = [
    [1.2, 2],
    [1.4, 2],
    [NaN, 3],
    [-Infinity, 3],
  ];
  expect(squares(points, 4)).toBe('M1 2h4v4h-4z');
});

it('counts cells in square bins, keeping the shape and leaving out missing ones', () => {
  const coords = Float32Array.from([0, 0, 10, 5, 10, 5, NaN, NaN]);
  expect(binPositions(coords, 10)).toEqual({ x: [0, 9], y: [0, 5], cells: [1, 2] });
});
