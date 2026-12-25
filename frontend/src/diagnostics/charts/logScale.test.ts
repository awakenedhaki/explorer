import { expect, it } from 'vitest';

import { colourLimit, extent, position, valueAt, withoutOverlap } from './logScale';

it('places values on the log scale of the bins', () => {
  expect(position(99, { range: [0, 4], offset: 1 })).toBeCloseTo(0.5);
  expect(valueAt(0.5, { range: [0, 4], offset: 1 })).toBeCloseTo(99);
  expect(position(1, { range: [-1, 1], offset: 0 })).toBeCloseTo(0.5);
  expect(valueAt(0, { range: [-1, 1], offset: 0 })).toBeCloseTo(0.1);
  expect(position(null, { range: [0, 4], offset: 1 })).toBeNull();
  expect(position(5, { range: [2, 4], offset: 1 })).toBeNull();
});

it('limits the colours below extreme bins', () => {
  expect(colourLimit([...Array.from({ length: 99 }, (_, i) => i / 10), 100])).toBeLessThan(10);
  expect(colourLimit([0, 0])).toBe(1);
});

it('gives a range with a width', () => {
  expect(extent([3, -1, 2])).toEqual([-1, 3]);
  expect(extent([2, 2])).toEqual([1.5, 2.5]);
  expect(extent([])).toEqual([0, 1]);
});

it('drops labels that would cover an earlier one', () => {
  const box = (x: number, y: number) => ({ x, y, width: 10, height: 5 });
  expect(withoutOverlap([box(0, 0), box(5, 2), box(10, 0), box(0, 5)])).toEqual([
    true,
    false,
    true,
    true,
  ]);
});
