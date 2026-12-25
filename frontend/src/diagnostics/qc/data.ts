/** What `workflow/steps/qc.py` reports, and the arithmetic of its charts. */

export interface Histogram {
  metric: string;
  title: string;
  /** Of `log10(1 + value)`; the bins divide it evenly. */
  range: [number, number];
  /** Cells per sample and bin. */
  counts: number[][];
  /** Each sample's limits, on the scale of the values. */
  lower: (number | null)[];
  upper: (number | null)[];
}

export interface Density {
  bins: number;
  x_range: [number, number];
  y_range: [number, number];
  /** The bins that hold cells. */
  x: number[];
  y: number[];
  cells: number[];
  percent_mt: number[];
}

export interface QcData {
  samples: string[];
  removed: { cells: number[]; reasons: Record<string, number[]>; removed: number[] };
  histograms: Histogram[];
  /** Null when no cell has counts. */
  density: Density | null;
  facts: {
    genes: number;
    genes_passing: number;
    mt_genes: number;
    force_keep: { name: string; cells: number; restored: number } | null;
  };
}

/** Where a value lies in a range of `log10(1 + value)`, 0 to 1; null outside it. */
export function position(value: number | null, [low, high]: [number, number]): number | null {
  if (value === null) return null;
  const at = (Math.log10(1 + value) - low) / (high - low);
  return at >= 0 && at <= 1 ? at : null;
}

/** The value at a fraction of such a range. */
export function valueAt(fraction: number, [low, high]: [number, number]): number {
  return 10 ** (low + fraction * (high - low)) - 1;
}

/** The sample that lost the largest share of its cells. */
export function worstSample({ cells, removed }: QcData['removed']): number {
  const share = cells.map((n, i) => (removed[i] ?? 0) / n);
  return share.indexOf(Math.max(...share));
}

/** The 98th percentile, so that a few extreme bins do not flatten the colours. */
export function colourLimit(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(0.98 * (sorted.length - 1))] || 1;
}
