/**
 * Categorical colours.
 *
 * The first 8 are Okabe and Ito's colour-blind-safe set. Categories 9 to 24
 * take Paul Tol's muted and light schemes. Beyond 24 the list repeats, and
 * the legend says so. Missing values (code -1) are grey.
 *
 * Okabe–Ito's eighth colour is black, which vanishes on the dark theme's
 * background, so dark mode draws it white.
 */

export type Rgb = readonly [number, number, number];

function hex(value: string): Rgb {
  const n = Number.parseInt(value.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const OKABE_ITO: readonly Rgb[] = [
  '#E69F00', // orange
  '#56B4E9', // sky blue
  '#009E73', // bluish green
  '#F0E442', // yellow
  '#0072B2', // blue
  '#D55E00', // vermillion
  '#CC79A7', // reddish purple
  '#000000', // black
].map(hex);

export const EXTENDED: readonly Rgb[] = [
  '#CC6677',
  '#332288',
  '#DDCC77',
  '#117733',
  '#88CCEE',
  '#882255',
  '#44AA99',
  '#999933',
  '#AA4499',
  '#77AADD',
  '#EE8866',
  '#EEDD88',
  '#FFAABB',
  '#99DDFF',
  '#44BB99',
  '#BBCC33',
].map(hex);

export const PALETTE: readonly Rgb[] = [...OKABE_ITO, ...EXTENDED];
export const DISTINCT = PALETTE.length; // 24
export const MISSING: Rgb = hex('#A8A8A8');
export const UNCOLOURED: Rgb = hex('#4589FF'); // Carbon blue 50, when nothing is chosen
const WHITE: Rgb = [255, 255, 255];

/** The colour of category `code`; grey for -1. */
export function categoryColour(code: number, dark = false): Rgb {
  if (code < 0) return MISSING;
  const colour = PALETTE[code % DISTINCT] as Rgb;
  return dark && code % DISTINCT === 7 ? WHITE : colour;
}

/** Whether colours repeat, so the legend must warn. */
export function coloursRepeat(nCategories: number): boolean {
  return nCategories > DISTINCT;
}

export interface ColourOptions {
  /** Categories drawn fully transparent, indexed by code. */
  hidden?: readonly boolean[];
  /** Opacity of visible points, 0 to 1. */
  opacity: number;
  dark: boolean;
}

/** An RGBA buffer, 4 bytes per cell; `codes` null colours every cell alike. */
export function categoricalColours(
  codes: Int32Array | null,
  n: number,
  { hidden = [], opacity, dark }: ColourOptions,
): Uint8Array {
  const out = new Uint8Array(n * 4);
  const alpha = Math.round(Math.min(1, Math.max(0, opacity)) * 255);
  if (codes === null) {
    for (let i = 0; i < n; i++) out.set([...UNCOLOURED, alpha], i * 4);
    return out;
  }
  // One lookup row per distinct code seen, so the loop does no palette work.
  const table = new Map<number, Uint8Array>();
  for (let i = 0; i < n; i++) {
    const code = codes[i] as number;
    let rgba = table.get(code);
    if (rgba === undefined) {
      rgba = new Uint8Array([...categoryColour(code, dark), hidden[code] ? 0 : alpha]);
      table.set(code, rgba);
    }
    out.set(rgba, i * 4);
  }
  return out;
}
