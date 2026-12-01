import { InlineNotification, SkeletonText, Tag } from '@carbon/react';

import { useDataset } from '../state/dataset';

const number = new Intl.NumberFormat();

/** Counts, columns, embeddings and samples of the open dataset. */
export function DatasetSummary() {
  const { status, info, error } = useDataset();
  if (status === 'error') {
    return (
      <InlineNotification
        kind="error"
        title="Could not load the dataset"
        subtitle={error ?? ''}
        hideCloseButton
        lowContrast
      />
    );
  }
  if (info === null) return <SkeletonText paragraph lineCount={6} />;
  return (
    <section className="summary" aria-label="Dataset summary">
      <dl>
        <dt>Cells</dt>
        <dd data-testid="cell-count">{number.format(info.n_obs)}</dd>
        <dt>Genes</dt>
        <dd>{number.format(info.n_vars)}</dd>
        <dt>Layers</dt>
        <dd>{info.layers.length ? info.layers.join(', ') : 'none'}</dd>
        <dt>Storage</dt>
        <dd>{info.prepared ? 'prepared store' : 'source file'}</dd>
      </dl>
      <h3>Embeddings</h3>
      <ul>
        {info.embeddings.length ? (
          info.embeddings.map((name) => <li key={name}>{name}</li>)
        ) : (
          <li>none</li>
        )}
      </ul>
      <h3>Samples</h3>
      <ul>
        {info.samples.length ? (
          info.samples.map((name) => <li key={name}>{name}</li>)
        ) : (
          <li>no spatial coordinates</li>
        )}
      </ul>
      <h3>Columns</h3>
      <ul>
        {info.columns.map((column) => (
          <li key={column.name}>
            <span>{column.name}</span>
            <Tag size="sm" type={column.kind === 'unsupported' ? 'gray' : 'cool-gray'}>
              {column.kind === 'categorical' ? `${column.n_categories} categories` : column.kind}
            </Tag>
          </li>
        ))}
      </ul>
    </section>
  );
}
