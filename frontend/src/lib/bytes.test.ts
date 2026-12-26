import { expect, it } from 'vitest';

import { formatBytes } from './bytes';

it('writes file sizes with the unit that suits them', () => {
  expect(formatBytes(0)).toBe('0 B');
  expect(formatBytes(999)).toBe('999 B');
  expect(formatBytes(1500)).toBe('1.5 kB');
  expect(formatBytes(999_600)).toBe('1.0 MB');
  expect(formatBytes(3_250_000_000)).toBe('3.3 GB');
  expect(formatBytes(42_000_000_000)).toBe('42 GB');
});
