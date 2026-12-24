/**
 * Selection highlight and category filters on a drawn colour buffer.
 *
 * Both views draw from the embedding view's buffer (the spatial view
 * gathers its share), so applying these once updates both views together.
 */
import { DIMMED_ALPHA } from './selection';

export interface HighlightOptions {
  /** Category codes per cell, and which categories are hidden. */
  codes: Int32Array | null;
  hidden: readonly boolean[];
  /** 1 for selected cells; null when nothing is selected. */
  selected: Uint8Array | null;
}

/**
 * Dim unselected cells in place, and say which drawn points are visible.
 *
 * @param colours RGBA per drawn point.
 * @param order The cell drawn at each point; null for identity.
 * @returns 1 or 0 per drawn point, for deck.gl's `DataFilterExtension`;
 *   null when every point is visible.
 */
export function highlight(
  colours: Uint8Array,
  order: Uint32Array | null,
  { codes, hidden, selected }: HighlightOptions,
): Float32Array | null {
  const n = colours.length / 4;
  const dim = Math.round(DIMMED_ALPHA * 255);
  const filtering = codes !== null && hidden.some(Boolean);
  const visible = filtering ? new Float32Array(n) : null;
  for (let k = 0; k < n; k++) {
    const cell = order === null ? k : (order[k] as number);
    if (selected !== null && !selected[cell]) {
      colours[4 * k + 3] = Math.min(colours[4 * k + 3] as number, dim);
    }
    if (visible !== null) visible[k] = hidden[(codes as Int32Array)[cell] as number] ? 0 : 1;
  }
  return visible;
}
