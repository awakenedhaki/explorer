/** Ordering and exporting the exploratory ranking. It never adds p-values. */
import type { Ranking } from '../state/summaries';

export const TOP = 100;

/** Shown above every ranking; the backend sends the same text. */
export const CAVEAT =
  'Exploratory ranking. Cells are not independent replicates, so these numbers are not ' +
  'evidence of differential expression.';

export type Direction = 'a' | 'b';

export interface RankedGene {
  gene: string;
  auc: number;
  meanA: number;
  meanB: number;
  meanDifference: number;
  fractionA: number;
  fractionB: number;
  fractionDifference: number;
}

/**
 * The `n` genes most higher in A (AUC descending) or in B (ascending),
 * ties broken by the difference in mean, then by name.
 */
export function topGenes(ranking: Ranking, direction: Direction, n = TOP): RankedGene[] {
  const sign = direction === 'a' ? 1 : -1;
  const rows = ranking.genes.map((gene, i) => ({
    gene,
    auc: ranking.auc[i] as number,
    meanA: ranking.mean_a[i] as number,
    meanB: ranking.mean_b[i] as number,
    meanDifference: ranking.mean_difference[i] as number,
    fractionA: ranking.fraction_a[i] as number,
    fractionB: ranking.fraction_b[i] as number,
    fractionDifference: ranking.fraction_difference[i] as number,
  }));
  rows.sort(
    (p, q) =>
      sign * (q.auc - p.auc) ||
      sign * (q.meanDifference - p.meanDifference) ||
      p.gene.localeCompare(q.gene),
  );
  return rows.slice(0, n);
}

function field(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Every gene as CSV, with the caveat and what A and B were as comments. */
export function rankingCsv(ranking: Ranking, sides: [string, string]): string {
  const lines = [
    `# ${ranking.caveat}`,
    `# A: ${sides[0]} (${ranking.n_a} cells); B: ${sides[1]} (${ranking.n_b} cells); layer: ${ranking.layer ?? 'main matrix'}`,
    'gene,auc,mean_a,mean_b,mean_difference,fraction_a,fraction_b,fraction_difference',
  ];
  ranking.genes.forEach((gene, i) => {
    const values = [
      ranking.auc[i],
      ranking.mean_a[i],
      ranking.mean_b[i],
      ranking.mean_difference[i],
      ranking.fraction_a[i],
      ranking.fraction_b[i],
      ranking.fraction_difference[i],
    ];
    lines.push([field(gene), ...values.map(String)].join(','));
  });
  return lines.join('\n') + '\n';
}
