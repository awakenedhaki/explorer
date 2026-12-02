import { describe, expect, it } from 'vitest';

import { highlight } from './highlight';
import { DIMMED_ALPHA } from './selection';

const DIM = Math.round(DIMMED_ALPHA * 255);

describe('highlight', () => {
  const colours = () => new Uint8Array(4 * 4).fill(200);
  const alphas = (c: Uint8Array) => [...c].filter((_, i) => i % 4 === 3);

  it('dims unselected cells, following the draw order', () => {
    const c = colours();
    // Drawn point k shows cell order[k]; cells 0 and 3 are selected.
    const visible = highlight(c, new Uint32Array([3, 1, 0, 2]), {
      codes: null,
      hidden: [],
      selected: Uint8Array.from([1, 0, 0, 1]),
    });
    expect(alphas(c)).toEqual([200, DIM, 200, DIM]);
    expect(visible).toBeNull();
  });

  it('never brightens an already faint point', () => {
    const c = new Uint8Array(4).fill(10);
    highlight(c, null, { codes: null, hidden: [], selected: Uint8Array.from([0]) });
    expect(c[3]).toBe(10);
  });

  it('filters hidden categories without changing colours', () => {
    const c = colours();
    const visible = highlight(c, null, {
      codes: Int32Array.from([0, 1, -1, 1]),
      hidden: [false, true],
      selected: null,
    });
    expect([...(visible ?? [])]).toEqual([1, 0, 1, 0]);
    expect(alphas(c)).toEqual([200, 200, 200, 200]);
  });
});
