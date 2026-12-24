import { Button, ContentSwitcher, Dropdown, IconButton, Switch, TextInput } from '@carbon/react';
import { Download, Edit, TrashCan } from '@carbon/icons-react';
import { useMemo, useState } from 'react';

import { MAX_SETS, type Mode } from '../lib/selection';
import { useSelection, type Tool } from '../state/selection';
import { useSession } from '../state/session';
import { useSpatial } from '../state/spatial';
import { useView } from '../state/view';

const TOOLS: { name: Tool; text: string }[] = [
  { name: 'pan', text: 'Pan' },
  { name: 'box', text: 'Box' },
  { name: 'lasso', text: 'Lasso' },
];
const MODES: { name: Mode; text: string; keys: string }[] = [
  { name: 'new', text: 'New', keys: '' },
  { name: 'add', text: 'Add', keys: 'Shift' },
  { name: 'subtract', text: 'Subtract', keys: 'Alt' },
  { name: 'intersect', text: 'Intersect', keys: 'Shift+Alt' },
];
const number = new Intl.NumberFormat();

/** How many selected cells each view shows, after category filters. */
function useCounts() {
  const cells = useSelection((s) => s.cells);
  const { codes, hidden } = useView();
  const indices = useSpatial((s) => s.indices);
  return useMemo(() => {
    if (cells === null) return null;
    const shown = (cell: number) => codes === null || !hidden[codes[cell] as number];
    let embedding = 0;
    for (const cell of cells) if (shown(cell)) embedding++;
    let spatial = 0;
    if (indices !== null) {
      const inSample = new Uint8Array(codes?.length ?? 0);
      for (const cell of indices) inSample[cell] = 1;
      for (const cell of cells) if (inSample[cell] && shown(cell)) spatial++;
    }
    return { total: cells.length, embedding, spatial };
  }, [cells, codes, hidden, indices]);
}

/** Tools, modes, the selection count and named selection sets. */
export function SelectionPanel() {
  const { tool, mode, cells, sets, busy, error } = useSelection();
  const { setTool, setMode, clear, saveSet, renameSet, deleteSet, recallSet } = useSelection();
  const { exportSet, exportSets } = useSession();
  const sample = useSpatial((s) => s.sample);
  const counts = useCounts();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<number | null>(null);

  const save = () => {
    saveSet(name.trim() || `Selection ${sets.length + 1}`);
    setName('');
  };

  return (
    <fieldset className="selection-panel" aria-label="Selection">
      <legend className="cds--label">Selection</legend>
      <ContentSwitcher
        size="sm"
        aria-label="Selection tool"
        selectedIndex={TOOLS.findIndex((t) => t.name === tool)}
        onChange={({ name: next }) => setTool(next as Tool)}
      >
        {TOOLS.map((t) => (
          <Switch key={t.name} name={t.name} text={t.text} />
        ))}
      </ContentSwitcher>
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
      <p className="selection-status" role="status" data-testid="selection-status">
        {busy
          ? 'Selecting…'
          : counts === null
            ? 'No cells selected.'
            : `${number.format(counts.total)} selected: ${number.format(counts.embedding)} ` +
              `shown in the embedding, ${number.format(counts.spatial)} in sample ${sample ?? '-'}.`}
      </p>
      {error && <p className="selection-error">{error}</p>}
      <div className="selection-actions">
        <TextInput
          id="selection-name"
          size="sm"
          labelText="Name"
          placeholder={`Selection ${sets.length + 1}`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && cells !== null && save()}
        />
        <Button
          size="sm"
          kind="secondary"
          disabled={cells === null || sets.length >= MAX_SETS}
          onClick={save}
        >
          Save set
        </Button>
        <Button size="sm" kind="ghost" disabled={cells === null} onClick={clear}>
          Clear
        </Button>
      </div>
      {sets.length >= MAX_SETS && <p className="selection-error">At most {MAX_SETS} sets.</p>}
      {sets.length > 0 && (
        <ul className="selection-sets" aria-label="Saved selection sets">
          {sets.map((s) => (
            <li key={s.id}>
              {editing === s.id ? (
                <TextInput
                  id={`set-name-${s.id}`}
                  size="sm"
                  labelText="New name"
                  hideLabel
                  defaultValue={s.name}
                  autoFocus
                  onBlur={(event) => {
                    if (event.target.value.trim()) renameSet(s.id, event.target.value.trim());
                    setEditing(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                    if (event.key === 'Escape') setEditing(null);
                  }}
                />
              ) : (
                <Button size="sm" kind="ghost" onClick={() => recallSet(s.id)}>
                  {s.name} ({number.format(s.cells.length)})
                </Button>
              )}
              <IconButton
                kind="ghost"
                size="sm"
                label={`Download ${s.name} as CSV`}
                onClick={() => void exportSet(s)}
              >
                <Download />
              </IconButton>
              <IconButton
                kind="ghost"
                size="sm"
                label={`Rename ${s.name}`}
                onClick={() => setEditing(s.id)}
              >
                <Edit />
              </IconButton>
              <IconButton
                kind="ghost"
                size="sm"
                label={`Delete ${s.name}`}
                onClick={() => deleteSet(s.id)}
              >
                <TrashCan />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {sets.length > 0 && (
        <Button size="sm" kind="tertiary" onClick={() => void exportSets()}>
          Download all sets (CSV)
        </Button>
      )}
    </fieldset>
  );
}
