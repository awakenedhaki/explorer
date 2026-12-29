import { Button } from '@carbon/react';

import { useCommands } from '../state/commands';

/** Below the views: the code of the analysis. */
export function CodeDock() {
  const save = useCommands().find((c) => c.id === 'save-script');
  return (
    <>
      <div className="dock-header">
        <h2>Code</h2>
        <Button size="sm" kind="ghost" disabled={!save?.enabled} onClick={save?.run}>
          Save script
        </Button>
      </div>
      <p>
        The script holds every step that is up to date, with all its settings. Running it in Python
        repeats the analysis.
      </p>
    </>
  );
}
