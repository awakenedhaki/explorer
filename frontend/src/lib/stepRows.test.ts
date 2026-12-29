import { describe, expect, it, test } from 'vitest';

import type { StepInfo, StepState } from '../api/client';
import {
  neededFirst,
  rowGroups,
  rowOf,
  rowStatus,
  sameValue,
  stepsToRun,
  unreviewedRows,
  type Row,
  type Standing,
} from './stepRows';

const READS: Record<string, string[]> = {
  qc: [],
  normalise: ['qc'],
  features: ['qc', 'normalise'],
  pca: ['qc', 'normalise', 'features'],
  neighbours: ['qc', 'pca'],
  umap_a: ['qc', 'pca', 'neighbours'],
  umap_b: ['qc', 'pca', 'neighbours'],
  clustering: ['qc', 'pca', 'neighbours'],
  markers: ['qc', 'normalise'],
  labels_manual: ['qc'],
};
const infos = Object.entries(READS).map(
  ([name, depends_on]) => ({ name, title: `Title of ${name}`, depends_on }) as unknown as StepInfo,
);
const groups = rowGroups(infos);
const row = (step: string) => rowOf(groups, step) as Row;

type Mark = 'none' | 'done' | 'stale' | 'failed' | 'running';
const state = (name: string, mark: Mark): StepState => {
  const outputs = mark === 'done' || mark === 'stale' ? mark : null;
  const status = mark === 'none' ? 'not run' : mark;
  return {
    name,
    status,
    outputs,
    flags: [],
    reviewed: null,
    unreviewed_inputs: [],
    changed_inputs: [],
    finished: null,
    job: null,
  };
};
/** Steps as "done", or "done*" when their settings were changed. */
const standing = (marks: Record<string, Mark | `${Mark}*`>): Standing[] =>
  Object.entries(marks).map(([name, mark]) => ({
    info: infos.find((s) => s.name === name) as StepInfo,
    state: state(name, mark.replace('*', '') as Mark),
    changed: mark.endsWith('*'),
  }));

describe('rows', () => {
  it('has each step once, and one it does not know under Other', () => {
    const noop = { name: 'noop', title: 'Noop', depends_on: [] } as unknown as StepInfo;
    const all = rowGroups([noop, ...infos]);
    const steps = all.flatMap((g) => g.rows.flatMap((r) => r.steps));
    expect([...steps].sort()).toEqual([...infos.map((s) => s.name), 'noop'].sort());
    expect(all.at(-1)).toMatchObject({ title: 'Other', rows: [{ title: 'Noop' }] });
    expect(groups.map((g) => g.title)).toEqual(['Prepare', 'Structure', 'Interpret']);
  });
  it('finds the row of either of two steps', () => {
    expect(rowOf(groups, 'umap_b')).toBe(rowOf(groups, 'umap_a'));
    expect(rowOf(groups, 'regions')).toBeUndefined();
    expect(rowOf(groups, null)).toBeUndefined();
  });
});

describe('what a button runs', () => {
  const both = ['neighbours', 'clustering'];
  test.each([
    ['none', 'none', both],
    ['none*', 'none*', both],
    ['done', 'none', ['clustering']],
    ['done', 'done', both], // nothing changed: all again
    ['done*', 'done', both], // the clusters read the graph
    ['done', 'done*', ['clustering']],
    ['done*', 'done*', both],
    ['stale', 'stale', both],
    ['done', 'stale', ['clustering']],
    ['failed', 'none', both],
    ['done', 'failed', ['clustering']],
  ] as const)('graph %s and clusters %s', (a, b, expected) => {
    expect(stepsToRun(row('neighbours'), standing({ neighbours: a, clustering: b }))).toEqual(
      expected,
    );
  });
  test.each([
    ['none', 'none', ['umap_a']],
    ['none*', 'none', ['umap_a']],
    ['none', 'none*', ['umap_b']],
    ['none*', 'none*', ['umap_a', 'umap_b']],
    ['done', 'none', ['umap_a']],
    ['done', 'none*', ['umap_b']],
    ['done*', 'done', ['umap_a']], // B stays as it was
    ['done', 'done*', ['umap_b']],
    ['done', 'done', ['umap_a', 'umap_b']],
    ['stale', 'none', ['umap_a']],
    ['done', 'failed', ['umap_a']], // B's settings are untouched, so it has nothing to do
  ] as const)('UMAP A %s and B %s', (a, b, expected) => {
    expect(stepsToRun(row('umap_a'), standing({ umap_a: a, umap_b: b }))).toEqual(expected);
  });
});

