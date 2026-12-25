import { describe, expect, it } from 'vitest';

import { violinPath } from './data';

describe('violinPath', () => {
  it('is widest where most cells are, with purity 1 at the top', () => {
    expect(violinPath([1, 2], 10, 20)).toBe('M7.5,20L7.5,10L10,10L10,0L0,0L0,10L2.5,10L2.5,20Z');
  });

  it('is empty without cells', () => {
    expect(violinPath([0, 0], 10, 20)).toBe('');
  });
});
