import { columnStep, outputLabel } from '../lib/outputs';
import { useDataset } from './dataset';
import { useWorkflow } from './workflow';

/** Labels for pickers of columns and embeddings, which mark outputs that are out of date. */
export function useOutputLabels() {
  const info = useDataset((s) => s.info);
  const run = useWorkflow((s) => s.run);
  return {
    column: (name: string | null) =>
      name === null ? '' : outputLabel(name, columnStep(info, name), run),
    embedding: (name: string | null) =>
      name === null ? '' : outputLabel(name, info?.embedding_steps[name] ?? null, run),
  };
}
