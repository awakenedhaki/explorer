/** The rows of the Workflow tab: which steps are behind each, and how it stands. */
import type { StepInfo, StepState } from '../api/client';

export interface Row {
  name: string;
  title: string;
  /** The steps behind it, in the order they run. */
  steps: readonly string[];
  /** What is shown once it has been run. */
  shows: string;
  /** Each step runs only if its settings were given: without them, it has nothing to do. */
  optional?: boolean;
}

export interface RowGroup {
  title: string;
  rows: readonly Row[];
}

const one = (name: string, title: string, shows: string): Row => ({
  name,
  title,
  steps: [name],
  shows,
});

const GROUPS: readonly RowGroup[] = [
  {
    title: 'Prepare',
    rows: [
      one(
        'sample_metadata',
        'Sample metadata',
        'how many cells and samples of your tables were matched',
      ),
      one('regions', 'Regions', 'how many cells are in each region, and in none'),
      one('qc', 'Quality control', 'the cells removed in each sample, and the limits used'),
      one('normalise', 'Normalisation', 'the size factors of each sample'),
      one('features', 'Variable genes', 'the genes chosen, against how much each varies'),
    ],
  },
  {
    title: 'Structure',
    rows: [
      one('pca', 'Principal components', 'how much each component explains, and its genes'),
      {
        name: 'graph',
        title: 'Graph and clusters',
        steps: ['neighbours', 'clustering'],
        shows: 'the graph of similar cells, and the clusters at each resolution',
      },
      {
        name: 'umap',
        title: 'UMAP',
        steps: ['umap_a', 'umap_b'],
        shows: 'a layout of the cells, and a second one if you change the settings of UMAP B',
        optional: true,
      },
    ],
  },
  {
    title: 'Interpret',
    rows: [
      {
        name: 'markers',
        title: 'Markers and labels',
        steps: ['markers', 'labels_manual'],
        shows: 'the genes that mark each group, by effect size, and the labels you give',
        optional: true,
      },
      one('de', 'Compare conditions', 'the genes that differ between conditions, by sample'),
    ],
  },
];

/** The groups with the steps there are. A step without a row gets its own, under "Other". */
export function rowGroups(steps: readonly StepInfo[]): RowGroup[] {
  const names = new Set(steps.map((s) => s.name));
  const known = new Set(GROUPS.flatMap((g) => g.rows.flatMap((r) => r.steps)));
  const groups = GROUPS.map(({ title, rows }) => ({
    title,
    rows: rows
      .map((row) => ({ ...row, steps: row.steps.filter((s) => names.has(s)) }))
      .filter((row) => row.steps.length > 0),
  }));
  const others = steps
    .filter((s) => !known.has(s.name))
    .map((s) => one(s.name, s.title, 'its results'));
  return [...groups, { title: 'Other', rows: others }].filter((g) => g.rows.length > 0);
}

/** The row that a step is behind. */
export const rowOf = (groups: readonly RowGroup[], step: string | null): Row | undefined =>
  groups.flatMap((g) => g.rows).find((row) => step !== null && row.steps.includes(step));

export type RowStatus =
  'not run' | 'settings changed' | 'running' | 'done' | 'out of date' | 'failed';

/** A step as it stands, and whether its form differs from what it last ran with. */
export interface Standing {
  info: StepInfo;
  state: StepState;
  changed: boolean;
}

/** How a row stands: what most needs attention among its steps. */
export function rowStatus(row: Row, steps: readonly Standing[], busy = false): RowStatus {
  if (busy || steps.some((s) => s.state.status === 'running')) return 'running';
  if (steps.some((s) => s.state.status === 'failed')) return 'failed';
  const missing = steps.filter((s) => s.state.outputs === null);
  if (missing.length > (row.optional ? steps.length - 1 : 0)) return 'not run';
  if (steps.some((s) => s.state.outputs === 'stale')) return 'out of date';
  return steps.some((s) => s.changed && s.state.outputs !== null) ? 'settings changed' : 'done';
}

/**
 * The steps a row's button runs, in order: those without results that match
 * their settings, and those that read one of them. If there are none, those
 * that have results, or the first.
 */
export function stepsToRun(row: Row, steps: readonly Standing[]): string[] {
  const chosen: string[] = [];
  for (const { info, state, changed } of steps) {
    const left = row.optional && state.outputs === null;
    const due = changed || (!left && (state.outputs !== 'done' || state.status === 'failed'));
    if (due || info.depends_on.some((name) => chosen.includes(name))) chosen.push(info.name);
  }
  if (chosen.length > 0) return chosen;
  const again = steps.filter((s) => s.state.outputs !== null);
  return (again.length > 0 ? again : steps.slice(0, 1)).map((s) => s.info.name);
}

/** The first step that must be run before these can be; undefined if none. */
export function neededFirst(
  run: readonly string[],
  all: readonly StepInfo[],
  states: readonly StepState[],
): string | undefined {
  const reads = new Set(all.filter((s) => run.includes(s.name)).flatMap((s) => s.depends_on));
  return all.find(
    ({ name }) =>
      reads.has(name) &&
      !run.includes(name) &&
      states.find((s) => s.name === name)?.outputs !== 'done',
  )?.name;
}

/** Whether two values are the same as JSON, whatever the order of their keys. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length && keys.every((k) => k in y && sameValue(x[k], y[k]))
  );
}

/**
 * The rows of steps whose flags were not reviewed, without the row that reads them.
 *
 * The key changes when one of those steps is run again.
 */
export function unreviewedRows(
  reader: Row,
  steps: readonly string[],
  groups: readonly RowGroup[],
  states: readonly StepState[],
): { rows: Row[]; key: string } {
  const others = [...new Set(steps)].filter((step) => !reader.steps.includes(step));
  const rows = others.flatMap((step) => rowOf(groups, step) ?? []);
  const finished = others.map((step) => states.find((s) => s.name === step)?.finished);
  return { rows: [...new Set(rows)], key: others.map((s, i) => `${s} ${finished[i]}`).join() };
}
