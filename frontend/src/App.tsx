import { InlineNotification, Theme } from '@carbon/react';
import { useEffect, useSyncExternalStore } from 'react';

import { ACCESS_LOST } from './api/client';
import { CodeDock } from './components/CodeDock';
import { DatasetPicker } from './components/DatasetPicker';
import { Dock } from './components/Dock';
import { MenuBar } from './components/MenuBar';
import { SessionError, SessionPrompt } from './components/SessionControls';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { StatusBar } from './components/StatusBar';
import { Toolbar } from './components/Toolbar';
import { defaultColumn, defaultEmbedding } from './lib/outputs';
import { useShortcuts } from './state/commands';
import { useDataset } from './state/dataset';
import { useEngine } from './state/engine';
import { useLayout } from './state/layout';
import { useSession } from './state/session';
import { useSpatial } from './state/spatial';
import { useView } from './state/view';
import { useWorkflow } from './state/workflow';
import { Centre } from './views/Centre';
import { LeftPanel } from './views/LeftPanel';
import { RightPanel } from './views/RightPanel';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function usePrefersDark(): boolean {
  return useSyncExternalStore(
    (notify) => {
      darkQuery.addEventListener('change', notify);
      return () => darkQuery.removeEventListener('change', notify);
    },
    () => darkQuery.matches,
  );
}

export function App() {
  const { theme, left_open, right_open, code_open } = useLayout((s) => s.layout);
  const prefersDark = usePrefersDark();
  const dark = theme === 'system' ? prefersDark : theme === 'dark';
  const { status, info, load } = useDataset();
  useShortcuts();
  const refused = useEngine((s) => s.refused);
  // Refused before anything was loaded: there is nothing to show behind the message.
  const shut = refused && info === null;
  const checksum = info?.checksum;
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => useView.getState().setDark(dark), [dark]);
  useEffect(() => {
    // The first view of a dataset; opening a run later changes `info` but not this.
    const { info } = useDataset.getState();
    if (checksum === undefined || info === null) return;
    const view = useView.getState();
    void view.setEmbedding(defaultEmbedding(info));
    void view.setColourBy(defaultColumn(info));
    const sample = info.samples[0];
    if (sample !== undefined) void useSpatial.getState().setSample(sample);
    const workflow = useWorkflow.getState();
    // The steps first: restoring a session may open a run.
    void workflow.attempt(workflow.load).then(() => useSession.getState().start());
  }, [checksum]);

  return (
    <Theme theme={dark ? 'g100' : 'g10'} className="app">
      <header className="app-header">
        <MenuBar />
        <h1>{info?.name ?? 'Tessellum'}</h1>
      </header>
      <SessionError />
      <SessionPrompt />
      <ShortcutsDialog />
      {refused && (
        <InlineNotification
          className={shut ? 'access-lost' : 'session-error'}
          kind="error"
          lowContrast
          hideCloseButton
          title={ACCESS_LOST}
          subtitle="This page no longer has access to your data."
        />
      )}
      {shut ? null : status === 'choosing' ? (
        <DatasetPicker />
      ) : (
        <div className="workbench">
          <Toolbar />
          <div className="app-body">
            <Dock
              id="left-panel"
              label="Project panel"
              open={left_open}
              size="left_width"
              className="side-panel left"
            >
              <LeftPanel />
            </Dock>
            <Centre />
            <Dock
              id="right-panel"
              label="Settings panel"
              open={right_open}
              size="right_width"
              className="side-panel right"
            >
              <RightPanel />
            </Dock>
          </div>
          <Dock
            id="code-dock"
            label="Code"
            open={code_open}
            size="code_height"
            className="code-dock"
          >
            <CodeDock />
          </Dock>
        </div>
      )}
      <StatusBar />
    </Theme>
  );
}
