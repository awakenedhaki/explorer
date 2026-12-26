/** Plots of many points as SVG: one path per colour, on a grid of whole pixels. */

/** A path of squares `size` wide, their corners at pairs of `x` and `y`; repeats are left out. */
export function squares(points: Iterable<readonly [number, number]>, size: number): string {
  const seen = new Set<string>();
  for (const [x, y] of points) {
    if (Number.isFinite(x) && Number.isFinite(y)) seen.add(`M${Math.round(x)} ${Math.round(y)}`);
  }
  return [...seen].map((corner) => `${corner}h${size}v${size}h-${size}z`).join('');
}

/** The cells in each of `bins` by `bins` squares over the extent of the positions. */
export function binPositions(
  coords: Float32Array,
  bins: number,
): { x: number[]; y: number[]; cells: number[] } {
  let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < coords.length; i += 2) {
    const [x, y] = [coords[i] as number, coords[i + 1] as number];
    if (Number.isNaN(x) || Number.isNaN(y)) continue; // a cell that failed quality control
    [left, right] = [Math.min(left, x), Math.max(right, x)];
    [bottom, top] = [Math.min(bottom, y), Math.max(top, y)];
  }
  const span = Math.max(right - left, top - bottom) || 1;
  const counts = new Map<number, number>();
  for (let i = 0; i < coords.length; i += 2) {
    const [x, y] = [coords[i] as number, coords[i + 1] as number];
    if (Number.isNaN(x) || Number.isNaN(y)) continue;
    const column = Math.min(bins - 1, Math.floor(((x - left) / span) * bins));
    const row = Math.min(bins - 1, Math.floor(((y - bottom) / span) * bins));
    counts.set(row * bins + column, (counts.get(row * bins + column) ?? 0) + 1);
  }
  const at = [...counts.keys()];
  return {
    x: at.map((bin) => bin % bins),
    y: at.map((bin) => Math.floor(bin / bins)),
    cells: [...counts.values()],
  };
}
