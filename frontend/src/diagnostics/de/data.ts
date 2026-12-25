/** What `workflow/steps/de.py` reports. */
export interface DeGroup {
  name: string;
  samples: string[];
  /** The condition of each sample. */
  levels: string[];
  covariate: (string | number)[] | null;
  cells: number[];
  /** False for samples with too few cells. */
  used: boolean[];
  /** Why the group was not tested; null when it was. */
  problem: string | null;
  two_samples: boolean;
  /** Keys of `meanings`. */
  findings: string[];
  /** What PyDESeq2 warned about. */
  notes: string[];
  histogram: number[] | null;
  tested: number;
  higher: number;
  lower: number;
  /** A row per sample that was used. */
  pca: { coordinates: [number, number][]; explained: [number, number] } | null;
}

export interface DeData {
  facts: {
    group_column: string;
    sample_column: string;
    condition_column: string;
    covariate_column: string | null;
    reference: string;
    test: string;
    design: string;
    min_cells: number;
    alpha: number;
    min_mean: number;
  };
  groups: DeGroup[];
  meanings: Record<string, string>;
  caveat: string;
}

const three = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
const tiny = new Intl.NumberFormat(undefined, {
  notation: 'scientific',
  maximumSignificantDigits: 2,
});

/** A p-value as text: `0.012`, `3.4E-8`; a dash when there is none. */
export function pValue(value: number | null): string {
  if (value === null) return '–';
  return value !== 0 && value < 0.001 ? tiny.format(value) : three.format(value);
}
