import { expect, it } from 'vitest';

import { parameterRows } from './parameters';

it('lists every parameter, nested ones by their path', () => {
  const rows = parameterRows({
    sample_column: null,
    mads: 3,
    ribosomal: false,
    resolutions: [0.5, 1],
    groups: [],
    bounds: { counts_min: 500 },
    labels: { '0': 'T cells' },
    overrides: [{ label: 'B', cells: { name: 'mine', cells: 'eJz7' } }],
    polygon: [[[0, 0]]],
  });
  expect(rows).toEqual([
    ['Sample column', 'not set'],
    ['Mads', '3'],
    ['Ribosomal', 'no'],
    ['Resolutions', '0.5, 1'],
    ['Groups', 'none'],
    ['Bounds: counts_min', '500'],
    ['Labels: 0', 'T cells'],
    ['Overrides 1: label', 'B'],
    ['Overrides 1: cells', 'selection “mine”'],
    ['Polygon', '[[[0,0]]]'],
  ]);
});
