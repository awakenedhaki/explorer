import { describe, expect, it } from 'vitest';

import {
  boxPolygon,
  combine,
  fromMask,
  keepVisible,
  MAX_LASSO_VERTICES,
  modeFrom,
  rdp,
  simplifyLasso,
  toMask,
  type Point,
} from './selection';

const mask = (bits: string) => Uint8Array.from(bits, (b) => Number(b));
const bits = (m: Uint8Array) => [...m].join('');

describe('masks', () => {
  it('round-trips indices', () => {
    expect([...fromMask(toMask([4, 1, 2], 6))]).toEqual([1, 2, 4]);
    expect(fromMask(new Uint8Array(3)).length).toBe(0);
  });

  it('combines in every mode', () => {
    const current = mask('1100');
    const incoming = mask('1010');
    expect(bits(combine(current, incoming, 'new'))).toBe('1010');
    expect(bits(combine(current, incoming, 'add'))).toBe('1110');
    expect(bits(combine(current, incoming, 'subtract'))).toBe('0100');
    expect(bits(combine(current, incoming, 'intersect'))).toBe('1000');
  });

  it('treats no current selection as empty', () => {
    const incoming = mask('1010');
    expect(bits(combine(null, incoming, 'add'))).toBe('1010');
    expect(bits(combine(null, incoming, 'subtract'))).toBe('0000');
    expect(bits(combine(null, incoming, 'intersect'))).toBe('0000');
  });

  it('drops hidden cells', () => {
    expect(bits(keepVisible(mask('1111'), mask('0110')))).toBe('0110');
    expect(bits(keepVisible(mask('1010'), null))).toBe('1010');
  });
});

describe('modeFrom', () => {
  it('lets modifier keys override the toolbar', () => {
    expect(modeFrom('new', false, false)).toBe('new');
    expect(modeFrom('new', true, false)).toBe('add');
    expect(modeFrom('add', false, true)).toBe('subtract');
    expect(modeFrom('new', true, true)).toBe('intersect');
  });
});

describe('path simplification', () => {
  it('drops points within tolerance and keeps corners', () => {
    const path: Point[] = [
      [0, 0],
      [5, 0.4],
      [10, 0],
      [10, 5],
      [10.3, 10],
    ];
    expect(rdp(path, 1)).toEqual([
      [0, 0],
      [10, 0],
      [10.3, 10],
    ]);
  });

  it('keeps every point beyond tolerance', () => {
    const zigzag: Point[] = Array.from({ length: 20 }, (_, i) => [i, i % 2 === 0 ? 0 : 3]);
    expect(rdp(zigzag, 1)).toHaveLength(20);
  });

  it('caps a long lasso at the vertex limit and stays within its tolerance', () => {
    const circle: Point[] = Array.from({ length: 5000 }, (_, i) => {
      const a = (2 * Math.PI * i) / 5000;
      return [500 * Math.cos(a) + Math.sin(i), 500 * Math.sin(a)];
    });
    const simple = simplifyLasso(circle);
    expect(simple.length).toBeLessThanOrEqual(MAX_LASSO_VERTICES);
    expect(simple[0]).toEqual(circle[0]);
  });

  it('leaves short paths alone', () => {
    expect(
      simplifyLasso([
        [0, 0],
        [1, 1],
      ]),
    ).toEqual([
      [0, 0],
      [1, 1],
    ]);
  });
});

describe('boxPolygon', () => {
  it('lists four corners in order', () => {
    expect(boxPolygon([0, 0], [2, 3])).toEqual([
      [0, 0],
      [2, 0],
      [2, 3],
      [0, 3],
    ]);
  });
});
