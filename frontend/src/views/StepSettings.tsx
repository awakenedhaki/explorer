import { Accordion, AccordionItem, Button, NumberInput } from '@carbon/react';

import type { StepInfo, StepState } from '../api/client';
import { JobProgress } from '../components/JobProgress';
import { ReadingNote } from '../components/ReadingNote';
import { RunImages } from '../components/RunImages';
import { UnreviewedInputs } from '../components/UnreviewedInputs';
import { WorkflowError } from '../components/WorkflowError';
import { StepChecks } from '../components/StepChecks';
import { StepForm } from '../components/StepForm';
import { rowGroups, rowOf } from '../lib/stepRows';
import { openStep } from '../state/layout';
import { useOpenRow, type OpenRow } from '../state/openRow';
import { useWorkflow } from '../state/workflow';

/** What to try after a step failed. */
function advice({ job }: StepState): string {
  return job?.error?.includes('out of memory')
    ? 'Close other programs, or give each step less memory to plan with, under Advanced.'
    : 'Change the settings and run it again.';
}

/** The rows a step reads, each once. */
function Uses({ info }: { info: StepInfo }) {
  const groups = rowGroups(useWorkflow((s) => s.steps));
  const own = rowOf(groups, info.name);
  const rows = info.depends_on.map((name) => rowOf(groups, name)).filter((row) => row !== own);
  const titles = new Set(rows.flatMap((row) => row?.title ?? []));
  if (titles.size === 0) return null;
  return <p className="summary-hint">Uses: {[...titles].join(', ')}.</p>;
}

/** Memory and seeds, closed at first; their values show all the same. */
function Advanced({ steps, busy }: OpenRow) {
  const { memory, forms, setForm } = useWorkflow();
  const random = steps.map((s) => s.info).filter((info) => info.random);
  const label = (text: string, info: StepInfo) =>
    random.length > 1 ? `${text} of ${info.title}` : text;
  return (
    <div className="step-advanced">
      <Accordion size="sm">
        <AccordionItem title="Advanced">
          <div className="param-form">
            <NumberInput
              id="memory-budget"
              size="sm"
              label="Memory for each step (GB)"
              helperText="Less is slower. It does not change the results."
              min={0.25}
              max={1024}
              disabled={busy}
              value={memory}
              onChange={(_, { value }) => useWorkflow.setState({ memory: Number(value) })}
            />
            {random.map((info) => {
              const form = forms[info.name];
              return (
                form && (
                  <NumberInput
                    key={info.name}
                    id={`step-${info.name}-seed`}
                    size="sm"
                    label={label('Random seed', info)}
                    helperText="The same seed gives the same result."
                    min={0}
                    max={2 ** 32 - 1}
                    disabled={busy}
                    value={form.seed}
                    onChange={(_, { value }) =>
                      setForm(info.name, { ...form, seed: Number(value) })
                    }
                  />
                )
              );
            })}
          </div>
        </AccordionItem>
      </Accordion>
      <p className="summary-hint" data-testid="advanced-values">
        {[
          `Memory: ${memory} GB`,
          ...random.map((info) => `${label('Random seed', info)}: ${forms[info.name]?.seed ?? 0}`),
        ].join('. ')}
        .
      </p>
    </div>
  );
}

/** The settings of the open row, the button that runs it, and how that goes. */
export function StepSettings() {
  const open = useOpenRow();
  const { steps: all, run, start, cancel, attempt } = useWorkflow();
  if (open === null) {
    return <p className="summary-hint">Open a step in the Workflow tab to see its settings.</p>;
  }
  const { row, steps, toRun, needed, busy } = open;
  const several = steps.length > 1;
  const titles = toRun.map((name) => all.find((s) => s.name === name)?.title ?? name);
  const again = steps.some((s) => toRun.includes(s.info.name) && s.state.outputs !== null);
  return (
    <section className="step-settings" aria-label={`${row.title}: settings`}>
      <div className="step-head">
        <h2>{row.title}</h2>
        <Button
          size="sm"
          disabled={busy || needed !== undefined}
          onClick={() => void attempt(() => start(toRun))}
        >
          {again ? 'Run again' : 'Run'}
        </Button>
        {several && <p className="summary-hint">Runs {titles.join(', then ')}.</p>}
        {needed && (
          <p className="summary-hint" data-testid="needed-first">
            Run {needed.title} first.{' '}
            <Button size="sm" kind="ghost" onClick={() => openStep(needed.steps[0] ?? '')}>
              Open {needed.title}
            </Button>
          </p>
        )}
        <UnreviewedInputs {...open} />
        <WorkflowError panel="right" />
        {steps.map(
          ({ info, state }) =>
            state.job &&
            state.job.state !== 'done' && (
              <JobProgress
                key={info.name}
                job={state.job}
                title={several ? info.title : undefined}
                advice={advice(state)}
                onCancel={() => void attempt(cancel)}
              />
            ),
        )}
      </div>
      <div className="step-body">
        {run !== null &&
          steps.map(
            ({ info, state }) =>
              state.finished !== null && (
                <StepChecks
                  key={`${run.name} ${info.name} ${state.finished}`}
                  run={run.name}
                  info={info}
                  state={state}
                  finished={state.finished}
                  several={several}
                />
              ),
          )}
        {steps.map(({ info }) => (
          <div key={info.name} className="workflow-step">
            {several && <h3>{info.title}</h3>}
            <Uses info={info} />
            {info.name === 'regions' && <RunImages id="step-regions-images" />}
            <StepForm info={info} busy={busy} />
          </div>
        ))}
        <Advanced {...open} />
        {steps.map(({ info }) => (
          <div key={info.name}>
            {several && <p className="summary-hint">{info.title}</p>}
            <ReadingNote step={info.name} />
          </div>
        ))}
      </div>
    </section>
  );
}
