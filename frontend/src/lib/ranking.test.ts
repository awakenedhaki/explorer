import { describe, expect, it } from 'vitest';

import type { Ranking } from '../state/summaries';
import { rankingCsv, topGenes } from './ranking';

const ranking: Ranking = {
  genes: ['G1', 'G2', 'G,3', 'G4'],
  layer: null,
  n_a: 10,
  n_b: 20,
  mean_a: [1, 2, 3, 4],
  mean_b: [1, 1, 1, 1],
  mean_difference: [0, 1, 2, 3],
  fraction_a: [0.1, 0.2, 0.3, 0.4],
  fraction_b: [0.1, 0.1, 0.1, 0.1],
  fraction_difference: [0, 0.1, 0.2, 0.3],
  auc: [0.5, 0.9, 0.9, 0.2],
  exploratory: true,
  caveat: 'Exploratory ranking.',
};

describe('topGenes', () => {
  it('orders by AUC, then mean difference', () => {
    expect(topGenes(ranking, 'a').map((r) => r.gene)).toEqual(['G,3', 'G2', 'G1', 'G4']);
    expect(topGenes(ranking, 'b', 2).map((r) => r.gene)).toEqual(['G4', 'G1']);
  });
});

describe('rankingCsv', () => {
  it('writes every gene, the caveat and no p-values', () => {
    const csv = rankingCsv(ranking, ['selection', 'the rest']);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('# Exploratory ranking.');
    expect(lines[1]).toContain('A: selection (10 cells); B: the rest (20 cells)');
    expect(lines[2]).not.toMatch(/p_?val|padj|p,/i);
    expect(lines).toHaveLength(3 + 4);
    expect(lines[5]).toBe('"G,3",0.9,3,1,2,0.3,0.1,0.2');
  });
});
