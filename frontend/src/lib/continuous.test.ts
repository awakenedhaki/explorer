import { describe, expect, it } from 'vitest';

import { LUTS } from './colourmaps';
import {
  colourIndex,
  continuousColours,
  defaultRange,
  formatValue,
  percentile,
  zeroColour,
} from './continuous';
import { MISSING } from './palettes';

/** numpy.percentile(values, q) with the default linear method, by sorting. */
function reference(values: number[], q: number): number {
  const sorted = values.filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
  const position = (q / 100) * (sorted.length - 1);
  const below = Math.floor(position);
  const lower = sorted[below] as number;
  const upper = sorted[Math.min(below + 1, sorted.length - 1)] as number;
  return lower + (position - below) * (upper - lower);
}

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

describe('percentile', () => {
  it('matches numpy values computed by hand', () => {
    // numpy.percentile([1, 2, 3, 4], q) for q = 0, 25, 50, 99, 100
    const values = [4, 1, 3, 2];
    expect(percentile(values, 0)).toBe(1);
    expect(percentile(values, 25)).toBeCloseTo(1.75);
    expect(percentile(values, 50)).toBeCloseTo(2.5);
    expect(percentile(values, 99)).toBeCloseTo(3.97);
    expect(percentile(values, 100)).toBe(4);
  });

  it('agrees with a sort on random data with ties and NaN', () => {
    const random = seeded(7);
    for (const n of [1, 2, 17, 1000, 4096]) {
      const values = Array.from({ length: n }, () =>
        random() < 0.05 ? Number.NaN : Math.floor(random() * 20) * 0.5,
      );
      for (const q of [0, 1, 50, 90, 99, 100]) {
        const expected = reference(values, q);
        if (Number.isNaN(expected)) expect(percentile(values, q)).toBeNaN();
        else expect(percentile(values, q)).toBeCloseTo(expected, 10);
      }
    }
  });

  it('is NaN when every value is missing', () => {
    expect(percentile([Number.NaN, Number.NaN], 99)).toBeNaN();
  });

  it('leaves its input unchanged', () => {
    const values = new Float32Array([3, 1, 2]);
    percentile(values, 50);
    expect([...values]).toEqual([3, 1, 2]);
  });
});

describe('defaultRange', () => {
  it('runs from the minimum to the 99th percentile', () => {
    const values = Array.from({ length: 1000 }, (_, i) => i);
    expect(defaultRange(values)).toEqual({ min: 0, max: reference(values, 99) });
  });

  it('falls back to the maximum when the 99th percentile is the minimum', () => {
    const values = new Array<number>(1000).fill(0);
    values[3] = 5;
    expect(defaultRange(values)).toEqual({ min: 0, max: 5 });
  });
});

describe('colourIndex', () => {
  const range = { min: 0, max: 10 };
  it('maps the range linearly onto 256 entries and clamps the ends', () => {
    expect(colourIndex(0, range)).toBe(0);
    expect(colourIndex(5, range)).toBe(128);
    expect(colourIndex(9.99, range)).toBe(255);
    expect(colourIndex(10, range)).toBe(255);
    expect(colourIndex(1e9, range)).toBe(255);
    expect(colourIndex(-3, range)).toBe(0);
  });

  it('puts everything in the first entry when the range is empty', () => {
    expect(colourIndex(4, { min: 4, max: 4 })).toBe(0);
  });
});

describe('continuousColours', () => {
  const random = seeded(11);
  const n = 5000;
  const values = Float32Array.from({ length: n }, () =>
    random() < 0.4 ? 0 : random() < 0.02 ? Number.NaN : random() * 8,
  );
  const coords = Float32Array.from({ length: 2 * n }, (_, i) => i);
  const options = {
    map: 'viridis',
    range: null,
    zerosGrey: true,
    opacity: 1,
    dark: false,
  } as const;
  const result = continuousColours(values, coords, options);

  it('orders cells by a permutation whose inverse recovers them', () => {
    const seen = new Uint8Array(n);
    for (const cell of result.order) seen[cell] = (seen[cell] as number) + 1;
    expect(seen.every((count) => count === 1)).toBe(true);
    const inverse = new Uint32Array(n);
    result.order.forEach((cell, k) => (inverse[cell] = k));
    for (let i = 0; i < n; i++) expect(result.order[inverse[i] as number]).toBe(i);
  });

  it('gathers positions through the permutation', () => {
    result.order.forEach((cell, k) => {
      expect(result.positions?.[2 * k]).toBe(coords[2 * cell]);
      expect(result.positions?.[2 * k + 1]).toBe(coords[2 * cell + 1]);
    });
  });

  it('draws missing, then zeros, then values in ascending colour', () => {
    const rank = (v: number) =>
      Number.isNaN(v) ? -2 : v === 0 ? -1 : colourIndex(v, result.range);
    let previous = -Infinity;
    for (const cell of result.order) {
      const r = rank(values[cell] as number);
      expect(r).toBeGreaterThanOrEqual(previous);
      previous = r;
    }
  });

  it('colours each drawn point from its own cell value', () => {
    const lut = LUTS.viridis;
    result.order.forEach((cell, k) => {
      const v = values[cell] as number;
      const rgba = [...result.colours.subarray(4 * k, 4 * k + 4)];
      if (Number.isNaN(v)) expect(rgba).toEqual([...MISSING, 255]);
      else if (v === 0) expect(rgba).toEqual([...zeroColour(false), 255]);
      else {
        const c = colourIndex(v, result.range);
        expect(rgba).toEqual([lut[3 * c], lut[3 * c + 1], lut[3 * c + 2], 255]);
      }
    });
  });

  it('uses the default range unless one is given', () => {
    expect(result.range).toEqual(defaultRange(values));
    const fixed = continuousColours(values, coords, { ...options, range: { min: 1, max: 2 } });
    expect(fixed.range).toEqual({ min: 1, max: 2 });
  });

  it('colours zeros from the map when zeros are not grey', () => {
    const plain = continuousColours(new Float32Array([0, 1]), new Float32Array(4), {
      ...options,
      zerosGrey: false,
    });
    expect([...plain.colours.subarray(0, 3)]).toEqual([...LUTS.viridis.subarray(0, 3)]);
  });

  it('applies opacity to every point', () => {
    const faint = continuousColours(values, coords, { ...options, opacity: 0.5 });
    for (let k = 0; k < n; k++) expect(faint.colours[4 * k + 3]).toBe(128);
  });
});

describe('colour maps', () => {
  it('hold matplotlib end points', () => {
    const ends = (lut: Uint8Array) => [[...lut.subarray(0, 3)], [...lut.subarray(765, 768)]];
    // matplotlib: viridis #440154 to #fde725, magma #000004 to #fcfdbf,
    // cividis #00224e to #fee838.
    expect(ends(LUTS.viridis)).toEqual([
      [0x44, 0x01, 0x54],
      [0xfd, 0xe7, 0x25],
    ]);
    expect(ends(LUTS.magma)).toEqual([
      [0x00, 0x00, 0x04],
      [0xfc, 0xfd, 0xbf],
    ]);
    expect(ends(LUTS.cividis)).toEqual([
      [0x00, 0x22, 0x4e],
      [0xfe, 0xe8, 0x38],
    ]);
  });
});

describe('formatValue', () => {
  it('shows 4 significant digits and names missing values', () => {
    expect(formatValue(3)).toBe('3');
    expect(formatValue(Math.fround(1.234567))).toBe('1.235');
    expect(formatValue(Number.NaN)).toBe('missing');
  });
});
