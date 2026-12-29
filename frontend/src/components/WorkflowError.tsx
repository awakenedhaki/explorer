import { InlineNotification } from '@carbon/react';

import { useLayout, type Layout } from '../state/layout';
import { useWorkflow } from '../state/workflow';

/** Whether errors show beside the open step's button, where the user is at work. */
const besideStep = (l: Layout) =>
  l.step !== null &&
  l.right_open &&
  l.right_tab === 'step' &&
  (!l.left_open || l.left_tab !== 'project');

/** Why the last action failed, in the one of the two panels where it was likely made. */
export function WorkflowError({ panel }: { panel: 'left' | 'right' }) {
  const error = useWorkflow((s) => s.error);
  const hasRun = useWorkflow((s) => s.run !== null);
  const right = useLayout((s) => besideStep(s.layout)) && hasRun;
  if (error === null || right !== (panel === 'right')) return null;
  return (
    <InlineNotification
      kind="error"
      lowContrast
      title="Error"
      subtitle={error}
      onCloseButtonClick={() => useWorkflow.setState({ error: null })}
    />
  );
}
