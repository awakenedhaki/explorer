/** Every command of the window: its menus and shortcuts are made from this list. */
import { useEffect } from 'react';
import { create } from 'zustand';

import { fetchScript } from '../api/client';
import { restart } from '../api/token';
import { chooseFile, downloadBlob } from '../lib/download';
import { isShortcut } from '../lib/shortcuts';
import { rowGroups } from '../lib/stepRows';
import { useDataset } from './dataset';
import { openStep, useLayout, type Layout } from './layout';
import { usePicking } from './picking';
import { useSelection, type Tool } from './selection';
import { useSession } from './session';
import { useWorkflow } from './workflow';

export const MENUS = ['File', 'Edit', 'View', 'Analyse', 'Cells', 'Script', 'Help'] as const;
export type MenuName = (typeof MENUS)[number];

export interface Command {
  id: string;
  title: string;
  menu: MenuName;
  /** As in lib/shortcuts.ts. */
  shortcut?: string;
  enabled: boolean;
  /** For what is on or off. */
  checked?: boolean;
  /** Commands with the same choice are alternatives: one is checked. */
  choice?: string;
  run: () => void;
}

/** What only the commands use: a file being made, and the dialog of shortcuts. */
export const useWindow = create<{ saving: string | null; shortcuts: boolean }>(() => ({
  saving: null,
  shortcuts: false,
}));

/** Go back to the folder of datasets, once the session is saved. */
async function changeDataset(): Promise<void> {
  await useSession.getState().flush();
  if (useSession.getState().error === null) restart();
}

/** Make a file and download it, saying so meanwhile and showing why if it fails. */
function save(what: string, make: () => Promise<Blob>, name: string): void {
  void useSession.getState().attempt(async () => {
    useWindow.setState({ saving: what });
    try {
      downloadBlob(await make(), name);
    } finally {
      useWindow.setState({ saving: null });
    }
  });
}

/** Choose a tool; one that draws needs the map. */
export function chooseTool(tool: Tool): void {
  useSelection.getState().setTool(tool);
  const { layout, change } = useLayout.getState();
  if (tool !== 'pan' && layout.centre === 'plots') change({ centre: 'both' });
}

export const TOOLS: { tool: Tool; text: string; title: string }[] = [
  { tool: 'pan', text: 'Move', title: 'Move the view' },
  { tool: 'lasso', text: 'Lasso', title: 'Select with a lasso' },
  { tool: 'box', text: 'Box', title: 'Select with a box' },
];
export const CENTRES: { centre: Layout['centre']; text: string; title: string }[] = [
  { centre: 'plots', text: 'Plots', title: 'Plots only' },
  { centre: 'both', text: 'Both', title: 'Plots and map' },
  { centre: 'map', text: 'Map', title: 'Map only' },
];
const THEMES: { theme: Layout['theme']; title: string }[] = [
  { theme: 'system', title: 'System theme' },
  { theme: 'light', title: 'Light theme' },
  { theme: 'dark', title: 'Dark theme' },
];

