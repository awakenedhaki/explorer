/**
 * Selection logic that does not need the backend: masks, set operations,
 * lasso simplification and modes.
 *
 * Which cells a polygon contains is decided by the backend (`selection.py`),
 * so the rule lives in one reviewed place.
 */

export type Mode = 'new' | 'add' | 'subtract' | 'intersect';
export type Point = readonly [number, number];

/** Opacity of unselected points while a selection exists. */
export const DIMMED_ALPHA = 0.15;
export const MAX_LASSO_VERTICES = 500;
export const MAX_SETS = 50;

/** A 0/1 mask of `n` cells from sorted or unsorted indices. */
export function toMask(indices: ArrayLike<number>, n: number): Uint8Array {
  const mask = new Uint8Array(n);
  for (let i = 0; i < indices.length; i++) mask[indices[i] as number] = 1;
  return mask;
}

/** The sorted indices set in a mask. */
export function fromMask(mask: Uint8Array): Uint32Array {
  let count = 0;
  for (const m of mask) count += m;
  const out = new Uint32Array(count);
  let k = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) out[k++] = i;
  return out;
}

/** Combine the current selection with a new one. No current selection is empty. */
export function combine(current: Uint8Array | null, incoming: Uint8Array, mode: Mode): Uint8Array {
  if (mode === 'new' || current === null) {
    return mode === 'subtract' || mode === 'intersect' ? new Uint8Array(incoming.length) : incoming;
  }
  const out = new Uint8Array(incoming.length);
  for (let i = 0; i < out.length; i++) {
    const a = current[i] as number;
    const b = incoming[i] as number;
    out[i] = mode === 'add' ? a | b : mode === 'subtract' ? a & (1 - b) : a & b;
  }
  return out;
}

/** In place: clear cells that are not visible. */
export function keepVisible(mask: Uint8Array, visible: Uint8Array | null): Uint8Array {
  if (visible === null) return mask;
  for (let i = 0; i < mask.length; i++) mask[i] = (mask[i] as number) & (visible[i] as number);
  return mask;
}

/** The mode a drag uses: modifier keys override the toolbar. */
export function modeFrom(toolbar: Mode, shift: boolean, alt: boolean): Mode {
  if (shift && alt) return 'intersect';
  if (shift) return 'add';
  if (alt) return 'subtract';
  return toolbar;
}

function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length2 = dx * dx + dy * dy;
  const t =
    length2 === 0
      ? 0
      : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Ramer–Douglas–Peucker: drop points within `tolerance` of the simplified path. */
export function rdp(points: readonly Point[], tolerance: number): Point[] {
  if (points.length < 3) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop() as [number, number];
    let worst = -1;
    let worstDistance = tolerance;
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistance(points[i] as Point, points[first] as Point, points[last] as Point);
      if (d > worstDistance) {
        worst = i;
        worstDistance = d;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Simplify a lasso path at 1-pixel tolerance, doubling the tolerance until
 * at most `MAX_LASSO_VERTICES` vertices remain.
 */
export function simplifyLasso(points: readonly Point[], tolerance = 1): Point[] {
  let out = rdp(points, tolerance);
  while (out.length > MAX_LASSO_VERTICES) {
    tolerance *= 2;
    out = rdp(points, tolerance);
  }
  return out;
}

/** A box between two corners, as a four-corner polygon. */
export function boxPolygon(a: Point, b: Point): Point[] {
  return [a, [b[0], a[1]], b, [a[0], b[1]]];
}
