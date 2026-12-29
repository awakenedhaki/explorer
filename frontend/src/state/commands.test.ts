// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest';

import type { RunState, StepInfo } from '../api/client';
import { chooseTool, commands, MENUS, type Command } from './commands';
import { clampSize, DEFAULT_LAYOUT, LIMITS, shownCentre, useLayout } from './layout';
import { useSelection } from './selection';
import { useWorkflow } from './workflow';

const start = { workflow: useWorkflow.getState(), selection: useSelection.getState() };
afterEach(() => {
  useWorkflow.setState(start.workflow, true);
  useSelection.setState(start.selection, true);
  useLayout.setState({ layout: DEFAULT_LAYOUT });
});

const find = (id: string) => commands().find((c) => c.id === id) as Command;
const steps = ['qc', 'pca'].map((name) => ({ name, title: `Step ${name}` }) as StepInfo);
const run = (outputs: (string | null)[]) =>
  ({ name: 'a', steps: outputs.map((o) => ({ outputs: o })) }) as unknown as RunState;

test('every command has a title, and no two share an id, a title or a shortcut', () => {
  useWorkflow.setState({ steps });
  const all = commands();
  const unique = (values: unknown[]) => expect(new Set(values).size).toBe(values.length);
  expect(all.every((c) => c.title.trim() !== '')).toBe(true);
  unique(all.map((c) => c.id));
  unique(all.map((c) => c.title));
  unique(all.flatMap((c) => c.shortcut ?? []));
  for (const menu of MENUS)
    if (menu !== 'Analyse') expect(all.some((c) => c.menu === menu)).toBe(true);
});

test('of each choice, one command is checked', () => {
  for (const choice of ['Centre', 'Theme', 'Tool']) {
    expect(commands().filter((c) => c.choice === choice && c.checked)).toHaveLength(1);
  }
});

test('the script needs a step that is up to date, the report any results', () => {
  const enabled = () => [find('save-script').enabled, find('save-report').enabled];
  expect(enabled()).toEqual([false, false]);
  useWorkflow.setState({ run: run([null, null]) });
  expect(enabled()).toEqual([false, false]);
  useWorkflow.setState({ run: run(['stale', null]) });
  expect(enabled()).toEqual([false, true]);
  useWorkflow.setState({ run: run(['done', null]) });
  expect(enabled()).toEqual([true, true]);
});

test('a step opens from the menu, whatever was open', () => {
  useWorkflow.setState({ steps });
  useLayout.getState().change({ left_open: false });
  find('step-pca').run();
  expect(useLayout.getState().layout).toMatchObject({
    left_open: true,
    left_tab: 'workflow',
    right_tab: 'step',
    centre: 'both',
    step: 'pca',
  });
});

test('a tool that draws shows the map', () => {
  const centre = () => useLayout.getState().layout.centre;
  useLayout.getState().change({ centre: 'plots' });
  chooseTool('pan');
  expect(centre()).toBe('plots');
  chooseTool('lasso');
  expect(centre()).toBe('both');
});

test('landmarks need the whole map, and outlines some of it', () => {
  expect(shownCentre('plots', true, false)).toBe('map');
  expect(shownCentre('plots', false, true)).toBe('both');
  expect(shownCentre('map', false, true)).toBe('map');
  expect(shownCentre('plots', false, false)).toBe('plots');
});

test('sizes stay within their limits', () => {
  expect(clampSize('left_width', 0)).toBe(LIMITS.left_width[0]);
  expect(clampSize('left_width', 1e6)).toBe(LIMITS.left_width[1]);
  expect(clampSize('left_width', 300.4)).toBe(300);
  useLayout.getState().change({ code_height: 5000 });
  expect(useLayout.getState().layout.code_height).toBe(LIMITS.code_height[1]);
});
