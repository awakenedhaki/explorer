import { Tab, TabList, TabPanel, TabPanels, Tabs } from '@carbon/react';

import { ViewControls } from '../components/ViewControls';
import { useLayout, type Layout } from '../state/layout';
import { StepSettings } from './StepSettings';

const TABS: { tab: Layout['right_tab']; text: string }[] = [
  { tab: 'step', text: 'Step' },
  { tab: 'view', text: 'View' },
];

/** The settings of the open step, and how the views draw. */
export function RightPanel() {
  const right_tab = useLayout((s) => s.layout.right_tab);
  const change = useLayout((s) => s.change);
  return (
    <Tabs
      selectedIndex={TABS.findIndex((t) => t.tab === right_tab)}
      onChange={({ selectedIndex }) => change({ right_tab: TABS[selectedIndex]?.tab })}
    >
      <TabList aria-label="Settings" contained fullWidth>
        {TABS.map(({ tab, text }) => (
          <Tab key={tab}>{text}</Tab>
        ))}
      </TabList>
      <TabPanels>
        <TabPanel>
          <StepSettings />
        </TabPanel>
        <TabPanel>
          <ViewControls />
        </TabPanel>
      </TabPanels>
    </Tabs>
  );
}
