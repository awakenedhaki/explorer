import { Tab, TabList, TabPanel, TabPanels, Tabs } from '@carbon/react';

import { ViewControls } from '../components/ViewControls';
import { useWorkflow } from '../state/workflow';
import { WorkflowPanel } from './WorkflowPanel';

/** The view controls and, when there are steps to run, the workflow. */
export function ControlsPanel() {
  const hasSteps = useWorkflow((s) => s.steps.length > 0);
  if (!hasSteps) return <ViewControls />;
  return (
    <Tabs>
      <TabList aria-label="Controls" contained fullWidth>
        <Tab>View</Tab>
        <Tab>Workflow</Tab>
      </TabList>
      <TabPanels>
        <TabPanel>
          <ViewControls />
        </TabPanel>
        <TabPanel>
          <WorkflowPanel />
        </TabPanel>
      </TabPanels>
    </Tabs>
  );
}
