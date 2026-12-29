import { describe, expect, it } from 'vitest';

import {
  channelLegend,
  channelStyles,
  DEFAULT_DISPLAY,
  isMixed,
  MAX_CHANNELS,
  purposes,
} from './channels';
import type { ImageInfo } from './imageTiles';

const channel = (name: string, auto: [number, number]) => ({
  name,
  auto,
  limits: [0, 4000] as [number, number],
  histogram: [],
});

const image: ImageInfo = {
  sample: 's1',
  source: 'stains',
  tile_size: 256,
  levels: [],
  to_sample: [],
  kind: 'channels',
  channels: [channel('DAPI', [10, 900]), channel('18S', [0, 0]), channel('SMA', [5, 50])],
  scaling: null,
  cutoffs: null,
};

const changed = (channels: (typeof DEFAULT_DISPLAY)['channels']) => ({
  ...DEFAULT_DISPLAY,
  channels,
});

describe('channelStyles', () => {
  it('shows the first channel in grey, over its automatic range', () => {
    expect(channelStyles(image)).toEqual([
      { channel: 0, colour: [1, 1, 1], range: [10, 900], gamma: 1 },
    ]);
  });

  it('takes the settings of each channel, and keeps the order of the image', () => {
    const display = changed({
      SMA: { visible: true, colour: '#0080FF', gamma: 0.5 },
      DAPI: { range: [100, 200] },
    });
    expect(channelStyles(image, display)).toEqual([
      { channel: 0, colour: [1, 1, 1], range: [100, 200], gamma: 1 },
      { channel: 2, colour: [0, 128 / 255, 1], range: [5, 50], gamma: 0.5 },
    ]);
    expect(channelStyles(image, changed({ DAPI: { visible: false } }))).toEqual([]);
  });

  it('uses the limits when the automatic range has no width', () => {
    const shown = channelStyles(
      image,
      changed({ DAPI: { visible: false }, '18S': { visible: true } }),
    );
    expect(shown[0]?.range).toEqual([0, 4000]);
  });

  it('converts ranges to stored values', () => {
    const scaled: ImageInfo = { ...image, scaling: [[0.5, 10], [1, 0], [1, 0]] }; // prettier-ignore
    expect(channelStyles(scaled)[0]?.range).toEqual([0, 1780]);
  });

  it('draws at most eight channels', () => {
    const names = Array.from({ length: 12 }, (_, k) => `c${k}`);
    const many = { ...image, channels: names.map((name) => channel(name, [0, 1])) };
    const display = changed(Object.fromEntries(names.map((name) => [name, { visible: true }])));
    expect(channelStyles(many, display)).toHaveLength(MAX_CHANNELS);
  });

  it('shows one channel alone in grey, hidden or not, with its own range', () => {
    const settings = { SMA: { colour: '#0080FF', gamma: 2 } };
    expect(channelStyles(image, { ...changed(settings), solo: 'SMA' })).toEqual([
      { channel: 2, colour: [1, 1, 1], range: [5, 50], gamma: 2 },
    ]);
    // Another sample's image can lack it.
    expect(channelStyles(image, { ...changed({}), solo: 'CD3' })).toHaveLength(1);
  });

  it('shares automatic ranges, but not over a range that was set', () => {
    const shared = { DAPI: [2, 1500], SMA: [1, 90] } as const;
    const settings = { SMA: { visible: true, range: [7, 8] as const } };
    const shown = channelStyles(image, { ...changed(settings), shared });
    expect(shown.map(({ range }) => range)).toEqual([
      [2, 1500],
      [7, 8],
    ]);
  });
});

describe('purposes', () => {
  const stains = ['DAPI', 'ATP1A1/CD45/E-Cadherin', '18S', 'alphaSMA/Vimentin'];

  it("names Xenium's four stains, in any order of their markers", () => {
    const labels = ['Nuclear', 'Boundary', 'Interior RNA', 'Interior protein'];
    expect(purposes(stains)).toEqual(labels);
    expect(purposes(['DAPI', 'ATP1A1/E-cadherin/CD45', ...stains.slice(2)])).toEqual(labels);
  });

  it('leaves the names of other images alone', () => {
    expect(purposes(['DAPI', 'CD3'])).toEqual([null, null]);
  });

  it('tells names of several markers', () => {
    expect(stains.map(isMixed)).toEqual([false, true, false, true]);
  });
});

describe('channelLegend', () => {
  it('lists what is drawn, with the values of the source', () => {
    const settings = { SMA: { visible: true, colour: '#0080FF', range: [0.5, 1234.5], gamma: 2 } };
    const legend = channelLegend(image, changed(settings as never));
    expect(legend.at(-1)).toEqual({ rgb: [0, 128, 255], label: 'SMA: 0.5 to 1,234.5, gamma 2' });
    expect(legend).toHaveLength(2);
    expect(channelLegend(image, { ...DEFAULT_DISPLAY, solo: 'SMA' })).toHaveLength(1);
    expect(channelLegend({ ...image, kind: 'colour' })).toEqual([]);
  });
});
