import { Button, ContentSwitcher, Dropdown, IconButton, Switch } from '@carbon/react';
import {
  RightPanelClose,
  RightPanelOpen,
  SidePanelClose,
  SidePanelOpen,
} from '@carbon/icons-react';

import type { Mode } from '../lib/selection';
import { CENTRES, chooseTool, TOOLS } from '../state/commands';
import { useCentre, useLayout, type Layout } from '../state/layout';
import { useImages } from '../state/images';
import { useSelection, type Tool } from '../state/selection';
import { ColourBy } from './ColourBy';
import { GeneSearch } from './GeneSearch';

const MODES: { name: Mode; text: string; keys: string }[] = [
  { name: 'new', text: 'New', keys: '' },
  { name: 'add', text: 'Add', keys: 'Shift' },
  { name: 'subtract', text: 'Subtract', keys: 'Alt' },
  { name: 'intersect', text: 'Intersect', keys: 'Shift+Alt' },
];

/** What a new lasso or box does to the selection. */
function ModePicker() {
  const { mode, setMode } = useSelection();
  return (
    <Dropdown
      id="selection-mode"
      size="sm"
      titleText="Mode"
      label="Choose a mode"
      items={MODES}
      itemToString={(m) => (m ? (m.keys ? `${m.text} (${m.keys})` : m.text) : '')}
      selectedItem={MODES.find((m) => m.name === mode) ?? null}
      onChange={({ selectedItem }) => selectedItem && setMode(selectedItem.name)}
    />
  );
}

/** Tools, what the centre shows, colouring, and buttons for the panels. */
export function Toolbar() {
  const tool = useSelection((s) => s.tool);
  const { left_open, right_open, code_open } = useLayout((s) => s.layout);
  const change = useLayout((s) => s.change);
  const centre = useCentre();
  const placing = useImages((s) => s.placing !== null);
  return (
    <section className="toolbar" aria-label="Tools">
      <IconButton
        kind="ghost"
        size="sm"
        label={`${left_open ? 'Hide' : 'Show'} project panel`}
        align="bottom-start"
        aria-expanded={left_open}
        aria-controls="left-panel"
        onClick={() => change({ left_open: !left_open })}
      >
        {left_open ? <SidePanelClose /> : <SidePanelOpen />}
      </IconButton>
      <ContentSwitcher
        size="sm"
        aria-label="Selection tool"
        selectedIndex={TOOLS.findIndex((t) => t.tool === tool)}
        onChange={({ name }) => chooseTool(name as Tool)}
      >
        {TOOLS.map((t) => (
          <Switch key={t.tool} name={t.tool} text={t.text} />
        ))}
      </ContentSwitcher>
      {tool !== 'pan' && <ModePicker />}
      <ContentSwitcher
        size="sm"
        aria-label="What to show"
        selectedIndex={CENTRES.findIndex((c) => c.centre === centre)}
        onChange={({ name }) => change({ centre: name as Layout['centre'] })}
      >
        {CENTRES.map((c) => (
          // Landmarks are placed on the map.
          <Switch key={c.centre} name={c.centre} text={c.text} disabled={placing} />
        ))}
      </ContentSwitcher>
      <ColourBy />
      <GeneSearch />
      <Button
        className="toolbar-end"
        size="sm"
        kind="ghost"
        aria-expanded={code_open}
        aria-controls="code-dock"
        onClick={() => change({ code_open: !code_open })}
      >
        {code_open ? 'Hide code' : 'Show code'}
      </Button>
      <IconButton
        kind="ghost"
        size="sm"
        label={`${right_open ? 'Hide' : 'Show'} settings panel`}
        align="bottom-end"
        aria-expanded={right_open}
        aria-controls="right-panel"
        onClick={() => change({ right_open: !right_open })}
      >
        {right_open ? <RightPanelClose /> : <RightPanelOpen />}
      </IconButton>
    </section>
  );
}
