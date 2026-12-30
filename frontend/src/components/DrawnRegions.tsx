import { Button, Dropdown, IconButton, TextInput } from '@carbon/react';
import { TrashCan } from '@carbon/icons-react';
import { useEffect } from 'react';

import { downloadBlob, fileName } from '../lib/download';
import { toCollection, type DrawnRegion } from '../lib/regions';
import { useDataset } from '../state/dataset';
import { loadDrawing, useRegions, type RegionTool } from '../state/regions';
import { useSpatial } from '../state/spatial';

interface Props {
  id: string;
  value: DrawnRegion[];
  disabled: boolean;
  onChange: (value: DrawnRegion[]) => void;
}

const TOOLS: { tool: RegionTool | null; label: string; help: string }[] = [
  { tool: null, label: 'Move the view', help: 'Choose a tool, then use it in the spatial view.' },
  {
    tool: 'draw',
    label: 'Draw a region',
    help: 'Click for each corner. Double-click the last one to finish.',
  },
  {
    tool: 'hole',
    label: 'Cut a hole',
    help: 'Draw the hole inside a region, in the same way.',
  },
  {
    tool: 'edit',
    label: 'Move corners',
    help: 'Drag a corner to move it, or an edge to add one. Click a corner to remove it.',
  },
];

/** Draw regions in the spatial view, name them, delete them, and export them. */
export function DrawnRegions({ id, value, disabled, onChange }: Props) {
  const { tool, problem, setTool } = useRegions();
  const sample = useSpatial((s) => s.sample);
  const samples = useDataset((s) => s.info?.samples.length ?? 0);
  const loaded = useDataset((s) => s.info !== null);
  useEffect(() => {
    if (disabled) void setTool(null);
    else void loadDrawing().catch(() => undefined); // choosing a tool tries again
    return () => void setTool(null);
  }, [disabled, setTool]);
  if (sample === null) {
    // Without samples only once the dataset says so; else the sample is still loading.
    return loaded && samples === 0 ? (
      <p className="summary-hint">This dataset has no spatial coordinates.</p>
    ) : null;
  }
  const chosen = TOOLS.find((option) => option.tool === tool);
  const shown = toCollection(value, sample);
  const download = () =>
    downloadBlob(
      new Blob([JSON.stringify(shown, null, 1)], { type: 'application/geo+json' }),
      `${fileName(`regions ${sample}`)}.geojson`,
    );
  return (
    <>
      <Dropdown
        id={`${id}-tool`}
        size="sm"
        titleText="Drawing tool"
        label="Choose"
        helperText={chosen?.help}
        invalid={problem !== null}
        invalidText={problem}
        disabled={disabled}
        items={TOOLS}
        itemToString={(option) => option?.label ?? ''}
        selectedItem={chosen ?? null}
        onChange={({ selectedItem }) => selectedItem && void setTool(selectedItem.tool)}
      />
      {value.map((region, i) => (
        // The regions have no identity but their place: an ID can be edited.
        <div className="drawn-region" key={i}>
          <TextInput
            id={`${id}-${i}`}
            size="sm"
            labelText={samples > 1 ? `Region ${i + 1}, in ${region.sample}` : `Region ${i + 1}`}
            disabled={disabled}
            value={region.id}
            onChange={({ target }) =>
              onChange(value.map((old, j) => (j === i ? { ...old, id: target.value } : old)))
            }
          />
          <IconButton
            kind="ghost"
            size="sm"
            align="left"
            label={`Delete region ${region.id}`}
            disabled={disabled}
            onClick={() => onChange(value.filter((_, j) => j !== i))}
          >
            <TrashCan />
          </IconButton>
        </div>
      ))}
      {value.length > 0 && (
        <>
          <p className="summary-hint">Changes are kept with the run once you run the step.</p>
          <Button
            kind="tertiary"
            size="sm"
            disabled={shown.features.length === 0}
            onClick={download}
          >
            Export GeoJSON{samples > 1 && ` of ${sample}`}
          </Button>
        </>
      )}
    </>
  );
}
