/**
 * Level of detail: which points to draw when there are more than the budget.
 *
 * Zoomed out, a view draws a fixed random sample; once the cells in view fit
 * the budget, it draws all of those. Colours, selections and summaries are
 * computed from every cell whatever is drawn.
 */
import type { Bounds } from './bounds';

export const POINT_BUDGET = 2_000_000;

/** Extra width and height kept on each side, so short pans show no gaps. */
const MARGIN = 0.25;

/** Every point of a view, in drawn order. */
export interface LodSource {
  positions: Float32Array;
  colours: Uint8Array;
  /** 1 or 0 per point; null when all are visible. */
  visible: Float32Array | null;
  /** The cell at each point; null when cells keep their order. */
  cells: Uint32Array | null;
  /** Every cell of the dataset in a seeded random order. */
  lodOrder: Uint32Array;
}

export interface LodPoints {
  positions: Float32Array;
  colours: Uint8Array;
  cells: Uint32Array;
  /** `sample`: part of the points; `view`: every point in view. */
  mode: 'sample' | 'view';
  /** Visible points in the view's dataset or sample, drawn or not. */
  total: number;
}

function inside(positions: Float32Array, k: number, b: Bounds): boolean {
  const x = positions[2 * k] as number;
  const y = positions[2 * k + 1] as number;
  return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
}

function widen({ minX, maxX, minY, maxY }: Bounds): Bounds {
  const dx = (maxX - minX) * MARGIN;
  const dy = (maxY - minY) * MARGIN;
  return { minX: minX - dx, maxX: maxX + dx, minY: minY - dy, maxY: maxY + dy };
}

/** Marks the first `budget` cells of the random order that the view shows. */
function sampleCells(source: LodSource, budget: number): Uint8Array {
  const { cells, visible, lodOrder } = source;
  const n = source.positions.length / 2;
  const present = new Uint8Array(lodOrder.length);
  for (let k = 0; k < n; k++) {
    if (visible === null || visible[k]) present[cells ? (cells[k] as number) : k] = 1;
  }
  const chosen = new Uint8Array(lodOrder.length);
  let left = budget;
  for (let i = 0; i < lodOrder.length && left > 0; i++) {
    const cell = lodOrder[i] as number;
    if (!present[cell]) continue;
    chosen[cell] = 1;
    left--;
  }
  return chosen;
}

/** The points to draw for a camera that shows `bounds`, in drawn order. */
export function choosePoints(source: LodSource, bounds: Bounds, budget: number): LodPoints {
  const { positions, colours, visible, cells } = source;
  const n = positions.length / 2;
  const wide = widen(bounds);
  let total = 0;
  let inView = 0;
  let inWide = 0;
  for (let k = 0; k < n; k++) {
    if (visible !== null && !visible[k]) continue;
    total++;
    if (!inside(positions, k, wide)) continue;
    inWide++;
    if (inside(positions, k, bounds)) inView++;
  }

  const mode = inView <= budget ? 'view' : 'sample';
  const area = inWide <= budget ? wide : bounds;
  const chosen = mode === 'sample' ? sampleCells(source, budget) : null;
  const size = mode === 'sample' ? Math.min(budget, total) : inWide <= budget ? inWide : inView;

  const out = {
    positions: new Float32Array(2 * size),
    colours: new Uint8Array(4 * size),
    cells: new Uint32Array(size),
  };
  const from = new Uint32Array(colours.buffer, colours.byteOffset, n);
  const to = new Uint32Array(out.colours.buffer);
  let m = 0;
  for (let k = 0; k < n; k++) {
    if (visible !== null && !visible[k]) continue;
    const cell = cells ? (cells[k] as number) : k;
    if (chosen ? !chosen[cell] : !inside(positions, k, area)) continue;
    out.positions[2 * m] = positions[2 * k] as number;
    out.positions[2 * m + 1] = positions[2 * k + 1] as number;
    to[m] = from[k] as number;
    out.cells[m] = cell;
    m++;
  }
  return { ...out, mode, total };
}

/** The data coordinates an orthographic camera shows. */
export function viewBounds(
  { target, zoom }: { target: readonly number[]; zoom: number },
  { width, height }: { width: number; height: number },
): Bounds {
  const [x = 0, y = 0] = target;
  const dx = width / 2 / 2 ** zoom;
  const dy = height / 2 / 2 ** zoom;
  return { minX: x - dx, maxX: x + dx, minY: y - dy, maxY: y + dy };
}
