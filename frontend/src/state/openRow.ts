import {
  neededFirst,
  rowGroups,
  rowOf,
  rowStatus,
  stepsToRun,
  unreviewedRows,
  type Row,
  type RowGroup,
  type RowStatus,
  type Standing,
} from '../lib/stepRows';
import { useLayout } from './layout';
import { settingsChanged, useWorkflow } from './workflow';

export interface RowState {
  row: Row;
  steps: Standing[];
  status: RowStatus;
}

/** Every row of the open analysis as it stands; no groups without one. */
export function useRows(): { title: string; rows: RowState[] }[] {
  const workflow = useWorkflow();
  const { steps, run, queue } = workflow;
  if (run === null) return [];
  const stand = (row: Row): RowState => {
    const standing = row.steps.flatMap((name): Standing[] => {
      const info = steps.find((s) => s.name === name);
      const state = run.steps.find((s) => s.name === name);
      return info && state ? [{ info, state, changed: settingsChanged(workflow, info) }] : [];
    });
    const busy = row.steps.some((s) => queue.includes(s));
    return { row, steps: standing, status: rowStatus(row, standing, busy) };
  };
  return rowGroups(steps).map(({ title, rows }: RowGroup) => ({ title, rows: rows.map(stand) }));
}

export interface OpenRow extends RowState {
  /** What its button runs, in order. */
  toRun: string[];
  /** The row to run before that; undefined if none. */
  needed: Row | undefined;
  /** The rows it reads whose flags were not reviewed, and a key for these results of theirs. */
  unreviewed: { rows: Row[]; key: string };
  /** Whether any step of the analysis is running. */
  busy: boolean;
}

/** The row that is open, or null. */
export function useOpenRow(): OpenRow | null {
  const open = useLayout((s) => s.layout.step);
  const { steps, run, queue } = useWorkflow();
  const rows = useRows().flatMap((g) => g.rows);
  const found = rows.find(({ row }) => open != null && row.steps.includes(open));
  if (run === null || found === undefined) return null;
  const toRun = stepsToRun(found.row, found.steps);
  const needed = neededFirst(toRun, steps, run.steps);
  const inputs = found.steps.flatMap((s) => s.state.unreviewed_inputs);
  return {
    ...found,
    unreviewed: unreviewedRows(found.row, inputs, rowGroups(steps), run.steps),
    toRun,
    needed: rowOf(rowGroups(steps), needed ?? null),
    busy: queue.length > 0 || run.steps.some((s) => s.status === 'running'),
  };
}
