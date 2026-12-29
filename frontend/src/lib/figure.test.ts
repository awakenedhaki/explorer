import { describe, expect, it } from 'vitest';

import { figureSvg, layout, MARGIN, TITLE_HEIGHT, type Figure } from './figure';

const figure: Figure = {
  title: 'a.h5ad: <X_umap> & "more"',
  width: 400,
  height: 300,
  heading: 'cluster',
  entries: [
    { rgb: [230, 159, 0], label: 'c1 (1,200)' },
    { rgb: [86, 180, 233], label: 'c2 (3)' },
  ],
  colourBar: null,
  scaleBar: null,
  dark: false,
};

function parse(svg: string): SVGSVGElement {
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(document.querySelector('parsererror')).toBeNull();
  return document.documentElement as unknown as SVGSVGElement;
}
const texts = (svg: SVGSVGElement) => [...svg.querySelectorAll('text')].map((t) => t.textContent);

describe('figureSvg', () => {
  it('embeds the points once, with the title and legend as text', () => {
    const svg = parse(figureSvg(figure, 'data:image/png;base64,AA=='));
    const images = svg.querySelectorAll('image');
    expect(images).toHaveLength(1);
    expect(images[0]?.getAttribute('width')).toBe('400');
    expect(texts(svg)).toEqual([figure.title, 'cluster', 'c1 (1,200)', 'c2 (3)']);
    expect(svg.querySelector('circle')?.getAttribute('fill')).toBe('rgb(230,159,0)');
  });

  it('draws a colour bar and a scale bar', () => {
    const svg = parse(
      figureSvg(
        {
          ...figure,
          entries: [],
          colourBar: { stops: ['rgb(0,0,0)', 'rgb(9,9,9)'], min: '0', max: '≥ 3' },
          scaleBar: { pixels: 100, label: '500 µm' },
        },
        null,
        2,
      ),
    );
    expect(svg.querySelectorAll('image')).toHaveLength(0);
    expect(svg.querySelectorAll('stop')).toHaveLength(2);
    expect(texts(svg)).toEqual([figure.title, 'cluster', '0', '≥ 3', '500 µm']);
    expect(svg.querySelector('rect[width="100"]')).not.toBeNull();
    const [, , width = 0, height] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
    expect(Number(svg.getAttribute('width'))).toBe(2 * width);
    expect(height).toBe(TITLE_HEIGHT + 300 + MARGIN);
  });

  it('names the image and its channels above the cells', () => {
    const channel = 'DAPI: 0 to 9, gamma 1';
    const image = {
      heading: 'Image: stains',
      entries: [{ rgb: [255, 255, 255] as const, label: channel }],
    };
    const both = { ...figure, image };
    const svg = parse(figureSvg(both, null));
    const cells = ['cluster', 'c1 (1,200)', 'c2 (3)'];
    expect(texts(svg)).toEqual([figure.title, image.heading, channel, ...cells]);
    const heights = [...svg.querySelectorAll('text')]
      .slice(1)
      .map((t) => Number(t.getAttribute('y')));
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    // Also when nothing colours the cells, and in a view that is too low for it.
    const low = { ...both, heading: '', entries: [], height: 20 };
    expect(texts(parse(figureSvg(low, null)))).toEqual([figure.title, image.heading, channel]);
    expect(layout(low).height).toBeGreaterThan(TITLE_HEIGHT + 60);
  });

  it('wraps a long legend into columns instead of cutting it', () => {
    const entries = Array.from({ length: 100 }, (_, i) => ({
      rgb: [0, 0, 0] as const,
      label: `c${i}`,
    }));
    const long = { ...figure, entries };
    const { width, height } = layout(long);
    expect(height).toBe(layout(figure).height);
    for (const circle of parse(figureSvg(long, null)).querySelectorAll('circle')) {
      expect(Number(circle.getAttribute('cx'))).toBeLessThan(width);
      expect(Number(circle.getAttribute('cy'))).toBeLessThan(height);
    }
  });
});
