/**
 * Stain separation of colour images, for looking at and not for measuring.
 *
 * `backend/src/tessellum/data/stains.py` is the reference for the arithmetic.
 */
import type { ChannelDisplay, ChannelStyle, ImageDisplay } from './channels';
import { hexOf, rgbOf } from './colour';
import type { LegendEntry } from './figure';
import type { ImageInfo } from './imageTiles';

export type Vector = readonly [number, number, number];

/** Optical density in red, green and blue, from Ruifrok and Johnston (2001). */
const KNOWN: Readonly<Record<string, Vector>> = {
  Hematoxylin: [0.65, 0.7, 0.29],
  Eosin: [0.07, 0.99, 0.11],
  DAB: [0.27, 0.57, 0.78],
};

/** What a colour image can be, with its stains; `other` has those the user names. */
export const IMAGE_TYPES = {
  'h&e': { label: 'H&E', stains: ['Hematoxylin', 'Eosin'] },
  'h-dab': { label: 'H-DAB', stains: ['Hematoxylin', 'DAB'] },
  other: { label: 'Other brightfield', stains: [] },
  fluorescence: { label: 'Fluorescence', stains: [] },
} as const;
export type ImageType = keyof typeof IMAGE_TYPES;
export type StainView = 'original' | 'stain-1' | 'stain-2' | 'stain-3' | 'residual';

/** More stains than this cannot be told apart by three colours. */
export const MAX_STAINS = 3;
export const WHITE: Vector = [255, 255, 255];

/** The settings of a stain that were changed; null for the default. */
export interface StainDisplay {
  colour: string | null;
  range: ChannelDisplay['range'];
  gamma: number;
  /** Its optical density in red, green and blue, of any length. */
  vector: Vector | null;
}

/**
 * In optical density, and the same for every stain and image. A range fitted
 * to each would make a slide with hardly any DAB look positive.
 */
const RANGE = [0, 1] as const;

const unit = (v: Vector): Vector => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const degrees = (sine: number) => (Math.asin(Math.min(1, Math.abs(sine))) * 180) / Math.PI;

/**
 * How far the most similar stain is from the others, in degrees: from the
 * other one, or of three, from any mix of the other two.
 */
export function separation(vectors: readonly Vector[]): number {
  const [a, b, c] = vectors.map(unit);
  if (!a || !b) return 90;
  if (!c) return degrees(Math.hypot(...cross(a, b)));
  const size = dot(a, cross(b, c));
  const from = (one: Vector, other: Vector) => degrees(size / Math.hypot(...cross(one, other)));
  return Math.min(from(a, b), from(b, c), from(c, a)) || 0; // NaN if two are the same
}

/** Below this, in degrees, the amounts of two stains are unstable. */
export const LEAST_SEPARATION = 15;
/** Below this, the stains cannot be separated at all. */
const NONE = 1;

/**
 * By stain, and then the residual if there are two: the shares of red, green
 * and blue density in its amount. Null if they cannot be separated.
 */
export function weights(vectors: readonly Vector[]): [Vector, Vector, Vector] | null {
  const [a, b, third] = vectors.map(unit);
  if (!a || !b || separation(vectors) < NONE) return null;
  const c = third ?? unit(cross(a, b));
  // The columns of the inverse of the matrix with rows a, b and c.
  const columns = [cross(b, c), cross(c, a), cross(a, b)];
  const size = dot(a, cross(b, c));
  return columns.map((v) => v.map((x) => x / size)) as unknown as [Vector, Vector, Vector];
}

type Stains = Pick<ImageDisplay, 'type' | 'stains' | 'other'>;

/** The stains of an image; the vector is null until it is set for one that is not known. */
export function stainsOf({ type, stains, other }: Stains) {
  const names: readonly string[] = type === 'other' ? other : IMAGE_TYPES[type].stains;
  return names.map((name) => {
    const known =
      Object.entries(KNOWN).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? null;
    return { name, known, vector: stains[name]?.vector ?? known };
  });
}

