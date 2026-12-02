import { Dropdown, Slider } from '@carbon/react';

import { useDataset } from '../state/dataset';
import { useView } from '../state/view';
import { ContinuousLegend } from './ContinuousLegend';
import { GeneSearch } from './GeneSearch';
import { Legend } from './Legend';
import { SelectionPanel } from './SelectionPanel';

const NONE = '(none)';
const MAIN = 'main matrix';

/** Colouring, point size, opacity and the legend. */
export function ViewControls() {
  const info = useDataset((s) => s.info);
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
      <SelectionPanel />
      <Legend />
      <ContinuousLegend />
    </div>
  );
}
