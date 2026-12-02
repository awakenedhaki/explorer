import { describe, expect, it } from 'vitest';

import { segments, violinPath } from './charts';
import { MISSING } from './palettes';

describe('segments', () => {
  it('splits a bar into shares that start where the last ended', () => {
    const parts = segments([2, 6], 2, ['a', 'b'], false);
    expect(parts.map((p) => [p.label, p.count, p.start, p.share])).toEqual([
      ['a', 2, 0, 0.2],
      ['b', 6, 0.2, 0.6],
      ['missing', 2, 0.8, 0.2],
    ]);
    expect(parts[2]?.colour).toEqual(MISSING);
  });

  it('gives an empty selection no width', () => {
    expect(segments([0, 0], 0, ['a', 'b'], false).every((p) => p.share === 0)).toBe(true);
  });
});

describe('violinPath', () => {
  it('is widest at the fullest bin, mirrored about zero', () => {
    const path = violinPath([1, 4, 2], [0, 1, 2, 3], 10, (v) => 100 - v * 10);
    const xs = [...path.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
    expect(Math.max(...xs)).toBeCloseTo(10);
    expect(Math.min(...xs)).toBeCloseTo(-10);
  });

  it('draws nothing wide for empty bins', () => {
    const path = violinPath([0, 0], [0, 1, 2], 10, (v) => v);
    const xs = [...path.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
    expect(xs.every((x) => Math.abs(x) < 1e-9)).toBe(true);
  });
});
