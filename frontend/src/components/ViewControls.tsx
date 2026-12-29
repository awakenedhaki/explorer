import { Dropdown } from '@carbon/react';

import { useDataset } from '../state/dataset';
import { useImages } from '../state/images';
import { imageOn } from '../state/imageSwitch';
import { useLod } from '../state/lod';
import { useOutputLabels } from '../state/outputLabels';
import { useSpatial, type CellStyle } from '../state/spatial';
import { useView } from '../state/view';
import { ChannelPanel } from './ChannelPanel';
import { ContinuousLegend } from './ContinuousLegend';
import { GeneSearch } from './GeneSearch';
import { ImageControls } from './ImageControls';
import { Legend } from './Legend';
import { SelectionPanel } from './SelectionPanel';
import { SettledSlider } from './SettledSlider';
import { StainPanel } from './StainPanel';

const number = new Intl.NumberFormat();
const NONE = '(none)';
const MAIN = 'main matrix';
const CELL_STYLES: Record<CellStyle, string> = {
  colour: 'In their colours',
  neutral: 'In one neutral colour',
  hidden: 'Hidden',
};

/** Colouring, point size, opacity and the legend. */
export function ViewControls() {
  const info = useDataset((s) => s.info);
  const labels = useOutputLabels();
  const spatial = useSpatial();
  const image = imageOn(spatial, useImages());
  const { colourBy, colourKind, layer, pointSize, opacity } = useView();
  const { setColourBy, setLayer, setPointSize, setOpacity } = useView();
  const columns = (info?.columns ?? []).filter((c) => c.kind !== 'unsupported').map((c) => c.name);
  const layers = info?.layers ?? [];
  return (
    <div className="view-controls">
      <Dropdown
        id="colour-by"
        titleText="Colour by cell column"
        label="Choose a column"
        items={[NONE, ...columns]}
        itemToString={labels.column}
        selectedItem={colourKind === 'gene' ? null : (colourBy ?? NONE)}
        onChange={({ selectedItem }) =>
          void setColourBy(selectedItem === NONE || !selectedItem ? null : selectedItem)
        }
      />
      <GeneSearch />
      {layers.length > 0 && (
        <Dropdown
          id="layer"
          titleText="Expression layer"
          label="Choose a layer"
          items={[MAIN, ...layers]}
          selectedItem={layer ?? MAIN}
          onChange={({ selectedItem }) =>
            void setLayer(selectedItem === MAIN || !selectedItem ? null : selectedItem)
          }
        />
      )}
      <SettledSlider
        id="point-size"
        labelText="Point size (pixels)"
        min={1}
        max={10}
        step={0.5}
        value={pointSize}
        onChange={({ value }) => setPointSize(value)}
      />
      <SettledSlider
        id="opacity"
        labelText="Opacity"
        min={0.05}
        max={1}
        step={0.05}
        value={opacity}
        onChange={({ value }) => setOpacity(value)}
      />
      <BudgetControl />
      {(info?.samples.length ?? 0) > 0 && (
        <Dropdown
          id="cell-style"
          titleText="Cells in the spatial view"
          label="Choose"
          items={Object.keys(CELL_STYLES) as CellStyle[]}
          itemToString={(item) => (item ? CELL_STYLES[item] : '')}
          selectedItem={spatial.cellStyle}
          onChange={({ selectedItem }) => selectedItem && spatial.setCellStyle(selectedItem)}
        />
      )}
      <ImageControls id="view" />
      <ChannelPanel id="view" image={image} />
      <StainPanel id="view" image={image} />
      <SelectionPanel />
      <Legend />
      <ContinuousLegend />
    </div>
  );
}

const BUDGETS = [1_000_000, 2_000_000, 5_000_000];

/** The most points a view draws at once, for datasets that can exceed it. */
function BudgetControl() {
  const cells = useDataset((s) => s.info?.n_obs ?? 0);
  const { budget, setBudget } = useLod();
  if (cells <= Math.min(...BUDGETS)) return null;
  return (
    <Dropdown
      id="point-budget"
      titleText="Most points drawn at once"
      label="Choose a limit"
      items={BUDGETS}
      itemToString={(n) => (n ? number.format(n) : '')}
      selectedItem={budget}
      onChange={({ selectedItem }) => selectedItem && setBudget(selectedItem)}
    />
  );
}
