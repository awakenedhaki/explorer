import type { LogDensity, LogHistogram } from '../charts/logScale';

/** What `workflow/steps/qc.py` reports. */

export interface Metric extends LogHistogram {
  metric: string;
  title: string;
  /** Each sample's limits, on the scale of the values. */
  lower: (number | null)[];
  upper: (number | null)[];
}

export interface QcData {
  samples: string[];
  removed: { cells: number[]; reasons: Record<string, number[]>; removed: number[] };
  histograms: Metric[];
  /** Null when no cell has counts. */
  density: (LogDensity & { percent_mt: number[] }) | null;
  facts: {
    genes: number;
    genes_passing: number;
    mt_genes: number;
    force_keep: { name: string; cells: number; restored: number } | null;
  };
}

/** The sample that lost the largest share of its cells. */
export function worstSample({ cells, removed }: QcData['removed']): number {
  const share = cells.map((n, i) => (removed[i] ?? 0) / n);
  return share.indexOf(Math.max(...share));
}
