/** Arithmetic of the charts that `workflow/bins.py` counts cells for. */

/** The range of `log10(offset + value)` that bins divide evenly. */
export interface LogRange {
  range: [number, number];
  offset: number;
}

export interface LogHistogram extends LogRange {
  /** Cells per sample and bin. */
  counts: number[][];
}

export interface LogDensity {
  bins: number;
  x_offset: number;
  x_range: [number, number];
  y_range: [number, number];
  /** The bins that hold cells. */
  x: number[];
  y: number[];
  cells: number[];
}

/** Where a value lies in a range, 0 to 1; null outside it. */
export function position(value: number | null, { range, offset }: LogRange): number | null {
  if (value === null) return null;
  const [low, high] = range;
  const at = (Math.log10(offset + value) - low) / (high - low);
  return at >= 0 && at <= 1 ? at : null;
}

/** The value at a fraction of a range. */
export function valueAt(fraction: number, { range, offset }: LogRange): number {
  const [low, high] = range;
  return 10 ** (low + fraction * (high - low)) - offset;
}

/** The 98th percentile, so that a few extreme bins do not flatten the colours. */
export function colourLimit(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(0.98 * (sorted.length - 1))] || 1;
}

/** The least and greatest number; 0 to 1 when there is none. */
export function extent(values: readonly number[]): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const value of values) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  if (low > high) return [0, 1];
  return high > low ? [low, high] : [low - 0.5, high + 0.5];
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Which boxes to keep, in order, so that no two overlap. */
export function withoutOverlap(boxes: readonly Box[]): boolean[] {
  const kept: Box[] = [];
  return boxes.map((box) => {
    const clear = kept.every(
      (other) =>
        box.x + box.width <= other.x ||
        other.x + other.width <= box.x ||
        box.y + box.height <= other.y ||
        other.y + other.height <= box.y,
    );
    if (clear) kept.push(box);
    return clear;
  });
}
