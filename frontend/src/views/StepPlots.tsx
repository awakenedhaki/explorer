import { Button, InlineNotification } from '@carbon/react';

import { StepDiagnostic } from '../diagnostics/StepDiagnostic';
import { rowGroups, rowOf, type RowGroup, type Standing } from '../lib/stepRows';
import { openStep } from '../state/layout';
import { useOpenRow } from '../state/openRow';
import { useWorkflow } from '../state/workflow';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const TRANSFORM = 'transform:';

/** What was made again since a step ran, in words. */
function changedSince(inputs: readonly string[], groups: readonly RowGroup[]): string {
  const names = inputs.map((name) =>
    name.startsWith(TRANSFORM)
      ? `the placement of image “${name.slice(TRANSFORM.length)}”`
      : (rowOf(groups, name)?.title ?? name),
  );
  return [...new Set(names)].join(', ');
}

/** What one step found: how current it is, what to look at, and its plots. */
function StepResults({ step, several }: { step: Standing; several: boolean }) {
  const { run, steps, queue, revert } = useWorkflow();
  const { info, state, changed } = step;
  const { finished, flags, outputs, status } = state;
  if (run === null || finished === null) return null;
  return (
    <section className="step-results" aria-label={info.title}>
      {several && <h3>{info.title}</h3>}
      <p className="summary-hint">Results from {dateTime.format(new Date(finished))}.</p>
      {status === 'failed' && (
        <p className="step-notice">The last run failed. These are the results from before it.</p>
      )}
      {outputs === 'stale' && (
        <p className="step-notice" data-testid="out-of-date">
          Out of date. Changed since then: {changedSince(state.changed_inputs, rowGroups(steps))}.
          Run this step again to bring it up to date.
        </p>
      )}
      {changed && (
        <div className="step-notice" data-testid="settings-changed">
          These results come from earlier settings.{' '}
          <Button
            size="sm"
            kind="ghost"
            disabled={queue.length > 0}
            onClick={() => revert(info.name)}
          >
            Go back to those settings
          </Button>
        </div>
      )}
      {flags.map((flag) => (
        <InlineNotification
          key={flag.code}
          kind={flag.level}
          lowContrast
          hideCloseButton
          title={flag.level === 'info' ? 'Note' : 'Check'}
          subtitle={flag.message}
        />
      ))}
      <StepDiagnostic key={finished} run={run.name} step={info.name} />
    </section>
  );
}

/** The plots of the open row, or what they will be. */
export function StepPlots() {
  const open = useOpenRow();
  if (open === null) return null;
  const { row, steps, status, needed } = open;
  const none = steps.every((s) => s.state.outputs === null);
  return (
    <section className="step-plots" aria-label={`${row.title}: results`}>
      <h2>{row.title}</h2>
      {none && (
        <div data-testid="not-run">
          <p>
            {status === 'running'
              ? 'Running.'
              : status === 'failed'
                ? 'This step failed. The reason is in the Step tab, under the button.'
                : 'Not run yet.'}{' '}
            This will show {row.shows}.
          </p>
          {needed && (
            <p>
              It needs {needed.title} first.{' '}
              <Button size="sm" kind="ghost" onClick={() => openStep(needed.steps[0] ?? '')}>
                Open {needed.title}
              </Button>
            </p>
          )}
        </div>
      )}
      {steps.map((step) => (
        <StepResults key={step.info.name} step={step} several={steps.length > 1} />
      ))}
    </section>
  );
}
