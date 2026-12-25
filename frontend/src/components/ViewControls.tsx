import { Dropdown, Slider, Toggle } from '@carbon/react';

import { useDataset } from '../state/dataset';
import { useLod } from '../state/lod';
import { useSpatial } from '../state/spatial';
import { useOutputLabels } from '../state/outputLabels';
import { useView } from '../state/view';
import { ContinuousLegend } from './ContinuousLegend';
import { GeneSearch } from './GeneSearch';
import { Legend } from './Legend';
import { SelectionPanel } from './SelectionPanel';

const number = new Intl.NumberFormat();
const NONE = '(none)';
const MAIN = 'main matrix';

/** Colouring, point size, opacity and the legend. */
export function ViewControls() {
  const info = useDataset((s) => s.info);
  const labels = useOutputLabels();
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
      <Slider
        id="point-size"
        labelText="Point size (pixels)"
        min={1}
        max={10}
        step={0.5}
        value={pointSize}
        onChange={({ value }) => setPointSize(value)}
      />
      <Slider
        id="opacity"
        labelText="Opacity"
        min={0.05}
        max={1}
        step={0.05}
        value={opacity}
        onChange={({ value }) => setOpacity(value)}
      />
      <BudgetControl />
      <ImageControls />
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

/** Show or hide the tissue image, and set its opacity. */
function ImageControls() {
  const { image, showImage, imageOpacity, setShowImage, setImageOpacity } = useSpatial();
  if (image === null) return null;
  return (
    <fieldset className="image-controls" aria-label="Tissue image">
      <Toggle
        id="show-image"
        size="sm"
        labelText={`Tissue image (${image.source})`}
        toggled={showImage}
        onToggle={setShowImage}
      />
      <Slider
        id="image-opacity"
        labelText="Image opacity"
        min={0}
        max={1}
        step={0.05}
        value={imageOpacity}
        disabled={!showImage}
        onChange={({ value }) => setImageOpacity(value)}
      />
    </fieldset>
  );
}
