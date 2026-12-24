// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { decodeCells, encodeCells } from './bitmask';

describe('bitmask', () => {
  it('reads what the backend writes', async () => {
    // tessellum.session.encode_mask(np.array([0, 9, 12, 20]), 21)
    expect([...(await decodeCells('eJxr8OAAAAIbANE=', 21))]).toEqual([0, 9, 12, 20]);
  });

  it.each([1, 8, 21, 1000])('round-trips sets of %i cells', async (n) => {
    const all = Uint32Array.from({ length: n }, (_, i) => i);
    for (const cells of [all, all.filter((i) => i % 3 === 0), new Uint32Array(0)]) {
      expect(await decodeCells(await encodeCells(cells, n), n)).toEqual(cells);
    }
  });

  it('refuses a set for another number of cells', async () => {
    await expect(decodeCells(await encodeCells(new Uint32Array(0), 80), 21)).rejects.toThrow(
      'not a set of 21 cells',
    );
  });
});
