import { describe, expect, it } from 'vitest';

import { pValue } from './data';

describe('pValue', () => {
  it('keeps small values readable, and never rounds them to 0', () => {
    expect([0.01234, 0.5, 3.4e-8, 1e-300, null].map(pValue)).toEqual([
      '0.0123',
      '0.5',
      '3.4E-8',
      '1E-300',
      '–',
    ]);
  });
});
