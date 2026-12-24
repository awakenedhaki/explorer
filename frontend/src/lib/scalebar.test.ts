import { describe, expect, it } from 'vitest';

import { niceLength, scaleBar } from './scalebar';

describe('niceLength', () => {
  it('rounds down to 1, 2 or 5 times a power of ten', () => {
    expect(niceLength(1)).toBe(1);
    expect(niceLength(1.9)).toBe(1);
    expect(niceLength(3.2)).toBe(2);
    expect(niceLength(740)).toBe(500);
    expect(niceLength(0.07)).toBeCloseTo(0.05);
  });
});

describe('scaleBar', () => {
  it('measures micrometres when the units are known', () => {
    // zoom 0: 1 unit = 1 pixel; 2 µm per unit, so 120 px = 240 µm -> 200 µm.
    expect(scaleBar(0, 2)).toEqual({ pixels: 100, label: '200 µm' });
  });

  it('labels coordinate units when the units are unknown', () => {
    // zoom 1: 1 unit = 2 pixels; 120 px = 60 units -> 50 units = 100 px.
    expect(scaleBar(1, null)).toEqual({ pixels: 100, label: '50 units' });
  });

  it('is never longer than asked', () => {
    for (const zoom of [-6, -2.3, 0, 1.7, 5]) {
      const { pixels } = scaleBar(zoom, 0.5);
      expect(pixels).toBeLessThanOrEqual(120);
      expect(pixels).toBeGreaterThan(120 / 5);
    }
  });
});
