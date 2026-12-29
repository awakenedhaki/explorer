import { describe, expect, it } from 'vitest';

import { channelLegend, DEFAULT_DISPLAY } from './channels';
import type { ImageInfo } from './imageTiles';
import { eightBit, stainShown, viewNames, weights } from './stains';

const channel = (name: string, auto: [number, number]) => ({
  name,
  limits: [0, 1],
  auto,
  histogram: [],
});
const image = {
  kind: 'colour',
  channels: [channel('r', [0.2, 0.8]), channel('g', [0.1, 0.7]), channel('b', [0.3, 0.9])],
  scaling: null,
} as unknown as ImageInfo;
const showing = (view: 'stain-1' | 'stain-2' | 'residual') => ({ ...DEFAULT_DISPLAY, view });

describe('weights', () => {
  it('separate each stain, and nothing of the other', () => {
    const [h, e] = [
      [0.65, 0.7, 0.29],
      [0.07, 0.99, 0.11],
    ] as const;
    type Three = readonly [number, number, number];
    const dot = (a: Three, b: Three) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const [first, second, residual] = weights(h, e);
    expect(dot(first, h)).toBeCloseTo(Math.hypot(...h));
    expect(dot(first, e)).toBeCloseTo(0);
    expect(dot(second, e)).toBeCloseTo(Math.hypot(...e));
    expect(dot(second, h)).toBeCloseTo(0);
    expect([dot(residual, h), dot(residual, e)].map((x) => Math.abs(x) < 1e-12)).toEqual([
      true,
      true,
    ]);
  });
});

describe('stainShown', () => {
  it('has the colour of the stain and a range that is not fitted to it', () => {
    expect(stainShown(image, showing('stain-1'))).toMatchObject({
      name: 'Hematoxylin',
      colour: '#393383',
      range: [0, 1],
      gamma: 1,
    });
    expect(stainShown(image, showing('residual'))?.colour).toBe('#000000');
    expect(stainShown(image, { ...showing('stain-2'), type: 'h-dab' })?.name).toBe('DAB');
  });

  it('is null for the original, for fluorescence and for channels', () => {
    expect(stainShown(image, DEFAULT_DISPLAY)).toBeNull();
    expect(stainShown(image, { ...showing('stain-1'), type: 'fluorescence' })).toBeNull();
    expect(stainShown({ ...image, kind: 'channels' }, showing('stain-1'))).toBeNull();
    expect(viewNames('fluorescence')).toBeNull();
  });
});

describe('eightBit', () => {
  it('is what the original draws at 0 and 255, in stored values', () => {
    expect(eightBit(image, 8)).toEqual([0, 0, 0].map(() => [0, 255]));
    const scaled = (scale: number, offset: number) =>
      eightBit({ ...image, scaling: [0, 1, 2].map(() => [scale, offset]) as never }, 16);
    expect(scaled(1 / 65535, 0)[1]).toEqual([0, 65535]);
    // Otherwise over the automatic ranges of the three colours.
    const [low, high] = scaled(0.01, 0.05)[2] ?? [];
    expect(low).toBeCloseTo(5);
    expect(high).toBeCloseTo(85);
  });
});

it('a figure names the stain, and that it was separated', () => {
  const display = { ...showing('stain-1'), stains: { Hematoxylin: { gamma: 2 } } };
  expect(channelLegend(image, display)).toEqual([
    { rgb: [57, 51, 131], label: 'Hematoxylin, separated: density 0 to 1, gamma 2' },
  ]);
  expect(channelLegend(image)).toEqual([]);
});
