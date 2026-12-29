import { Dropdown } from '@carbon/react';

import { useDataset } from '../state/dataset';
import { useOutputLabels } from '../state/outputLabels';
import { useView } from '../state/view';

const NONE = '(none)';

/** Colour the cells by one of their columns. */
export function ColourBy() {
  const info = useDataset((s) => s.info);
  const labels = useOutputLabels();
  const { colourBy, colourKind, setColourBy } = useView();
  const columns = (info?.columns ?? []).filter((c) => c.kind !== 'unsupported').map((c) => c.name);
  return (
    <Dropdown
      id="colour-by"
      size="sm"
      titleText="Colour by"
      label="Choose a column"
      items={[NONE, ...columns]}
      itemToString={labels.column}
      selectedItem={colourKind === 'gene' ? null : (colourBy ?? NONE)}
      onChange={({ selectedItem }) =>
        void setColourBy(selectedItem === NONE || !selectedItem ? null : selectedItem)
      }
    />
  );
}
