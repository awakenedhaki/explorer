import { InlineNotification, Tab, TabList, TabPanel, TabPanels, Tabs } from '@carbon/react';

import { AnalysisPicker } from '../components/AnalysisPicker';
import { CellSets } from '../components/CellSets';
import { DatasetSummary } from '../components/DatasetSummary';
import { useLayout, type Layout } from '../state/layout';
import { useWorkflow } from '../state/workflow';
import { WorkflowPanel } from './WorkflowPanel';

const TABS: { tab: Layout['left_tab']; text: string }[] = [
  { tab: 'project', text: 'Project' },
  { tab: 'workflow', text: 'Workflow' },
  { tab: 'sets', text: 'Cell sets' },
];

/** The dataset and its analyses, the steps, and the saved sets of cells. */
export function LeftPanel() {
  const left_tab = useLayout((s) => s.layout.left_tab);
  const change = useLayout((s) => s.change);
  const hasSteps = useWorkflow((s) => s.steps.length > 0);
  const error = useWorkflow((s) => s.error);
  return (
    <>
      {error && (
        <InlineNotification
          kind="error"
          lowContrast
          title="Error"
          subtitle={error}
          onCloseButtonClick={() => useWorkflow.setState({ error: null })}
        />
      )}
      <Tabs
        selectedIndex={TABS.findIndex((t) => t.tab === left_tab)}
        onChange={({ selectedIndex }) => change({ left_tab: TABS[selectedIndex]?.tab })}
      >
        <TabList aria-label="Left panel" contained fullWidth>
          {TABS.map(({ tab, text }) => (
            <Tab key={tab}>{text}</Tab>
          ))}
        </TabList>
        <TabPanels>
          <TabPanel>
            <div className="project">
              {hasSteps && <AnalysisPicker />}
              <DatasetSummary />
            </div>
          </TabPanel>
          <TabPanel>
            <WorkflowPanel />
          </TabPanel>
          <TabPanel>
            <CellSets />
          </TabPanel>
        </TabPanels>
      </Tabs>
    </>
  );
}
