import { describe, expect, it } from 'vitest';

import { choosePoints, viewBounds, type LodSource } from './lod';

const N = 1000;
const everything = { minX: -1, maxX: 101, minY: -1, maxY: 11 };

/** 1,000 cells on a 100 x 10 grid; colours name the cell. */
function source(changes: Partial<LodSource> = {}): LodSource {
  const cells = Uint32Array.from({ length: N }, (_, i) => i);
  return {
    positions: Float32Array.from({ length: 2 * N }, (_, i) =>
      i % 2 ? Math.floor((i >> 1) / 100) : (i >> 1) % 100,
    ),
    colours: new Uint8Array(cells.slice().buffer),
    visible: null,
    cells: null,
    // 7 and 1,000 share no factor, so this visits every cell once.
    lodOrder: cells.map((i) => (i * 7) % N),
    ...changes,
  };
}
const named = (colours: Uint8Array) => [...new Uint32Array(colours.buffer)];

describe('choosePoints', () => {
  it('samples the first cells of the random order when zoomed out', () => {
    const drawn = choosePoints(source(), everything, 300);
    expect(drawn.mode).toBe('sample');
    expect(drawn.total).toBe(N);
    const expected = Array.from({ length: 300 }, (_, i) => (i * 7) % N).sort((a, b) => a - b);
    expect([...drawn.cells]).toEqual(expected);
    expect(named(drawn.colours)).toEqual(expected);
    drawn.cells.forEach((cell, k) => expect(drawn.positions[2 * k]).toBe(cell % 100));
  });

  it('draws every cell in view once they fit the budget', () => {
    const view = { minX: 40, maxX: 49, minY: 0, maxY: 9 };
    const drawn = choosePoints(source(), view, 300);
    expect(drawn.mode).toBe('view');
    const cells = new Set(drawn.cells);
    for (let i = 0; i < N; i++) if (i % 100 >= 40 && i % 100 <= 49) expect(cells.has(i)).toBe(true);
    expect(cells.size).toBeLessThanOrEqual(300);
    // The margin does not fit a budget of exactly the cells in view.
    expect(choosePoints(source(), view, 100).cells).toHaveLength(100);
    expect(choosePoints(source(), view, 99).mode).toBe('sample');
  });

  it('keeps the draw order, so high values stay on top', () => {
    const cells = Uint32Array.from({ length: N }, (_, i) => N - 1 - i);
    const drawn = choosePoints(source({ cells }), everything, 300);
    expect([...drawn.cells]).toEqual([...drawn.cells].sort((a, b) => b - a));
  });

  it('spends the budget on visible cells only', () => {
    const visible = Float32Array.from({ length: N }, (_, i) => (i % 2 ? 1 : 0));
    const drawn = choosePoints(source({ visible }), everything, 300);
    expect(drawn.total).toBe(500);
    expect(drawn.cells).toHaveLength(300);
    expect([...drawn.cells].every((cell) => cell % 2)).toBe(true);
  });

  it('handles a sample that holds some of the cells', () => {
    const half = source();
    const drawn = choosePoints(
      {
        ...half,
        positions: half.positions.slice(0, N),
        colours: half.colours.slice(0, 2 * N),
        cells: Uint32Array.from({ length: N / 2 }, (_, i) => 2 * i),
      },
      everything,
      100,
    );
    expect(drawn.cells).toHaveLength(100);
    expect([...drawn.cells].every((cell) => cell % 2 === 0)).toBe(true);
  });
});

it('viewBounds is what an orthographic camera shows', () => {
  expect(viewBounds({ target: [10, 20, 0], zoom: 1 }, { width: 100, height: 40 })).toEqual({
    minX: -15,
    maxX: 35,
    minY: 10,
    maxY: 30,
  });
});
