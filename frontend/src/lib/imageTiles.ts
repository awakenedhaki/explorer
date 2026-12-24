/**
 * Where tissue-image tiles go, and which ones a view needs.
 *
 * Image coordinates are pixel edges (pixel `(col, row)` spans `[col, col+1)`
 * x `[row, row+1)`), and `to_sample` maps level-0 edges to the sample's
 * coordinates. Level k pixel edges are level-0 edges divided by its scale.
 */
import type { components } from '../api/schema';

export type ImageInfo = components['schemas']['ImageInfo'];
export type Point = [number, number];
type Matrix = number[][];

export function apply(m: Matrix, [u, v]: Point): Point {
  const r0 = m[0] as number[];
  const r1 = m[1] as number[];
  return [
    (r0[0] as number) * u + (r0[1] as number) * v + (r0[2] as number),
    (r1[0] as number) * u + (r1[1] as number) * v + (r1[2] as number),
  ];
}

/** The inverse of a 2D affine given as a 3 x 3 matrix. */
export function invert(m: Matrix): Matrix {
  const [a, b, c] = m[0] as [number, number, number];
  const [d, e, f] = m[1] as [number, number, number];
  const det = a * e - b * d;
  return [
    [e / det, -b / det, (b * f - c * e) / det],
    [-d / det, a / det, (c * d - a * f) / det],
    [0, 0, 1],
  ];
}

function levelOf(info: ImageInfo, level: number) {
  const lv = info.levels[level];
  if (lv === undefined) throw new Error(`no image level ${level}`);
  return lv;
}

/**
 * The four corners of a tile in sample coordinates, in the order deck.gl's
 * `BitmapLayer` takes them: the image's bottom-left, top-left, top-right and
 * bottom-right. A rotated image gives a rotated quadrilateral.
 */
export function tileCorners(info: ImageInfo, level: number, col: number, row: number): Point[] {
  const lv = levelOf(info, level);
  const t = info.tile_size;
  const u0 = col * t * lv.scale_x;
  const u1 = Math.min((col + 1) * t, lv.width) * lv.scale_x;
  const v0 = row * t * lv.scale_y;
  const v1 = Math.min((row + 1) * t, lv.height) * lv.scale_y;
  const m = info.to_sample;
  return [apply(m, [u0, v1]), apply(m, [u0, v0]), apply(m, [u1, v0]), apply(m, [u1, v1])];
}

/** Level-0 image pixels per sample unit. */
export function pixelsPerUnit(info: ImageInfo): number {
  const [a, b] = info.to_sample[0] as [number, number];
  const [d, e] = info.to_sample[1] as [number, number];
  return 1 / Math.sqrt(Math.abs(a * e - b * d));
}

/**
 * The coarsest level still at least as sharp as the screen, given screen
 * pixels per sample unit; level 0 when even it is coarser than the screen.
 */
export function levelFor(info: ImageInfo, screenPerUnit: number): number {
  const base = pixelsPerUnit(info);
  let chosen = 0;
  info.levels.forEach((lv, k) => {
    if (base / lv.scale_x >= screenPerUnit * 0.999) chosen = k;
  });
  return chosen;
}

/** The tiles of a level that the polygon `corners` (in sample units) touches. */
export function visibleTiles(
  info: ImageInfo,
  level: number,
  corners: Point[],
): { col: number; row: number }[] {
  const lv = levelOf(info, level);
  const toImage = invert(info.to_sample);
  const pixels = corners.map((p) => apply(toImage, p));
  const us = pixels.map((p) => p[0] / lv.scale_x);
  const vs = pixels.map((p) => p[1] / lv.scale_y);
  const t = info.tile_size;
  const cols = Math.ceil(lv.width / t);
  const rows = Math.ceil(lv.height / t);
  const c0 = Math.max(0, Math.floor(Math.min(...us) / t));
  const c1 = Math.min(cols - 1, Math.floor(Math.max(...us) / t));
  const r0 = Math.max(0, Math.floor(Math.min(...vs) / t));
  const r1 = Math.min(rows - 1, Math.floor(Math.max(...vs) / t));
  const out: { col: number; row: number }[] = [];
  for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) out.push({ col, row });
  return out;
}

/** The whole image's axis-aligned bounds in sample units: `[left, top, right, bottom]`. */
export function imageBounds(info: ImageInfo): [number, number, number, number] {
  const lv = levelOf(info, 0);
  const corners = [
    [0, 0],
    [lv.width, 0],
    [lv.width, lv.height],
    [0, lv.height],
  ].map((p) => apply(info.to_sample, p as Point));
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
