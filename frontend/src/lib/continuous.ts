/**
 * Colouring by a continuous value: a gene's expression or a numeric column.
 *
 * Values map linearly onto a 256-entry colour map between a minimum and a
 * maximum; values beyond either end take the end colour. Points are drawn in
 * ascending order of colour, so high values are not hidden under low ones.
 * Missing values (NaN) are grey, and so are zeros when asked.
 */
import { LUTS, type ColourMap } from './colourmaps';
import { MISSING, type Rgb } from './palettes';

export interface Range {
  min: number;
  max: number;
}

export interface ContinuousOptions {
  map: ColourMap;
  /** The colour range; the minimum to the 99th percentile when null. */
  range: Range | null;
  zerosGrey: boolean;
  opacity: number;
  dark: boolean;
}

export interface ContinuousColours {
  /** Cell drawn in position `k` is `order[k]`. */
  order: Uint32Array;
  /** RGBA in drawn order, 4 bytes per cell. */
  colours: Uint8Array;
  /** x, y in drawn order; null without coordinates. */
  positions: Float32Array | null;
  /** The range used, so the legend can show it. */
  range: Range;
}

/** Carbon grey 30 on light backgrounds, grey 70 on dark: zeros recede. */
export function zeroColour(dark: boolean): Rgb {
  return dark ? [0x52, 0x52, 0x52] : [0xc6, 0xc6, 0xc6];
}

/**
 * The `q`th percentile, 0 to 100, of the values that are not NaN, with
 * linear interpolation between order statistics (numpy's default).
 *
 * Runs in linear expected time with quickselect on a copy.
 *
 * Returns NaN when every value is NaN.
 */
export function percentile(values: ArrayLike<number>, q: number): number {
  const finite = new Float64Array(values.length);
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] as number;
    if (!Number.isNaN(v)) finite[n++] = v;
  }
  if (n === 0) return Number.NaN;
  const data = finite.subarray(0, n);
  const position = (Math.min(100, Math.max(0, q)) / 100) * (n - 1);
  const below = Math.floor(position);
  const lower = select(data, below);
  if (below === n - 1) return lower;
  // After selection, everything right of `below` is at least `lower`.
  let upper = Infinity;
  for (let i = below + 1; i < n; i++) upper = Math.min(upper, data[i] as number);
  return lower + (position - below) * (upper - lower);
}

/** Rearrange `data` so `data[k]` is the kth smallest; Hoare's quickselect. */
function select(data: Float64Array, k: number): number {
  let left = 0;
  let right = data.length - 1;
  while (left < right) {
    const pivot = data[(left + right) >> 1] as number;
    let i = left;
    let j = right;
    while (i <= j) {
      while ((data[i] as number) < pivot) i++;
      while ((data[j] as number) > pivot) j--;
      if (i <= j) {
        const t = data[i] as number;
        data[i] = data[j] as number;
        data[j] = t;
        i++;
        j--;
      }
    }
    if (k <= j) right = j;
    else if (k >= i) left = i;
    else break;
  }
  return data[k] as number;
}

/**
 * The default range: the smallest value to the 99th percentile. When the
 * 99th percentile is no larger than the minimum (a gene detected in under
 * 1% of cells), the maximum is used instead.
 */
export function defaultRange(values: ArrayLike<number>): Range {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] as number;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === Infinity) return { min: 0, max: 1 };
  const p99 = percentile(values, 99);
  return { min, max: p99 > min ? p99 : max };
}

/** The colour map entry, 0 to 255, for `value`; ends clamp. */
export function colourIndex(value: number, { min, max }: Range): number {
  if (!(max > min)) return 0;
  const t = (value - min) / (max - min);
  return Math.min(255, Math.max(0, Math.floor(t * 256)));
}

// Draw-order buckets: missing, then grey zeros, then the 256 colours.
const MISSING_BUCKET = 0;
const ZERO_BUCKET = 1;
const FIRST_COLOUR = 2;

/**
 * Colour `values`, and order cells so higher colours are drawn later.
 *
 * Sorting is a counting sort on the 258 buckets above, so it is linear in
 * the number of cells, and stable: cells in one bucket keep their order.
 * Cells in one bucket share a colour, so their relative order cannot be
 * seen.
 */
export function continuousColours(
  values: Float32Array,
  coords: Float32Array | null,
  { map, range, zerosGrey, opacity, dark }: ContinuousOptions,
): ContinuousColours {
  const n = values.length;
  const used = range ?? defaultRange(values);
  const bucket = new Uint16Array(n);
  const sizes = new Uint32Array(FIRST_COLOUR + 256 + 1);
  for (let i = 0; i < n; i++) {
    const v = values[i] as number;
    const b = Number.isNaN(v)
      ? MISSING_BUCKET
      : zerosGrey && v === 0
        ? ZERO_BUCKET
        : FIRST_COLOUR + colourIndex(v, used);
    bucket[i] = b;
    sizes[b + 1] = (sizes[b + 1] as number) + 1;
  }
  for (let b = 1; b < sizes.length; b++) sizes[b] = (sizes[b] as number) + (sizes[b - 1] as number);

  const lut = LUTS[map];
  const palette = new Uint8Array((FIRST_COLOUR + 256) * 4);
  const alpha = Math.round(Math.min(1, Math.max(0, opacity)) * 255);
  palette.set([...MISSING, alpha], MISSING_BUCKET * 4);
  palette.set([...zeroColour(dark), alpha], ZERO_BUCKET * 4);
  for (let c = 0; c < 256; c++) {
    palette.set(lut.subarray(3 * c, 3 * c + 3), (FIRST_COLOUR + c) * 4);
    palette[(FIRST_COLOUR + c) * 4 + 3] = alpha;
  }

  const order = new Uint32Array(n);
  const colours = new Uint8Array(n * 4);
  const positions = coords && new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const b = bucket[i] as number;
    const k = sizes[b] as number;
    sizes[b] = k + 1;
    order[k] = i;
    colours.set(palette.subarray(b * 4, b * 4 + 4), k * 4);
    if (positions === null || coords === null) continue;
    positions[2 * k] = coords[2 * i] as number;
    positions[2 * k + 1] = coords[2 * i + 1] as number;
  }
  return { order, colours, positions, range: used };
}

/** A value as the tooltip shows it: 4 significant digits, or "missing". */
export function formatValue(value: number): string {
  if (Number.isNaN(value)) return 'missing';
  return String(Number(value.toPrecision(4)));
}

/** Counts of cells beyond the range, at zero and missing, for the legend. */
export function tallies(values: Float32Array | null, max: number | undefined) {
  let above = 0;
  let zeros = 0;
  let missing = 0;
  if (values === null || max === undefined) return { above, zeros, missing };
  for (const v of values) {
    if (Number.isNaN(v)) missing++;
    else if (v === 0) zeros++;
    else if (v > max) above++;
  }
  return { above, zeros, missing };
}
