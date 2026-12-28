import {
  Button,
  InlineNotification,
  Search,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@carbon/react';
import { Renew } from '@carbon/icons-react';
import { useState } from 'react';

import type { DatasetEntry } from '../api/client';
import { formatBytes } from '../lib/bytes';
import { useDataset } from '../state/dataset';
import { JobProgress } from './JobProgress';

/** Choose a dataset from the server's folder. */
export function DatasetPicker() {
  const { entries, opening, error, list, cancelOpening } = useDataset();
  const [text, setText] = useState('');
  const shown = entries.filter((e) => e.path.toLowerCase().includes(text.trim().toLowerCase()));
  return (
    <main className="dataset-picker" aria-label="Datasets">
      <h2>Choose a dataset</h2>
      <p>
        Your files are never changed. The first time you open one, a copy that is faster to read is
        made in the workspace. That can take some minutes for a large file.
      </p>
      {error !== null && (
        <InlineNotification
          kind="error"
          lowContrast
          title="Could not open"
          subtitle={error}
          onCloseButtonClick={() => useDataset.setState({ error: null })}
        />
      )}
      {opening !== null && (
        <section aria-label="Opening">
          <p role="status">Opening {opening.path}</p>
          {opening.job && <JobProgress job={opening.job} onCancel={() => void cancelOpening()} />}
        </section>
      )}
      <Search
        id="dataset-search"
        size="md"
        labelText="Find a dataset"
        placeholder="Find a dataset"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <TableContainer>
        <Table size="sm" aria-label="Datasets">
          <TableHead>
            <TableRow>
              <TableHeader>File</TableHeader>
              <TableHeader>Type</TableHeader>
              <TableHeader>Size</TableHeader>
              <TableHeader>
                <span className="cds--visually-hidden">Actions</span>
              </TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((entry) => (
              <Row key={entry.path} entry={entry} disabled={opening !== null} />
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {shown.length === 0 && (
        <p>
          {entries.length === 0
            ? 'There are no .h5ad files or .zarr stores in the data folder, or up to two folders below it.'
            : 'No dataset has this in its name.'}
        </p>
      )}
      <div>
        <Button size="sm" kind="ghost" renderIcon={Renew} onClick={() => void list()}>
          Look again
        </Button>
      </div>
    </main>
  );
}

function Row({ entry, disabled }: { entry: DatasetEntry; disabled: boolean }) {
  const open = useDataset((s) => s.open);
  const { path, prepared, size } = entry;
  const type = entry.kind === 'prepared' ? 'Prepared store' : entry.kind;
  return (
    <TableRow>
      <TableCell>{path}</TableCell>
      <TableCell>{prepared && entry.kind !== 'prepared' ? `${type}, prepared` : type}</TableCell>
      <TableCell>{size === null ? '' : formatBytes(size)}</TableCell>
      <TableCell>
        <div className="actions">
          {entry.kind !== 'prepared' && (
            <Button
              size="sm"
              kind="ghost"
              disabled={disabled}
              aria-label={`Open as it is: ${path}`}
              title="Slower to colour by genes, but with every layer"
              onClick={() => void open(path, false)}
            >
              Open as it is
            </Button>
          )}
          {prepared && entry.kind !== 'prepared' && (
            <Button
              size="sm"
              kind="ghost"
              disabled={disabled}
              aria-label={`Prepare again: ${path}`}
              title="Replaces the copy in the workspace, for example after an update of Tessellum"
              onClick={() => void open(path, true, true)}
            >
              Prepare again
            </Button>
          )}
          <Button
            size="sm"
            kind="tertiary"
            disabled={disabled}
            aria-label={`${prepared ? 'Open' : 'Prepare and open'}: ${path}`}
            onClick={() => void open(path, true)}
          >
            {prepared ? 'Open' : 'Prepare and open'}
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
