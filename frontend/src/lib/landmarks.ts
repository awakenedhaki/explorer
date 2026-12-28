/** Landmarks on an image and a sample, and where they are on screen. */
import type { components } from '../api/schema';
import type { Camera } from '../state/view';
import type { ImageInfo, Point } from './imageTiles';

export type Landmark = components['schemas']['Landmark'];
export type FromLandmarks = components['schemas']['FromLandmarks'];
export type FromMatrix = components['schemas']['FromMatrix'];
export type FitResult = components['schemas']['FitResult'];
export type RunImageInfo = components['schemas']['RunImageInfo'];
export type Model = FromLandmarks['model'];

export type Side = keyof Landmark;
/** One side alone until the other is placed too. */
export type Pair = Partial<Landmark>;

export const NEEDED: Record<Model, number> = { similarity: 2, affine: 3 };

/** Add a point: to the last pair if it lacks this side, or as a new one. */
export function addPoint(pairs: readonly Pair[], side: Side, at: Point): Pair[] {
  const last = pairs[pairs.length - 1];
  if (last === undefined || (last.image && last.sample)) return [...pairs, { [side]: at }];
  // Clicking the same side again moves the point.
  return [...pairs.slice(0, -1), { ...last, [side]: at }];
}

export function movePoint(pairs: readonly Pair[], i: number, side: Side, at: Point): Pair[] {
  return pairs.map((pair, j) => (j === i ? { ...pair, [side]: at } : pair));
}

export const complete = (pairs: readonly Pair[]): Landmark[] =>
  pairs.filter((pair): pair is Landmark => pair.image !== undefined && pair.sample !== undefined);

export interface Size {
  width: number;
  height: number;
}

/** Where a place is on screen, in a view whose y points down. */
export function toScreen([x, y]: Point, { target, zoom }: Camera, { width, height }: Size): Point {
  const scale = 2 ** zoom;
  return [width / 2 + (x - target[0]) * scale, height / 2 + (y - target[1]) * scale];
}

export function fromScreen([x, y]: Point, { target, zoom }: Camera, size: Size): Point {
  const scale = 2 ** zoom;
  return [target[0] + (x - size.width / 2) / scale, target[1] + (y - size.height / 2) / scale];
}

/** An image as it is drawn; with a `run` its tiles come from there. */
export type ShownImage = ImageInfo & { run?: string };

const placed = new WeakMap<number[][], ShownImage>();

/**
 * An added image as the views draw it. The same matrix gives the same object,
 * so that its tiles are kept.
 */
export function placeImage(
  image: RunImageInfo,
  matrix: number[][],
  run: string,
  sample: string,
): ShownImage {
  const known = placed.get(matrix);
  if (known?.run === run && known.source === image.name) return known;
  const info: ShownImage = {
    run,
    sample,
    source: image.name,
    tile_size: image.tile_size,
    levels: image.levels.map(([height, width], k) => ({
      height,
      width,
      scale_x: 2 ** k,
      scale_y: 2 ** k,
    })),
    to_sample: matrix,
    kind: image.kind,
    channels: image.channels,
    scaling: image.scaling ?? null,
    cutoffs: image.cutoffs ?? null,
  };
  placed.set(matrix, info);
  return info;
}
