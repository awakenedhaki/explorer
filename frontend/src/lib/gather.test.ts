import { describe, expect, it } from 'vitest';

import { continuousColours } from './continuous';
import { gatherSample, reorder } from './gather';

describe('gatherSample', () => {
  const n = 6;
  // Global colours in drawn order: cell order[k] drawn k-th with colour k.
  const order = new Uint32Array([3, 0, 5, 1, 4, 2]);
  const colours = Uint8Array.from({ length: n * 4 }, (_, i) => Math.floor(i / 4) * 10);
  // A sample of cells 5, 2 and 0, stored in that order.
  const indices = new Int32Array([5, 2, 0]);
  const coords = new Float32Array([50, 51, 20, 21, 0, 1]);

  it('keeps the global draw order and each cell its colour', () => {
    const got = gatherSample(colours, order, null, indices, coords);
    // Drawn order among the sample's cells: 0 (k=1), 5 (k=2), 2 (k=5).
    expect([...got.cells]).toEqual([0, 5, 2]);
    expect([...got.positions]).toEqual([0, 1, 50, 51, 20, 21]);
    expect([...got.colours].filter((_, i) => i % 4 === 0)).toEqual([10, 20, 50]);
  });

  it('uses cell order when there is no draw order', () => {
    const got = gatherSample(colours, null, null, indices, coords);
    expect([...got.cells]).toEqual([0, 2, 5]);
    expect([...got.colours].filter((_, i) => i % 4 === 0)).toEqual([0, 20, 50]);
  });

  it('agrees with colouring the sample cells directly', () => {
    const values = new Float32Array([0, 3, 1, 7, 2, 5]);
    const all = continuousColours(values, new Float32Array(2 * n), {
      map: 'magma',
      range: null,
      zerosGrey: true,
      opacity: 1,
      dark: false,
    });
    const got = gatherSample(all.colours, all.order, null, indices, coords);
    const rank = new Uint32Array(n);
    all.order.forEach((cell, k) => (rank[cell] = k));
    got.cells.forEach((cell, k) => {
      const r = rank[cell] as number;
      expect([...got.colours.subarray(4 * k, 4 * k + 4)]).toEqual([
        ...all.colours.subarray(4 * r, 4 * r + 4),
      ]);
    });
  });

  it('gathers visibility with the points', () => {
    const visible = Float32Array.from([1, 0, 1, 1, 0, 1]); // per global drawn position
    const got = gatherSample(colours, order, visible, indices, coords);
    // Cells 0, 5, 2 sit at drawn positions 1, 2, 5.
    expect([...(got.visible ?? [])]).toEqual([0, 1, 1]);
  });

  it('draws a cell listed twice once', () => {
    const got = gatherSample(colours, null, null, new Int32Array([1, 1]), new Float32Array(4));
    expect([...got.cells]).toEqual([1]);
    expect(got.positions.length).toBe(2);
  });
});

describe('reorder', () => {
  it('puts coordinates in drawn order', () => {
    const coords = new Float32Array([0, 1, 2, 3, 4, 5]);
    expect(reorder(coords, new Uint32Array([2, 0, 1]))).toEqual(
      new Float32Array([4, 5, 0, 1, 2, 3]),
    );
  });
});
