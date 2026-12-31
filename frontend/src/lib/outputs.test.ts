import { describe, expect, it } from 'vitest';

import type { DatasetInfo, RunState } from '../api/client';
import {
  changedSteps,
  columnStep,
  defaultColumn,
  defaultEmbedding,
  embeddingLabels,
  outputLabel,
  stepColumn,
  stepEmbedding,
} from './outputs';

const column = (name: string, kind: 'categorical' | 'continuous', step: string | null = null) => ({
  name,
  kind,
  step,
});
const info = {
  embeddings: ['X_pca', 'X_umap'],
  columns: [
    column('n_counts', 'continuous'),
    column('batch', 'categorical'),
    column('cluster', 'categorical'),
    column('qc_pass', 'categorical', 'qc'),
  ],
} as DatasetInfo;

const run = (steps: Record<string, [outputs: 'done' | 'stale' | null, finished: string | null]>) =>
  ({
    name: 'first',
    steps: Object.entries(steps).map(([name, [outputs, finished]]) => ({
      name,
      outputs,
      finished,
    })),
  }) as RunState;

describe('defaults', () => {
  it('prefers a UMAP and the clusters', () => {
    expect(defaultEmbedding(info)).toBe('X_umap');
    expect(defaultColumn(info)).toBe('cluster');
  });
  it('takes the first of what there is, or nothing', () => {
    const few = { embeddings: ['X_pca'], columns: info.columns.slice(0, 2) } as DatasetInfo;
    expect(defaultEmbedding(few)).toBe('X_pca');
    expect(defaultColumn(few)).toBe('batch');
    const none = { embeddings: [] as string[], columns: [info.columns[0]] } as DatasetInfo;
    expect(defaultEmbedding(none)).toBeNull();
    expect(defaultColumn(none)).toBeNull();
  });
});

describe('outputs of a run', () => {
  it('marks only outputs of stale steps', () => {
    const state = run({ qc: ['stale', '1'], pca: ['done', '2'] });
    expect(columnStep(info, 'qc_pass')).toBe('qc');
    expect(columnStep(info, 'cluster')).toBeNull();
    expect(outputLabel('qc_pass', 'qc', state)).toBe('qc_pass (out of date)');
    expect(outputLabel('X_pca', 'pca', state)).toBe('X_pca');
    expect(outputLabel('cluster', null, state)).toBe('cluster');
    expect(outputLabel('qc_pass', 'qc', null)).toBe('qc_pass');
  });
  it('finds steps that finished since', () => {
    const before = run({ qc: ['done', '1'], pca: [null, null], umap: [null, null] });
    const after = run({ qc: ['done', '3'], pca: ['done', '2'], umap: [null, null] });
    expect(changedSteps(before, after)).toEqual(['qc', 'pca']);
    expect(changedSteps(null, before)).toEqual(['qc']);
    expect(changedSteps(after, after)).toEqual([]);
  });
});

describe('embeddings', () => {
  const info = (embeddings: string[], embedding_steps: Record<string, string> = {}) =>
    ({ embeddings, embedding_steps }) as unknown as DatasetInfo;

  it('says where each is from, by the step the backend reports', () => {
    // The source has its own X_umap_a, so that of the run is shown with its step.
    const names = ['X_umap', 'X_umap_a', 'X_scVI', 'X_umap_a (umap_a)', 'X_pca'];
    const found = info(names, { 'X_umap_a (umap_a)': 'umap_a', X_pca: 'pca' });
    expect(embeddingLabels(found, null)).toEqual({
      X_umap: 'UMAP (from the file)',
      X_umap_a: 'UMAP A (from the file)',
      X_scVI: 'scVI (from the file)',
      'X_umap_a (umap_a)': 'UMAP A (this analysis)',
      X_pca: 'PCA (this analysis)',
    });
  });

  it('says so when it is out of date', () => {
    const state = run({ pca: ['stale', '1'] });
    expect(embeddingLabels(info(['X_pca'], { X_pca: 'pca' }), state)).toEqual({
      X_pca: 'PCA (this analysis, out of date)',
    });
  });

  it('never gives two entries the same text', () => {
    expect(Object.values(embeddingLabels(info(['X_umap', 'umap', 'X_UMAP']), null))).toEqual([
      'X_umap (from the file)',
      'umap (from the file)',
      'X_UMAP (from the file)',
    ]);
  });

  it('keeps a word that every object has as it is stored', () => {
    expect(embeddingLabels(info(['X_constructor']), null)).toEqual({
      X_constructor: 'constructor (from the file)',
    });
  });
});

describe('what a step wrote', () => {
  const found = {
    columns: [
      { name: 'leiden_r1', step: null },
      { name: 'leiden_r1 (clustering)', step: 'clustering' },
      { name: 'leiden_r2', step: 'clustering' },
    ],
    embedding_steps: { 'X_umap_a (umap_a)': 'umap_a' },
  } as unknown as DatasetInfo;

  it('is found by the step, not by its name', () => {
    expect(stepColumn(found, 'clustering', 'leiden_r1')).toBe('leiden_r1 (clustering)');
    expect(stepColumn(found, 'clustering', 'leiden_r2')).toBe('leiden_r2');
    expect(stepColumn(found, 'labels_manual')).toBeUndefined();
    expect(stepEmbedding(found, 'umap_a')).toBe('X_umap_a (umap_a)');
    expect(stepEmbedding(found, 'umap_b')).toBeUndefined();
  });
});
