import { Button, TextInput } from '@carbon/react';
import { useMemo, useState } from 'react';

import { MAX_SETS } from '../lib/selection';
import { useSelection } from '../state/selection';
import { useSpatial } from '../state/spatial';
import { useView } from '../state/view';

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

/** Below the views while cells are selected: how many, and saving or clearing them. */
export function SelectionBar() {
  const { cells, sets, busy, error, clear, saveSet } = useSelection();
  const sample = useSpatial((s) => s.sample);
  const counts = useCounts();
  const [name, setName] = useState('');
  const full = sets.length >= MAX_SETS;

  const save = () => {
    saveSet(name.trim() || `Selection ${sets.length + 1}`);
    setName('');
  };

  return (
    <section className="selection-bar" aria-label="Selection">
      {/* Always there, so that a screen reader hears it change. */}
      <p role="status" data-testid="selection-status">
        {busy
          ? 'Selecting…'
          : counts &&
            `${number.format(counts.total)} selected: ${number.format(counts.embedding)} ` +
              `shown in the embedding, ${number.format(counts.spatial)} in sample ${sample ?? '-'}.`}
      </p>
      {error && <p className="selection-error">{error}</p>}
      {cells !== null && (
        <>
          {full && <p className="selection-error">At most {MAX_SETS} sets.</p>}
          <TextInput
            id="selection-name"
            size="sm"
            labelText="Name"
            placeholder={`Selection ${sets.length + 1}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && save()}
          />
          <Button size="sm" kind="secondary" disabled={full} onClick={save}>
            Save as cell set
          </Button>
          <Button size="sm" kind="ghost" onClick={clear}>
            Clear
          </Button>
        </>
      )}
    </section>
  );
}
