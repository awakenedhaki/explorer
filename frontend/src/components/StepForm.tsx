import { useMemo } from 'react';

import type { StepInfo } from '../api/client';
import { encodeCells } from '../lib/bitmask';
import { formFields } from '../lib/schema';
import { useDataset } from '../state/dataset';
import { useSelection } from '../state/selection';
import { useWorkflow } from '../state/workflow';
import { ParamForm, type Choices } from './ParamForm';

/** The settings of one step. */
export function StepForm({ info, busy }: { info: StepInfo; busy: boolean }) {
  const { steps, forms, tables, regionFiles, setForm, attempt } = useWorkflow();
  const { upload, uploadRegions } = useWorkflow();
  const dataset = useDataset((s) => s.info);
  const sets = useSelection((s) => s.sets);
  const before = steps.slice(0, steps.indexOf(info)).map((s) => s.name);
  /** The name a file gets, or null after showing why it was refused. */
  const add = async (keep: () => Promise<string>) => {
    let name: string | null = null;
    await attempt(async () => {
      name = await keep();
    });
    return name;
  };
  const choices: Choices = {
    tables,
    // A step reads the source and the steps before it.
    cellColumns: (dataset?.columns ?? [])
      .filter((c) => c.kind !== 'unsupported' && (!c.step || before.includes(c.step)))
      .map((c) => c.name),
    layers: dataset?.layers ?? [],
    cellSets: sets.map((s) => s.name),
    cellSet: async (name) => {
      const cells = sets.find((s) => s.name === name)?.cells ?? new Uint32Array();
      return { name, cells: await encodeCells(cells, dataset?.n_obs ?? 0) };
    },
    upload: (file) => add(() => upload(file)),
    samples: dataset?.samples ?? [],
    regionFiles,
    uploadRegions: (file) => add(() => uploadRegions(file)),
  };
  const fields = useMemo(() => formFields(info.parameters), [info]);
  const form = forms[info.name];
  if (form === undefined) return null;
  return (
    <ParamForm
      id={`step-${info.name}`}
      fields={fields}
      values={form.params}
      choices={choices}
      disabled={busy}
      onChange={(params) => setForm(info.name, { ...form, params })}
    />
  );
}
