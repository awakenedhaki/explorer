import { Button, ProgressBar } from '@carbon/react';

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
}

/** How a step's job is going, a button to stop it, and what it logged. */
export function JobProgress({ job, onCancel }: Props) {
  const active = job.state === 'queued' || job.state === 'running';
  return (
    <div className="job-progress" data-testid="job-progress">
      {job.state === 'cancelled' ? (
        <p className="summary-hint">Cancelled. Nothing was changed.</p>
      ) : (
        <ProgressBar
          label={TITLES[job.state]}
          helperText={job.error ?? (active ? job.message : '')}
          value={job.progress * 100}
          status={job.state === 'failed' ? 'error' : job.state === 'done' ? 'finished' : 'active'}
        />
      )}
      {active && (
        <Button size="sm" kind="secondary" onClick={onCancel}>
          Cancel
        </Button>
      )}
      {job.log && job.log.length > 0 && (
        <details>
          <summary>Log</summary>
          {/* Focusable, so the keyboard can scroll it. */}
          <pre tabIndex={0} aria-label="Log">
            {job.log.join('\n')}
          </pre>
        </details>
      )}
    </div>
  );
}
