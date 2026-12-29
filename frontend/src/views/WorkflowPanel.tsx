import { Button, Tag } from '@carbon/react';

import type { RowStatus } from '../lib/stepRows';
import { openStep, useLayout } from '../state/layout';
import { useRows, type RowState } from '../state/openRow';
import { useWorkflow } from '../state/workflow';

const TAGS = {
  'not run': 'gray',
  'settings changed': 'purple',
  running: 'blue',
  done: 'green',
  'out of date': 'magenta',
  failed: 'red',
} as const satisfies Record<RowStatus, string>;

function RowButton({ row, steps, status }: RowState) {
  const step = useLayout((s) => s.layout.step);
  const open = step != null && row.steps.includes(step);
  const flags = steps.reduce((sum, s) => sum + s.state.flags.length, 0);
  const reviewed = steps.every((s) => s.state.flags.length === 0 || s.state.reviewed !== null);
  return (
    <li>
      <Button
        kind="ghost"
        size="sm"
        className="step-row"
        aria-current={open ? 'step' : undefined}
        onClick={() => openStep(row.steps[0] ?? row.name)}
      >
        <span>{row.title}</span>
        <span className="step-row-state">
          <Tag size="sm" type={TAGS[status]}>
            {status}
          </Tag>
          {flags > 0 && (
            <span>
              {flags === 1 ? '1 flag' : `${flags} flags`}
              {reviewed && ', reviewed'}
            </span>
          )}
        </span>
      </Button>
    </li>
  );
}

/** The steps of the open analysis, in groups. Opening one shows it on the right and in the centre. */
export function WorkflowPanel() {
  const run = useWorkflow((s) => s.run);
  const groups = useRows();
  const change = useLayout((s) => s.change);
  return (
    <section className="workflow-panel" aria-label="Workflow">
      {run === null && (
        <>
          <p className="summary-hint">
            Create an analysis to start. Its results are kept apart from your data, which is never
            changed.
          </p>
          <Button size="sm" kind="tertiary" onClick={() => change({ left_tab: 'project' })}>
            Go to analyses
          </Button>
        </>
      )}
      {groups.map(({ title, rows }) => (
        <div key={title}>
          <h2 id={`steps-${title}`}>{title}</h2>
          <ul className="step-rows" aria-labelledby={`steps-${title}`}>
            {rows.map((state) => (
              <RowButton key={state.row.name} {...state} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
