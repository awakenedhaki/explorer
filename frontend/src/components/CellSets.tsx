import { Button, IconButton, TextInput } from '@carbon/react';
import { Download, Edit, TrashCan } from '@carbon/icons-react';
import { useState } from 'react';

import { useSelection } from '../state/selection';
import { useSession } from '../state/session';

const number = new Intl.NumberFormat();

/** The saved selections: select, download, rename or delete each. */
export function CellSets() {
  const { sets, renameSet, deleteSet, recallSet } = useSelection();
  const { exportSet, exportSets } = useSession();
  const [editing, setEditing] = useState<number | null>(null);
  if (sets.length === 0) {
    return (
      <p className="summary-hint">
        None yet. Select cells on the map with the lasso or the box, then save them.
      </p>
    );
  }
  return (
    <>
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
      <Button size="sm" kind="tertiary" onClick={() => void exportSets()}>
        Download all sets (CSV)
      </Button>
    </>
  );
}
