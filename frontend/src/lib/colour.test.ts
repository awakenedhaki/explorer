import { describe, expect, it } from 'vitest';

import { difference, fromHsv, parseHex, toHsv } from './colour';

describe('parseHex', () => {
  it('takes six digits or three, with or without #', () => {
    expect(['#0080FF', '0080ff', '08F', ' #08f '].map(parseHex)).toEqual([
      '#0080FF',
      '#0080FF',
      '#0088FF',
      '#0088FF',
    ]);
  });

  it('refuses anything else', () => {
    const wrong = ['', '#', 'blue', '#12345', '#1234567', '#GG0000', '##0080FF'];
    expect(wrong.map(parseHex)).toEqual(wrong.map(() => null));
  });
});

describe('the wheel', () => {
  it('has the pure hues where they belong', () => {
    const hues = ['#FF0000', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#FF00FF'];
    expect(hues.map((hex) => toHsv(hex).h)).toEqual([0, 60, 120, 180, 240, 300]);
    expect(toHsv('#FFFFFF')).toEqual({ h: 0, s: 0, v: 1 });
    expect(toHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 });
    expect(fromHsv({ h: 210, s: 0.5, v: 1 })).toBe('#80BFFF');
  });

  it('leads back to the same hex code', () => {
    for (let n = 0; n < 0xffffff; n += 40_503) {
      const hex = `#${n.toString(16).padStart(6, '0').toUpperCase()}`;
      expect(fromHsv(toHsv(hex))).toBe(hex);
    }
  });
});

describe('difference', () => {
  // From scikit-image 0.26: rgb2lab and deltaE_ciede2000, after the matrices of Machado 2009.
  it.each([
    ['#0080FF', '#FF7F00', 55.501],
    ['#FF00FF', '#00FF00', 61.7426],
    ['#0060FF', '#FFFFFF', 39.4025],
    ['#00FFFF', '#FFFF00', 31.0267],
    ['#00FF00', '#FF0000', 19.4086],
    ['#123456', '#654321', 33.5997],
    ['#808080', '#7F8081', 0.6279],
    ['#FF0000', '#0000FF', 52.8814],
  ])('of %s and %s agrees with scikit-image', (a, b, expected) => {
    expect(difference(a, b)).toBeCloseTo(expected, 2);
    expect(difference(b, a)).toBeCloseTo(expected, 2);
    expect(difference(a, a)).toBe(0);
  });
});
