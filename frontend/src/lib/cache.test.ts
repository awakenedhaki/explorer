import { describe, expect, it } from 'vitest';

import { lruCache } from './cache';

describe('lruCache', () => {
  it('keeps the most recently used entries', () => {
    const cache = lruCache<number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1); // a is now the most recent
    cache.set('c', 3);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.keys()).toEqual(['a', 'c']);
  });
});
