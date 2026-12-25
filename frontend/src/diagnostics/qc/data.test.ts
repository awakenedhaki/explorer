import { expect, it } from 'vitest';

import { worstSample } from './data';

it('finds the sample that lost the largest share', () => {
  expect(worstSample({ cells: [100, 10, 50], removed: [20, 5, 10], reasons: {} })).toBe(1);
});
