/** Bounds of interleaved x, y coordinates, and the view that fits them. */

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function boundsOf(coords: Float32Array): Bounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < coords.length; i += 2) {
    const x = coords[i] as number;
    const y = coords[i + 1] as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Visibility with points that have no position hidden too. A workflow step
 * gives no position to the cells it left out; other views still show them.
 */
export function placed(positions: Float32Array | null, visible: Float32Array | null) {
  if (positions === null) return visible;
  let shown = visible;
  for (let k = 0; k < positions.length / 2; k++) {
    if (!Number.isNaN(positions[2 * k]) && !Number.isNaN(positions[2 * k + 1])) continue;
    if (shown === visible)
      shown = visible?.slice() ?? new Float32Array(positions.length / 2).fill(1);
    (shown as Float32Array)[k] = 0;
  }
  return shown;
}

/** Orthographic view state that shows the bounds with a 5% margin each side. */
export function fitBounds(
  { minX, maxX, minY, maxY }: Bounds,
  width: number,
  height: number,
): { target: [number, number, number]; zoom: number } {
  const dx = Math.max(maxX - minX, 1e-9);
  const dy = Math.max(maxY - minY, 1e-9);
  const zoom = Math.log2(Math.min(width / dx, height / dy) * 0.9);
  return { target: [(minX + maxX) / 2, (minY + maxY) / 2, 0], zoom };
}
