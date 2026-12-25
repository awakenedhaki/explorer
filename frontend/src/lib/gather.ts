/**
 * One spatial sample's share of the global colour buffer.
 *
 * The embedding view's colours are in drawn order (see `continuous.ts`). A
 * sample takes the colours of its own cells, in the same order, so both
 * views agree on colour and on which cells are drawn on top.
 */

export interface SampleColours {
  /** RGBA per drawn point. */
  colours: Uint8Array;
  /** x, y per drawn point. */
  positions: Float32Array;
  /** The cell drawn at each point. */
  cells: Uint32Array;
  /** 1 or 0 per drawn point; null when all are visible. */
  visible: Float32Array | null;
}

/**
 * Gather colours and positions for a sample's points.
 *
 * @param colours Global RGBA, 4 bytes per cell, in drawn order.
 * @param order The cell drawn at each global position; null for identity.
 * @param visible Global visibility per drawn position; null when all are.
 * @param indices The cell of each sample point.
 * @param coords x, y of each sample point.
 */
export function gatherSample(
  colours: Uint8Array,
  order: Uint32Array | null,
  visible: Float32Array | null,
  indices: Int32Array,
  coords: Float32Array,
): SampleColours {
  const n = colours.length / 4;
  const pointOf = new Int32Array(n).fill(-1);
  indices.forEach((cell, point) => {
    if (cell >= 0 && cell < n) pointOf[cell] = point;
  });
  const m = indices.length;
  const out = new Uint8Array(m * 4);
  const positions = new Float32Array(m * 2);
  const cells = new Uint32Array(m);
  const shown = visible === null ? null : new Float32Array(m);
  let k = 0;
  for (let drawn = 0; drawn < n; drawn++) {
    const cell = order === null ? drawn : (order[drawn] as number);
    const point = pointOf[cell] as number;
    if (point < 0) continue;
    out.set(colours.subarray(4 * drawn, 4 * drawn + 4), 4 * k);
    positions[2 * k] = coords[2 * point] as number;
    positions[2 * k + 1] = coords[2 * point + 1] as number;
    cells[k] = cell;
    if (shown !== null) shown[k] = visible?.[drawn] as number;
    k++;
  }
  // A cell listed twice in a sample is drawn once.
  return {
    colours: out.slice(0, 4 * k),
    positions: positions.slice(0, 2 * k),
    cells: cells.slice(0, k),
    visible: shown === null ? null : shown.slice(0, k),
  };
}

/** x, y pairs in drawn order: the cell at `order[k]` comes `k`th. */
export function reorder(coords: Float32Array, order: Uint32Array): Float32Array {
  const out = new Float32Array(order.length * 2);
  for (let k = 0; k < order.length; k++) {
    const cell = order[k] as number;
    out[2 * k] = coords[2 * cell] as number;
    out[2 * k + 1] = coords[2 * cell + 1] as number;
  }
  return out;
}