/** The commands as things are now. */
export function commands(): Command[] {
  const { layout, change } = useLayout.getState();
  const { info, server } = useDataset.getState();
  const { status, download, open, exportSets } = useSession.getState();
  const { run, steps } = useWorkflow.getState();
  const { cells, sets, tool, clear } = useSelection.getState();
  const saved = status === 'on';
  const rows = rowGroups(steps).flatMap((g) => g.rows);
  const outputs = run?.steps.map((s) => s.outputs) ?? [];
  const idle = useWindow.getState().saving === null;
  return [
    {
      id: 'change-dataset',
      title: 'Change dataset…',
      menu: 'File',
      shortcut: 'mod+o',
      enabled: info !== null && server?.choose === true,
      run: () => void changeDataset(),
    },
    {
      id: 'open-session',
      title: 'Open session…',
      menu: 'File',
      enabled: saved,
      run: () => chooseFile('.json', (file) => void open(file)),
    },
    {
      id: 'download-session',
      title: 'Download session',
      menu: 'File',
      enabled: saved,
      run: () => void download(),
    },
    {
      id: 'save-report',
      title: 'Save report',
      menu: 'File',
      enabled: idle && outputs.some((o) => o !== null),
      run: () => {
        if (run === null) return;
        const make = async () => (await import('../report/build')).buildReport(run.name);
        save('Making the report', make, `${run.name}-report.html`);
      },
    },
    {
      id: 'clear-selection',
      title: 'Clear selection',
      menu: 'Edit',
      shortcut: 'escape',
      // While a box is drawn on an image, Escape stops that.
      enabled: cells !== null && usePicking.getState().target === null,
      run: clear,
    },
    ...CENTRES.map(({ centre, title }): Command => ({
      id: `show-${centre}`,
      title,
      menu: 'View',
      enabled: info !== null,
      checked: layout.centre === centre,
      choice: 'Centre',
      run: () => change({ centre }),
    })),
    {
      id: 'left-panel',
      title: 'Project panel',
      menu: 'View',
      enabled: true,
      checked: layout.left_open,
      run: () => change({ left_open: !layout.left_open }),
    },
    {
      id: 'right-panel',
      title: 'Settings panel',
      menu: 'View',
      enabled: true,
      checked: layout.right_open,
      run: () => change({ right_open: !layout.right_open }),
    },
    {
      id: 'code-panel',
      title: 'Code',
      menu: 'View',
      enabled: true,
      checked: layout.code_open,
      run: () => change({ code_open: !layout.code_open }),
    },
    ...THEMES.map(({ theme, title }): Command => ({
      id: `theme-${theme}`,
      title,
      menu: 'View',
      enabled: true,
      checked: layout.theme === theme,
      choice: 'Theme',
      run: () => change({ theme }),
    })),
    ...rows.map((row): Command => ({
      id: `step-${row.name}`,
      title: row.title,
      menu: 'Analyse',
      enabled: true,
      run: () => openStep(row.steps[0] ?? row.name),
    })),
    ...TOOLS.map(({ tool: name, title }): Command => ({
      id: `tool-${name}`,
      title,
      menu: 'Cells',
      enabled: info !== null,
      checked: tool === name,
      choice: 'Tool',
      run: () => chooseTool(name),
    })),
    {
      id: 'show-sets',
      title: 'Show cell sets',
      menu: 'Cells',
      enabled: true,
      run: () => change({ left_open: true, left_tab: 'sets' }),
    },
    {
      id: 'download-sets',
      title: 'Download all sets (CSV)',
      menu: 'Cells',
      enabled: sets.length > 0,
      run: () => void exportSets(),
    },
    // What the code dock shows comes with P1D-04.
    { id: 'code-step', title: 'This step', menu: 'Script', enabled: false, run: () => {} },
    { id: 'code-all', title: 'Whole script', menu: 'Script', enabled: false, run: () => {} },
    {
      id: 'save-script',
      title: 'Save script',
      menu: 'Script',
      shortcut: 'mod+e',
      enabled: idle && outputs.includes('done'),
      run: () => {
        if (run) save('Making the script', () => fetchScript(run.name), `${run.name}.py`);
      },
    },
    {
      id: 'shortcuts',
      title: 'Keyboard shortcuts',
      menu: 'Help',
      enabled: true,
      run: () => useWindow.setState({ shortcuts: true }),
    },
  ];
}

/** The commands, kept up to date with everything they depend on. */
export function useCommands(): Command[] {
  useLayout();
  useDataset();
  useWorkflow();
  useSelection();
  useWindow();
  useSession((s) => s.status);
  usePicking((s) => s.target);
  return commands();
}

/** Answer the commands' shortcuts, wherever the focus is. */
export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const command = commands().find(
        ({ shortcut, enabled }) => enabled && shortcut !== undefined && isShortcut(event, shortcut),
      );
      if (command === undefined) return;
      event.preventDefault();
      command.run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
