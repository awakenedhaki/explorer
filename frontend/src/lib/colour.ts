/** Colours as hex codes, on a wheel, and how well two can be told apart. */
type Triple = readonly [number, number, number];

/** Hue from 0 to 360; saturation and brightness (value) from 0 to 1. */
export interface Hsv {
  h: number;
  s: number;
  v: number;
}

/** Red, green and blue from 0 to 1. */
export function rgbOf(hex: string): Triple {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** `#RRGGBB` of red, green and blue from 0 to 1. */
export const hexOf = (rgb: Triple): string =>
  `#${rgb
    .map((part) =>
      Math.round(255 * part)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`.toUpperCase();

/** `#0080FF`, `0080FF` or `08F` as `#0080FF`; null for anything else. */
export function parseHex(text: string): string | null {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1];
  if (digits === undefined) return null;
  const long = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits;
  return `#${long.toUpperCase()}`;
}

export function toHsv(hex: string): Hsv {
  const [r, g, b] = rgbOf(hex);
  const v = Math.max(r, g, b);
  const range = v - Math.min(r, g, b);
  let h = 0;
  if (range > 0) {
    if (v === r) h = ((g - b) / range + 6) % 6;
    else if (v === g) h = (b - r) / range + 2;
    else h = (r - g) / range + 4;
  }
  return { h: 60 * h, s: v === 0 ? 0 : range / v, v };
}

export function fromHsv({ h, s, v }: Hsv): string {
  const part = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return hexOf([part(5), part(3), part(1)]);
}

type Matrix = readonly [Triple, Triple, Triple];
const apply = (m: Matrix, [x, y, z]: Triple) =>
  m.map(([a, b, c]) => a * x + b * y + c * z) as unknown as Triple;

/** Protanopia, deuteranopia and tritanopia, of full severity (Machado 2009), on linear RGB. */
const VISION: readonly Matrix[] = [
  [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
];

/** Linear sRGB to XYZ, each divided by the white point D65. */
const XYZ: Matrix = [
  [0.412453 / 0.95047, 0.35758 / 0.95047, 0.180423 / 0.95047],
  [0.212671, 0.71516, 0.072169],
  [0.019334 / 1.08883, 0.119193 / 1.08883, 0.950227 / 1.08883],
];

function lab(linear: Triple): Triple {
  const seen = linear.map((c) => Math.min(1, Math.max(0, c))) as unknown as Triple;
  const [x, y, z] = apply(XYZ, seen).map((t) =>
    t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116,
  ) as unknown as Triple;
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** The CIEDE2000 colour difference (Sharma 2005), with all weights 1. */
function ciede2000([l1, a1, b1]: Triple, [l2, a2, b2]: Triple): number {
  const rad = Math.PI / 180;
  const pow7 = (c: number) => Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));
  const g = 1.5 - 0.5 * pow7((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2);
  const c1 = Math.hypot(g * a1, b1);
  const c2 = Math.hypot(g * a2, b2);
  const hue = (a: number, b: number) => (Math.atan2(b, g * a) / rad + 360) % 360;
  const [h1, h2] = [hue(a1, b1), hue(a2, b2)];
  const grey = c1 * c2 === 0;
  let dh = grey ? 0 : h2 - h1;
  if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  let h = h1 + h2;
  if (!grey) h = (Math.abs(h1 - h2) > 180 ? h + (h < 360 ? 360 : -360) : h) / 2;
  const l = (l1 + l2) / 2 - 50;
  const c = (c1 + c2) / 2;
  const t =
    1 -
    0.17 * Math.cos((h - 30) * rad) +
    0.24 * Math.cos(2 * h * rad) +
    0.32 * Math.cos((3 * h + 6) * rad) -
    0.2 * Math.cos((4 * h - 63) * rad);
  const dL = (l2 - l1) / (1 + (0.015 * l * l) / Math.sqrt(20 + l * l));
  const dC = (c2 - c1) / (1 + 0.045 * c);
  const dH = (2 * Math.sqrt(c1 * c2) * Math.sin((dh / 2) * rad)) / (1 + 0.015 * c * t);
  const turn = -2 * pow7(c) * Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * rad);
  return Math.sqrt(dL * dL + dC * dC + dH * dH + turn * dC * dH);
}

/**
 * How different two colours are at full brightness, for whoever sees the least
 * of it: with normal vision, or with one of three kinds of colour blindness.
 */
export function difference(a: string, b: string): number {
  const linear = (hex: string) =>
    rgbOf(hex).map((c) =>
      c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
    ) as unknown as Triple;
  const [p, q] = [linear(a), linear(b)];
  return Math.min(...VISION.map((m) => ciede2000(lab(apply(m, p)), lab(apply(m, q)))));
}
