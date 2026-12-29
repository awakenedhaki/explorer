/**
 * Stain separation of colour images, for looking at and not for measuring.
 *
 * `backend/src/tessellum/data/stains.py` is the reference for the arithmetic.
 */
import type { ChannelDisplay, ChannelStyle, ImageDisplay } from './channels';
import { hexOf, rgbOf } from './colour';
import type { LegendEntry } from './figure';
import type { ImageInfo } from './imageTiles';

type Vector = readonly [number, number, number];

/** Optical density in red, green and blue, from Ruifrok and Johnston (2001). */
const HEMATOXYLIN = { name: 'Hematoxylin', vector: [0.65, 0.7, 0.29] } as const;
const EOSIN = { name: 'Eosin', vector: [0.07, 0.99, 0.11] } as const;
const DAB = { name: 'DAB', vector: [0.27, 0.57, 0.78] } as const;

/** What a colour image can be, with its stains; without any it has no stain views. */
export const IMAGE_TYPES = {
  'h&e': { label: 'H&E', stains: [HEMATOXYLIN, EOSIN] },
  'h-dab': { label: 'H-DAB', stains: [HEMATOXYLIN, DAB] },
  fluorescence: { label: 'Fluorescence', stains: [] },
} as const;
export type ImageType = keyof typeof IMAGE_TYPES;

export const VIEWS = ['original', 'stain-1', 'stain-2', 'residual'] as const;
export type StainView = (typeof VIEWS)[number];

export type StainDisplay = Omit<ChannelDisplay, 'visible'>;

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

/** By stain and then the residual: the shares of red, green and blue density in its amount. */
export function weights(first: Vector, second: Vector): [Vector, Vector, Vector] {
  const [a, b] = [unit(first), unit(second)];
  const c = unit(cross(a, b));
  // The columns of the inverse of the matrix with rows a, b and c.
  const columns = [cross(b, c), cross(c, a), cross(a, b)];
  const size = dot(a, cross(b, c));
  return columns.map((v) => v.map((x) => x / size)) as unknown as [Vector, Vector, Vector];
}

/** The name of each view of an image. */
export function viewNames(type: ImageType): Record<StainView, string> | null {
  const [first, second] = IMAGE_TYPES[type].stains;
  if (!first || !second) return null;
  return {
    original: 'Original',
    'stain-1': first.name,
    'stain-2': second.name,
    residual: 'Residual',
  };
}

/** The separated stain that is shown, with its settings; null for the original. */
export function stainShown(info: ImageInfo, { type, view, stains }: ImageDisplay) {
  const [first, second] = IMAGE_TYPES[type].stains;
  if (info.kind !== 'colour' || view === 'original' || !first || !second) return null;
  const place = VIEWS.indexOf(view) - 1;
  const stain = [first, second][place];
  const name = stain?.name ?? 'Residual';
  const own = stain
    ? hexOf(unit(stain.vector).map((d) => 10 ** -d) as [number, number, number])
    : '#000000';
  const settings: StainDisplay = { colour: own, range: null, gamma: 1, ...stains[name] };
  return {
    ...settings,
    name,
    own,
    range: settings.range ?? RANGE,
    weights: weights(first.vector, second.vector)[place] as Vector,
  };
}

/** A separated stain, as the graphics card needs it. */
export interface StainStyle extends Pick<ChannelStyle, 'colour' | 'range' | 'gamma'> {
  weights: Vector;
  /** The residual can be negative, and its size is what is drawn. */
  absolute: boolean;
}

export function stainStyle(info: ImageInfo, display: ImageDisplay): StainStyle | null {
  const shown = stainShown(info, display);
  if (shown === null) return null;
  const { colour, range, gamma, weights } = shown;
  return { colour: rgbOf(colour), range, gamma, weights, absolute: display.view === 'residual' };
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
