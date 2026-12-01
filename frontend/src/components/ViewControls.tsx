import { Dropdown, Slider } from '@carbon/react';

import { useDataset } from '../state/dataset';
import { useView } from '../state/view';
import { Legend } from './Legend';

const NONE = '(none)';

/** Colouring, point size, opacity and the legend. */
export function ViewControls() {
  const info = useDataset((s) => s.info);
  const { colourBy, pointSize, opacity, setColourBy, setPointSize, setOpacity } = useView();
  const categorical = (info?.columns ?? [])
    .filter((c) => c.kind === 'categorical')
    .map((c) => c.name);
  return (
    <div className="view-controls">
      <Dropdown
        id="colour-by"
        titleText="Colour by"
        label="Choose a column"
        items={[NONE, ...categorical]}
        selectedItem={colourBy ?? NONE}
        onChange={({ selectedItem }) =>
          void setColourBy(selectedItem === NONE || !selectedItem ? null : selectedItem)
        }
      />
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
      <Legend />
    </div>
  );
}