test('a row shows what most needs attention', () => {
  const graph = (a: Mark | `${Mark}*`, b: Mark | `${Mark}*`) =>
    rowStatus(row('neighbours'), standing({ neighbours: a, clustering: b }));
  expect(graph('done', 'done')).toBe('done');
  expect(graph('done*', 'done')).toBe('settings changed');
  expect(graph('done*', 'stale')).toBe('out of date');
  expect(graph('done', 'none')).toBe('not run');
  expect(graph('failed', 'none')).toBe('failed');
  expect(graph('running', 'failed')).toBe('running');
  expect(rowStatus(row('qc'), standing({ qc: 'done' }), true)).toBe('running');
  // One of two that are optional is enough.
  const umap = (a: Mark, b: Mark | `${Mark}*`) =>
    rowStatus(row('umap_a'), standing({ umap_a: a, umap_b: b }));
  expect(umap('done', 'none')).toBe('done');
  expect(umap('done', 'none*')).toBe('done');
  expect(umap('none', 'none')).toBe('not run');
});

test('the first step that is missing or out of date is named', () => {
  const states = (marks: Record<string, Mark>) =>
    infos.map((s) => state(s.name, marks[s.name] ?? 'none'));
  expect(neededFirst(['pca'], infos, states({}))).toBe('qc');
  expect(neededFirst(['pca'], infos, states({ qc: 'done', normalise: 'stale' }))).toBe('normalise');
  const ready = states({ qc: 'done', normalise: 'done', features: 'done', pca: 'done' });
  expect(neededFirst(['pca'], infos, ready)).toBeUndefined();
  // The graph runs in the same go.
  expect(neededFirst(['neighbours', 'clustering'], infos, ready)).toBeUndefined();
  expect(neededFirst(['clustering'], infos, ready)).toBe('neighbours');
});

test('values are the same whatever the order of their keys', () => {
  expect(sameValue({ a: 1, b: [null, { c: 'x' }] }, { b: [null, { c: 'x' }], a: 1 })).toBe(true);
  for (const [a, b] of [
    [
      [1, 2],
      [2, 1],
    ],
    [{ a: 1 }, { a: 1, b: undefined }],
    [{ a: undefined }, { b: undefined }],
    [[], {}],
    [null, {}],
    ['1', 1],
  ])
    expect(sameValue(a, b)).toBe(false);
});

test('rows with flags to review are named once, without the one that reads them', () => {
  const states = ['qc', 'neighbours', 'clustering'].map((name, i) => ({
    ...state(name, 'done'),
    finished: `time ${i}`,
  }));
  const of = (reader: string, ...steps: string[]) =>
    unreviewedRows(row(reader), steps, groups, states);
  expect(of('markers', 'qc', 'neighbours', 'clustering', 'qc').rows.map((r) => r.name)).toEqual([
    'qc',
    'graph',
  ]);
  expect(of('clustering', 'neighbours')).toEqual({ rows: [], key: '' });
  // Results from another time are other results.
  const before = of('markers', 'qc').key;
  const again = states.map((s) => ({ ...s, finished: 'later' }));
  expect(unreviewedRows(row('markers'), ['qc'], groups, again).key).not.toBe(before);
});
