import { MenuButton, MenuItem } from '@carbon/react';
import { useState } from 'react';

import { fetchScript, type RunState } from '../api/client';
import { downloadBlob } from '../lib/download';
import { useWorkflow } from '../state/workflow';

/** Download a run as a script that repeats it, or as a report to read. */
export function RunExport({ run }: { run: RunState }) {
  const attempt = useWorkflow((s) => s.attempt);
  const [busy, setBusy] = useState(false);
  const outputs = run.steps.map((s) => s.outputs);
  const save = (make: () => Promise<Blob>, name: string) =>
    void attempt(async () => {
      setBusy(true);
      try {
        downloadBlob(await make(), name);
      } finally {
        setBusy(false);
      }
    });
  return (
    <MenuButton
      size="sm"
      kind="tertiary"
      label={busy ? 'Exporting…' : 'Export run'}
      disabled={busy || outputs.every((o) => o === null)}
    >
      <MenuItem
        label="Python script"
        disabled={!outputs.includes('done')}
        onClick={() => save(() => fetchScript(run.name), `${run.name}.py`)}
      />
      <MenuItem
        label="HTML report"
        onClick={() =>
          save(async () => {
            const { buildReport } = await import('../report/build');
            return buildReport(run.name);
          }, `${run.name}-report.html`)
        }
      />
    </MenuButton>
  );
}
