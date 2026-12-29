import {
  Accordion,
  AccordionItem,
  Button,
  InlineNotification,
  NumberInput,
  Tag,
} from '@carbon/react';
import { useMemo } from 'react';

import type { StepInfo, StepState } from '../api/client';
import { JobProgress } from '../components/JobProgress';
import { ParamForm, type Choices } from '../components/ParamForm';
import { ReadingNote } from '../components/ReadingNote';
import { RunImages } from '../components/RunImages';
import { StepDiagnostic } from '../diagnostics/StepDiagnostic';
import { encodeCells } from '../lib/bitmask';
import { formFields } from '../lib/schema';
import { useDataset } from '../state/dataset';
import { useSelection } from '../state/selection';
import { useLayout } from '../state/layout';
import { useWorkflow } from '../state/workflow';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const TAGS = {
  'not run': 'gray',
  running: 'blue',
  done: 'green',
  stale: 'magenta',
  failed: 'red',
} as const satisfies Record<StepState['status'], string>;

/** One step: its advice, its parameters and its progress. */
function StepBody({ info, state, busy }: { info: StepInfo; state: StepState; busy: boolean }) {
  const { steps, run, forms, tables, regionFiles, setForm, start, cancel, attempt } = useWorkflow();
  const { upload, uploadRegions } = useWorkflow();
  const dataset = useDataset((s) => s.info);
  const sets = useSelection((s) => s.sets);
  const before = steps.slice(0, steps.indexOf(info)).map((s) => s.name);
  /** The name a file gets, or null after showing why it was refused. */
  const add = async (keep: () => Promise<string>) => {
    let name: string | null = null;
    await attempt(async () => {
      name = await keep();
    });
    return name;
  };
  const choices: Choices = {
    tables,
    // A step reads the source and the steps before it.
    cellColumns: (dataset?.columns ?? [])
      .filter((c) => c.kind !== 'unsupported' && (!c.step || before.includes(c.step)))
      .map((c) => c.name),
    layers: dataset?.layers ?? [],
    cellSets: sets.map((s) => s.name),
    cellSet: async (name) => {
      const cells = sets.find((s) => s.name === name)?.cells ?? new Uint32Array();
      return { name, cells: await encodeCells(cells, dataset?.n_obs ?? 0) };
    },
    upload: (file) => add(() => upload(file)),
    samples: dataset?.samples ?? [],
    regionFiles,
    uploadRegions: (file) => add(() => uploadRegions(file)),
  };
  const fields = useMemo(() => formFields(info.parameters), [info]);
  const form = forms[info.name];
  if (form === undefined) return null;
  const { job, flags, finished, outputs } = state;
  const id = `step-${info.name}`;
  return (
    <div className="workflow-step">
      {info.depends_on.length > 0 && (
        <p className="summary-hint">
          Uses:{' '}
          {info.depends_on
            .map((name) => steps.find((s) => s.name === name)?.title ?? name)
            .join(', ')}
          .
        </p>
      )}
      {outputs === 'stale' && (
        <p className="workflow-stale">
          An earlier step has been run again since. These results are out of date until you run this
          step again.
        </p>
      )}
      {info.name === 'regions' && <RunImages id={`${id}-images`} />}
      <ParamForm
        id={id}
        fields={fields}
        values={form.params}
        choices={choices}
        disabled={busy}
        onChange={(params) => setForm(info.name, { ...form, params })}
      />
      {info.random && (
        <NumberInput
          id={`${id}-seed`}
          size="sm"
          label="Random seed"
          helperText="The same seed gives the same result."
          min={0}
          max={2 ** 32 - 1}
          disabled={busy}
          value={form.seed}
          onChange={(_, { value }) => setForm(info.name, { ...form, seed: Number(value) })}
        />
      )}
      <Button size="sm" disabled={busy} onClick={() => void attempt(() => start(info.name))}>
        {outputs === null ? 'Run' : 'Run again'}
      </Button>
      {job && job.state !== 'done' && (
        <JobProgress job={job} onCancel={() => void attempt(() => cancel(info.name))} />
      )}
      {finished && (
        <p className="summary-hint">Results from {dateTime.format(new Date(finished))}.</p>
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
      {run && finished && <ReadingNote step={info.name} />}
      {run && finished && <StepDiagnostic key={finished} run={run.name} step={info.name} />}
    </div>
  );
}

/** The steps of the open analysis, in order. */
export function WorkflowPanel() {
  const { steps, run, memory } = useWorkflow();
  const open = useLayout((s) => s.layout.step);
  const change = useLayout((s) => s.change);
  const busy = run?.steps.some((s) => s.status === 'running') ?? false;
  return (
    <section className="workflow-panel" aria-label="Workflow">
      {run === null ? (
        <>
          <p className="summary-hint">
            Create an analysis to start. Its results are kept apart from your data, which is never
            changed.
          </p>
          <Button size="sm" kind="tertiary" onClick={() => change({ left_tab: 'project' })}>
            Go to analyses
          </Button>
        </>
      ) : (
        <>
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
          <Accordion size="sm">
            {steps.map((info) => {
              const state = run.steps.find((s) => s.name === info.name);
              return (
                state && (
                  <AccordionItem
                    key={info.name}
                    open={open === info.name}
                    onHeadingClick={({ isOpen }) => change({ step: isOpen ? info.name : null })}
                    title={
                      <span className="workflow-step-title">
                        {info.title}
                        <Tag size="sm" type={TAGS[state.status]}>
                          {state.status}
                        </Tag>
                      </span>
                    }
                  >
                    <StepBody info={info} state={state} busy={busy} />
                  </AccordionItem>
                )
              );
            })}
          </Accordion>
        </>
      )}
    </section>
  );
}
