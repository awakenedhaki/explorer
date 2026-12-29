import type { Check, Diagnostic, StepInfo, StepRecord, StepState } from '../api/client';
import { ReadingNote } from '../components/ReadingNote';
import { CHARTS } from '../diagnostics/registry';
import { checksHeading, inOrder } from '../lib/checks';
import { parameterRows } from '../lib/parameters';

export interface ReportStep {
  info: StepInfo;
  state: StepState;
  record: StepRecord;
  /** What its diagnostic found; the data are in the step's own shape. */
  diagnostic: Diagnostic;
}

export interface ReportHead {
  run: string;
  dataset: string;
  checksum: string;
  cells: number;
  genes: number;
  created: string;
  /** When the report was made. */
  written: string;
}

interface Props {
  head: ReportHead;
  steps: ReportStep[];
  /** Titles of the steps without results. */
  missing: string[];
  css: string;
}

const number = new Intl.NumberFormat();
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const date = (text: string) => dateTime.format(new Date(text));
/** Lets the file load nothing, wherever it is opened. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'";

/** A run as one page that needs no other file, no script and no network. */
export function RunReport({ head, steps, missing, css }: Props) {
  const versions = Object.entries(steps.at(-1)?.record.versions ?? {});
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="Content-Security-Policy" content={POLICY} />
        <meta name="viewport" content="width=device-width" />
        <title>{`${head.run}: analysis report`}</title>
        <style dangerouslySetInnerHTML={{ __html: css }} />
      </head>
      <body>
        <main>
          <h1>Analysis run {head.run}</h1>
          <Facts
            rows={[
              ['Dataset', head.dataset],
              ['Checksum', head.checksum],
              ['Size', `${number.format(head.cells)} cells, ${number.format(head.genes)} genes`],
              ['Run created', date(head.created)],
              ['Report written', date(head.written)],
              ['Not run', missing.join(', ') || 'none'],
            ]}
          />
          <p>
            Notes and warnings advise. They do not show that a result is right, and their absence
            does not either.
          </p>
          <nav aria-label="Steps">
            <ul>
              {steps.map(({ info, state }) => (
                <li key={info.name}>
                  <a href={`#${info.name}`}>{info.title}</a>
                  {state.outputs === 'stale' && ' (out of date)'}
                </li>
              ))}
            </ul>
          </nav>
          <h2>Steps</h2>
          {steps.map((step) => (
            <Step key={step.info.name} {...step} />
          ))}
          <section className="report-step">
            <h2>Versions</h2>
            <Facts rows={versions.map(([name, version]) => [name, version ?? 'not installed'])} />
          </section>
        </main>
      </body>
    </html>
  );
}

function Step({ info, state, record, diagnostic }: ReportStep) {
  const Chart = CHARTS[info.name];
  return (
    <section className="report-step" id={info.name}>
      <h3>{info.title}</h3>
      {state.outputs === 'stale' && (
        <p className="report-flag warning">
          <strong>Out of date.</strong> An earlier step has been run again since.
        </p>
      )}
      <Checks checks={diagnostic.checks} reviewed={state.reviewed} />
      <details>
        <summary>Parameters</summary>
        <Facts
          rows={[
            ...parameterRows(record.parameters),
            ...(info.random ? [['Random seed', String(record.seed)] as const] : []),
            ['Finished', date(record.finished)],
          ]}
        />
      </details>
      <ReadingNote step={info.name} />
      {Chart && <Chart data={diagnostic.data as never} />}
    </section>
  );
}

/** Everything that was looked at, flagged or not. */
function Checks({ checks, reviewed }: { checks: Check[]; reviewed: string | null }) {
  if (checks.length === 0) return null;
  const ordered = inOrder(checks);
  const flags = ordered.filter((c) => c.level !== 'none');
  return (
    <>
      <h4>Checks: {checksHeading(checks)}</h4>
      {flags.length > 0 && (
        <p>{reviewed === null ? 'Not marked as reviewed.' : `Reviewed ${date(reviewed)}.`}</p>
      )}
      {flags.map((flag) => (
        <p key={flag.code} className={`report-flag ${flag.level}`}>
          <strong>
            {flag.level === 'info' ? 'Note' : 'Warning'}. {flag.title}.
          </strong>{' '}
          {flag.message}
        </p>
      ))}
      <ul>
        {ordered.slice(flags.length).map((check) => (
          <li key={check.code}>
            {check.title}. {check.message}
          </li>
        ))}
      </ul>
    </>
  );
}

function Facts({ rows }: { rows: (readonly [string, string])[] }) {
  return (
    <table className="report-facts">
      <tbody>
        {rows.map(([name, value], i) => (
          <tr key={i}>
            <th scope="row">{name}</th>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
