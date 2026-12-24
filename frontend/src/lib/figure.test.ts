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
