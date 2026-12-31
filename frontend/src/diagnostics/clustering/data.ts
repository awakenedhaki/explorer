/** What `workflow/steps/clustering.py` reports. */
export interface Purity {
  /** Cells measured; a sample of the cluster when the dataset is very large. */
  cells: number;
  /** Cells by purity, in equal bins from 0 to 1. */
  histogram: number[];
  /** Null when no cell was measured. */
  quartiles: [number, number, number] | null;
}

export interface Clustering {
  name: string;
  resolution: number;
  sizes: number[];
  modularity: number;
  /** log2 of observed over expected weight; an entry is null without links. */
  ratio: (number | null)[][] | null;
  closest: { pair: [number, number]; ratio: number }[];
  purity: Purity[];
  /** Cells of each cluster, a row, in each sample. */
  samples: number[][] | null;
}

export interface ClusteringData {
  results: Clustering[];
  facts: {
    cells: number;
    purity_cells: number;
    purity_neighbors: number;
    samples: string[] | null;
  };
}

/** The resolution a report has open: the one chosen in it, or else 1, or else the first. */
export function openResolution(
  results: readonly Clustering[],
  chosen: string | undefined,
): Clustering | undefined {
  return (
    results.find((r) => r.name === chosen) ?? results.find((r) => r.resolution === 1) ?? results[0]
  );
}

/** The outline of a violin in a box `width` wide and `height` high; purity 1 is at the top. */
export function violinPath(histogram: readonly number[], width: number, height: number): string {
  const most = Math.max(...histogram);
  if (!(most > 0)) return '';
  const step = height / histogram.length;
  const right: string[] = [];
  const left: string[] = [];
  histogram.forEach((count, i) => {
    const half = ((count / most) * width) / 2;
    const [low, high] = [height - i * step, height - (i + 1) * step];
    right.push(`${width / 2 + half},${low}`, `${width / 2 + half},${high}`);
    left.push(`${width / 2 - half},${low}`, `${width / 2 - half},${high}`);
  });
  return `M${[...right, ...left.reverse()].join('L')}Z`;
}
