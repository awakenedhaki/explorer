import { Button, InlineNotification, ProgressBar } from '@carbon/react';

import type { JobStatus } from '../api/client';

const TITLES: Record<JobStatus['state'], string> = {
  queued: 'Waiting to start',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

interface Props {
  job: JobStatus;
  onCancel: () => void;
  /** What runs, if it is one of several. */
  title?: string;
  /** What to try if it failed. */
  advice?: string;
}

/** How a step's job is going, a button to stop it, and what it logged. */
export function JobProgress({ job, onCancel, title, advice }: Props) {
  const active = job.state === 'queued' || job.state === 'running';
  const named = (text: string) => (title ? `${title}: ${text.toLowerCase()}` : text);
  return (
    <div className="job-progress" data-testid="job-progress">
      {job.state === 'cancelled' ? (
        <p className="summary-hint">{named('Cancelled')}. Nothing was changed.</p>
      ) : job.state === 'failed' ? (
        <InlineNotification kind="error" lowContrast hideCloseButton title={named('Failed')}>
          <p>{job.error}</p>
          {advice && <p>{advice}</p>}
        </InlineNotification>
      ) : (
        <ProgressBar
          label={named(TITLES[job.state])}
          helperText={active ? job.message : ''}
          value={job.progress * 100}
          status={job.state === 'done' ? 'finished' : 'active'}
        />
      )}
      {active && (
        <Button size="sm" kind="secondary" onClick={onCancel}>
          Cancel
        </Button>
      )}
      {job.log && job.log.length > 0 && (
        <details>
          <summary>Technical details</summary>
          {/* Focusable, so the keyboard can scroll it. */}
          <pre tabIndex={0} aria-label="Technical details">
            {job.log.join('\n')}
          </pre>
        </details>
      )}
    </div>
  );
}
