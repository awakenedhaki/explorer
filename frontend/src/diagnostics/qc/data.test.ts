import { expect, it } from 'vitest';

import { colourLimit, position, valueAt, worstSample } from './data';

it('places limits on the log scale of the bins', () => {
  expect(position(99, [0, 4])).toBeCloseTo(0.5);
  expect(valueAt(0.5, [0, 4])).toBeCloseTo(99);
  expect(position(null, [0, 4])).toBeNull();
  expect(position(5, [2, 4])).toBeNull();
});

it('finds the sample that lost the largest share', () => {
  expect(worstSample({ cells: [100, 10, 50], removed: [20, 5, 10], reasons: {} })).toBe(1);
});

it('limits the colours below extreme bins', () => {
  expect(colourLimit([...Array.from({ length: 99 }, (_, i) => i / 10), 100])).toBeLessThan(10);
  expect(colourLimit([0, 0])).toBe(1);
});
