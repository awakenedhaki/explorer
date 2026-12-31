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

// A Map, since a word of a stored name may be one such as `constructor`.
const METHODS = new Map([
  ['umap', 'UMAP'],
  ['pca', 'PCA'],
  ['tsne', 't-SNE'],
]);

/** `X_umap_a` as `UMAP A`; words that are not known stay as they are stored. */
function embeddingName(stored: string): string {
  return stored
    .replace(/^X_/, '')
    .split('_')
    .map(
      (word) =>
        METHODS.get(word.toLowerCase()) ?? (/^[ab]$/.test(word) ? word.toUpperCase() : word),
    )
    .join(' ');
}

/** A picker's text for each embedding, saying where it is from. No two are the same. */
export function embeddingLabels(
  info: DatasetInfo | null,
  run: RunState | null,
): Record<string, string> {
  const entries = (info?.embeddings ?? []).map((name) => {
    const step = info?.embedding_steps[name] ?? null;
    // Shown with its step when the source has the same name.
    const stored = step === null ? name : name.replace(` (${step})`, '');
    const from = step === null ? 'from the file' : 'this analysis';
    const stale = isStale(step, run) ? ', out of date' : '';
    return { name, short: embeddingName(stored), from: `${from}${stale}` };
  });
  const texts = entries.map(({ short, from }) => `${short} (${from})`);
  return Object.fromEntries(
    entries.map(({ name, from }, i) => {
      const text = texts[i] as string;
      // Such as `X_umap` and `umap` in one file: then the stored name tells them apart.
      const twice = texts.indexOf(text) !== texts.lastIndexOf(text);
      return [name, twice ? `${name} (${from})` : text];
    }),
  );
}

/** The step that wrote a column; null for the source's own, or none. */
export function columnStep(info: DatasetInfo | null, name: string | null): string | null {
  return info?.columns.find((c) => c.name === name)?.step ?? null;
}

/**
 * The column a step wrote, by the step the backend reports. With `name`, the one
 * of that name, which is shown with the step when the source has the same.
 */
export function stepColumn(
  info: Pick<DatasetInfo, 'columns'>,
  step: string,
  name?: string,
): string | undefined {
  return info.columns.find(
    (c) =>
      c.step === step && (name === undefined || c.name === name || c.name === `${name} (${step})`),
  )?.name;
}

/** The embedding a step wrote, by the step the backend reports. */
export function stepEmbedding(info: DatasetInfo, step: string): string | undefined {
  return Object.entries(info.embedding_steps).find(([, by]) => by === step)?.[0];
}

/** An output's name for a picker, saying so when it is out of date. */
export function outputLabel(name: string, step: string | null, run: RunState | null): string {
  return isStale(step, run) ? `${name} (out of date)` : name;
}

function isStale(step: string | null, run: RunState | null): boolean {
  return step !== null && run?.steps.find((s) => s.name === step)?.outputs === 'stale';
}

/** Steps whose outputs differ between two states of a run. */
export function changedSteps(before: RunState | null, after: RunState): string[] {
  const finished = new Map(before?.steps.map((s) => [s.name, s.finished]));
  return after.steps
    .filter((s) => s.finished !== (finished.get(s.name) ?? null))
    .map((s) => s.name);
}
