import { describe, expect, it } from 'vitest';

import {
  DISTINCT,
  MISSING,
  OKABE_ITO,
  UNCOLOURED,
  categoricalColours,
  categoryColour,
  coloursRepeat,
} from './palettes';

describe('categoryColour', () => {
  it('starts with the 8 Okabe–Ito colours', () => {
    expect(OKABE_ITO.map((_, i) => categoryColour(i))).toEqual(OKABE_ITO);
    expect(categoryColour(0)).toEqual([0xe6, 0x9f, 0x00]);
    expect(categoryColour(7)).toEqual([0, 0, 0]);
  });

  it('has 24 distinct colours, then repeats', () => {
    const colours = Array.from({ length: DISTINCT }, (_, i) => categoryColour(i).join());
    expect(new Set(colours).size).toBe(24);
    expect(categoryColour(24)).toEqual(categoryColour(0));
    expect(categoryColour(31)).toEqual(categoryColour(7));
    expect(coloursRepeat(24)).toBe(false);
    expect(coloursRepeat(25)).toBe(true);
  });

  it('greys missing values and keeps grey out of the palette', () => {
    expect(categoryColour(-1)).toEqual(MISSING);
    for (let i = 0; i < DISTINCT; i++) expect(categoryColour(i)).not.toEqual(MISSING);
  });

  it('draws black as white on the dark theme', () => {
    expect(categoryColour(7, true)).toEqual([255, 255, 255]);
    expect(categoryColour(0, true)).toEqual(categoryColour(0));
  });
});

describe('categoricalColours', () => {
  const codes = new Int32Array([0, 1, -1, 1, 25]);

  it('maps each cell to its category colour and the opacity', () => {
    const rgba = categoricalColours(codes, 5, { opacity: 0.5, dark: false });
    expect(Array.from(rgba.subarray(0, 4))).toEqual([...categoryColour(0), 128]);
    expect(Array.from(rgba.subarray(4, 8))).toEqual([...categoryColour(1), 128]);
    expect(Array.from(rgba.subarray(8, 12))).toEqual([...MISSING, 128]);
    expect(Array.from(rgba.subarray(16, 20))).toEqual([...categoryColour(1), 128]);
  });

  it('makes hidden categories transparent', () => {
    const rgba = categoricalColours(codes, 5, { opacity: 1, dark: false, hidden: [false, true] });
    expect(rgba[3]).toBe(255);
    expect(rgba[7]).toBe(0);
    expect(rgba[15]).toBe(0);
  });

  it('colours every cell alike when nothing is chosen', () => {
    const rgba = categoricalColours(null, 2, { opacity: 1, dark: true });
    expect(Array.from(rgba)).toEqual([...UNCOLOURED, 255, ...UNCOLOURED, 255]);
  });
});
