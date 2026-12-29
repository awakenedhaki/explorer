/** What a dataset opens with, and how a run's outputs are named. */
import type { DatasetInfo, RunState } from '../api/client';

/** The embedding shown first: a UMAP if there is one. */
export function defaultEmbedding(info: DatasetInfo): string | null {
  return info.embeddings.includes('X_umap') ? 'X_umap' : (info.embeddings[0] ?? null);
}

/** The column coloured by first: the clusters if there are any. */
export function defaultColumn(info: DatasetInfo): string | null {
  const names = info.columns.filter((c) => c.kind === 'categorical').map((c) => c.name);
  return names.includes('cluster') ? 'cluster' : (names[0] ?? null);
}

/** The step that wrote a column; null for the source's own, or none. */
export function columnStep(info: DatasetInfo | null, name: string | null): string | null {
  return info?.columns.find((c) => c.name === name)?.step ?? null;
}

/** An output's name for a picker, saying so when it is out of date. */
export function outputLabel(name: string, step: string | null, run: RunState | null): string {
  const stale = step !== null && run?.steps.find((s) => s.name === step)?.outputs === 'stale';
  return stale ? `${name} (out of date)` : name;
}

/** Steps whose outputs differ between two states of a run. */
export function changedSteps(before: RunState | null, after: RunState): string[] {
  const finished = new Map(before?.steps.map((s) => [s.name, s.finished]));
  return after.steps
    .filter((s) => s.finished !== (finished.get(s.name) ?? null))
    .map((s) => s.name);
}