/** The views of an image in the order of their keys; only the original until stains are set. */
export function viewsOf(display: Stains): { view: StainView; name: string }[] {
  const stains = stainsOf(display);
  const vectors = stains.flatMap(({ vector }) => (vector ? [vector] : []));
  const original = { view: 'original', name: 'Original' } as const;
  if (vectors.length < stains.length || weights(vectors) === null) return [original];
  const each = stains.map(({ name }, i) => ({ view: `stain-${i + 1}` as StainView, name }));
  const residual = { view: 'residual', name: 'Residual' } as const;
  return [original, ...each, ...(stains.length === 2 ? [residual] : [])];
}

/** The separated stain that is shown, with its settings; null for the original. */
export function stainShown(info: ImageInfo, display: ImageDisplay) {
  const place = viewsOf(display).findIndex(({ view }) => view === display.view) - 1;
  if (info.kind !== 'colour' || place < 0) return null;
  const stains = stainsOf(display);
  const stain = stains[place];
  const name = stain?.name ?? 'Residual';
  const own = stain?.vector
    ? hexOf(unit(stain.vector).map((d) => 10 ** -d) as [number, number, number])
    : '#000000';
  const changed = display.stains[name];
  return {
    name,
    own,
    colour: changed?.colour ?? own,
    range: changed?.range ?? RANGE,
    gamma: changed?.gamma ?? 1,
    weights: weights(stains.map(({ vector }) => vector as Vector))?.[place] as Vector,
  };
}

/** Why a name cannot be given to another stain; null if it can. */
export function wrongName(name: string, others: readonly string[]): string | null {
  const same = (a: string) => a.toLowerCase() === name.toLowerCase();
  if (name === '') return 'Type the name of a stain.';
  if (['Original', 'Residual'].some(same)) return `${name} is the name of a view.`;
  return others.some(same) ? `There is a stain ${name} already.` : null;
}

/** A separated stain, as the graphics card needs it. */
export interface StainStyle extends Pick<ChannelStyle, 'colour' | 'range' | 'gamma'> {
  weights: Vector;
  /** The residual can be negative, and its size is what is drawn. */
  absolute: boolean;
  /** Red, green and blue of a place without tissue, from 0 to 1. */
  background: Vector;
}

export function stainStyle(info: ImageInfo, display: ImageDisplay): StainStyle | null {
  const shown = stainShown(info, display);
  if (shown === null) return null;
  const { colour, range, gamma, weights } = shown;
  const background = (display.background ?? WHITE).map((x) => x / 255) as unknown as Vector;
  const absolute = display.view === 'residual';
  return { colour: rgbOf(colour), range, gamma, weights, absolute, background };
}

/** Of colours that the source has as fractions; `UNIT` in the backend. */
const FRACTION = 1 / 65535;

/** The stored values of each colour that the original draws at 0 and at 255. */
export function eightBit({ channels, scaling }: ImageInfo, stored: 8 | 16): [number, number][] {
  const colours = channels.slice(0, 3);
  if (stored === 8) return colours.map(() => [0, 255]);
  const fractions = scaling?.[0]?.[0] === FRACTION && scaling[0][1] === 0;
  const low = fractions ? 0 : Math.min(...colours.map(({ auto }) => auto[0]));
  const high = fractions ? 1 : Math.max(...colours.map(({ auto }) => auto[1]));
  return colours.map((_, i) => {
    const [scale, offset] = scaling?.[i] ?? [1, 0];
    return [(low - offset) / scale, ((high === low ? low + 1 : high) - offset) / scale];
  });
}

const digits = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });

/** The stain that is drawn, for a figure. */
export function stainLegend(info: ImageInfo, display: ImageDisplay): LegendEntry[] {
  const shown = stainShown(info, display);
  if (shown === null) return [];
  const { name, colour, range, gamma } = shown;
  const [r, g, b] = rgbOf(colour).map((part) => Math.round(255 * part)) as [number, number, number];
  const [low, high] = range.map((value) => digits.format(value));
  const label = `${name}, separated: density ${low} to ${high}, gamma ${digits.format(gamma)}`;
  return [{ rgb: [r, g, b], label }];
}
