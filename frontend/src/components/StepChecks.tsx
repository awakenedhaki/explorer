import { Button } from '@carbon/react';
import { Information, WarningAlt } from '@carbon/icons-react';

import type { StepInfo, StepState } from '../api/client';
import { useDiagnostic } from '../diagnostics/useDiagnostic';
import { checksHeading, inOrder } from '../lib/checks';
import { useWorkflow } from '../state/workflow';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

interface Props {
  run: string;
  info: StepInfo;
  state: StepState;
  finished: string;
  /** Whether the row has another step, so that this one is named. */
  several: boolean;
}

/**
 * Everything that was looked at in a step's results, flagged or not, and
 * whether the user has reviewed the flags. Give it a new key when the step is
 * run again.
 */
export function StepChecks({ run, info, state, finished, several }: Props) {
  const { diagnostic, error } = useDiagnostic(run, info.name, finished);
  const { review, attempt } = useWorkflow();
  if (error !== null) return <p className="selection-error">{error}</p>;
  if (diagnostic === null || diagnostic.checks.length === 0) return null;
  const checks = inOrder(diagnostic.checks);
  const flagged = checks.some((c) => c.level !== 'none');
  return (
    <section className="step-checks" aria-label={`${info.title}: checks`}>
      <h3>
        {several ? `${info.title}: checks` : 'Checks'}
        <span className="checks-count">{checksHeading(checks)}</span>
      </h3>
      {!flagged && (
        <p className="summary-hint">This does not show that the result is right. See the plots.</p>
      )}
      <ul>
        {checks.map(({ code, title, message, level }) => (
          <li key={code} data-level={level}>
            {level === 'none' ? (
              <details>
                <summary>{title}</summary>
                <p>{message}</p>
              </details>
            ) : (
              <div className={`check ${level}`}>
                {level === 'warning' ? (
                  <WarningAlt aria-label="Warning" role="img" />
                ) : (
                  <Information aria-label="Note" role="img" />
                )}
                <div>
                  <strong>{title}</strong>
                  <p>{message}</p>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {flagged && (
        <div className="review">
          {state.reviewed !== null && (
            <p className="summary-hint">Reviewed {dateTime.format(new Date(state.reviewed))}.</p>
          )}
          <Button
            size="sm"
            kind={state.reviewed === null ? 'tertiary' : 'ghost'}
            onClick={() => void attempt(() => review(info.name, state.reviewed === null))}
          >
            {state.reviewed === null ? 'Mark as reviewed' : 'Take back'}
          </Button>
        </div>
      )}
    </section>
  );
}
