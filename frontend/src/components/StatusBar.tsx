import { useWindow } from '../state/commands';
import { useEngine } from '../state/engine';
import { useImages } from '../state/images';
import { useSession } from '../state/session';
import { useSummaries } from '../state/summaries';
import { useWorkflow } from '../state/workflow';

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const ENGINE = {
  starting: 'Connecting to the analysis engine…',
  ready: 'Analysis engine ready',
  lost: 'The analysis engine does not answer. Trying again…',
};

/** What is being done now, and how far it is; null when nothing is. */
function useRunning(): string | null {
  const { run, steps } = useWorkflow();
  const ranking = useSummaries((s) => s.job);
  const copying = useImages((s) => s.job);
  const saving = useWindow((s) => s.saving);
  const step = run?.steps.find((s) => s.status === 'running');
  const title = steps.find((s) => s.name === step?.name)?.title ?? 'A step';
  const jobs = [
    { what: title, job: step?.job },
    { what: 'Ranking genes', job: ranking },
    { what: 'Adding an image', job: copying },
  ];
  for (const { what, job } of jobs) {
    if (job?.state === 'queued') return `${what}: waiting to start`;
    if (job?.state === 'running') return `${what}: ${Math.round(job.progress * 100)}%`;
  }
  return saving && `${saving}…`;
}

/** The engine, the running job, and whether changes are saved. */
export function StatusBar() {
  const { status: engine, refused } = useEngine();
  const running = useRunning();
  const { savedAt, unsaved } = useSession();
  return (
    <footer className="status-bar" aria-label="Status">
      <span role="status">{!refused && ENGINE[engine]}</span>
      {running && <span data-testid="running-job">{running}</span>}
      <span className="status-saved" role="status" data-testid="session-saved">
        {unsaved
          ? 'Changes not saved yet'
          : savedAt && `Session saved ${time.format(new Date(savedAt))}`}
      </span>
    </footer>
  );
}
