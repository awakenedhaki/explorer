import { Button, Dropdown, TextInput } from '@carbon/react';
import { useState } from 'react';

import { useLayout } from '../state/layout';
import { useWorkflow } from '../state/workflow';

const SOURCE = '(none: the source only)';

/** Choose or create an analysis. */
export function AnalysisPicker() {
  const { runs, run, create, open, attempt } = useWorkflow();
  const change = useLayout((s) => s.change);
  const [name, setName] = useState('');
  const path = runs.find((r) => r.name === run?.name)?.path;
  const submit = () =>
    void attempt(async () => {
      await create(name.trim());
      setName('');
      change({ left_tab: 'workflow' }); // where its steps are
    });
  return (
    <>
      <Dropdown
        id="run-picker"
        size="sm"
        titleText="Analysis"
        label="Choose an analysis"
        helperText={path && `Kept in ${path}`}
        items={[SOURCE, ...runs.map((r) => r.name)]}
        selectedItem={run?.name ?? SOURCE}
        onChange={({ selectedItem }) =>
          void attempt(() => open(selectedItem === SOURCE ? null : selectedItem))
        }
      />
      <div className="new-run">
        <TextInput
          id="run-name"
          size="sm"
          labelText="New analysis"
          placeholder={`analysis-${runs.length + 1}`}
          value={name}
          onChange={({ target }) => setName(target.value)}
          onKeyDown={({ key }) => key === 'Enter' && name.trim() !== '' && submit()}
        />
        <Button size="sm" kind="secondary" disabled={name.trim() === ''} onClick={submit}>
          Create
        </Button>
      </div>
    </>
  );
}
