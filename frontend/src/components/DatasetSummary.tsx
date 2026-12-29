import { InlineNotification, SkeletonText, Tag } from '@carbon/react';

import { useDataset } from '../state/dataset';
import { useImages } from '../state/images';
import { listImages } from '../state/imageSwitch';
import { useSpatial } from '../state/spatial';

const number = new Intl.NumberFormat();

/** Counts, columns, embeddings, images and samples of the open dataset. */
export function DatasetSummary() {
  const { status, info, error } = useDataset();
  const spatial = useSpatial();
  const images = listImages(spatial, useImages());
  const { sample } = spatial;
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
      <h2>Embeddings</h2>
      <ul>
        {info.embeddings.length ? (
          info.embeddings.map((name) => <li key={name}>{name}</li>)
        ) : (
          <li>none</li>
        )}
      </ul>
      {images.length > 0 && (
        <>
          <h2>Images of {sample}</h2>
          <ul>
            {images.map(({ name, added, placed }) => (
              <li key={`${added}-${name}`}>
                <span>{name}</span>
                <Tag size="sm" type={placed ? 'cool-gray' : 'gray'}>
                  {!placed ? 'not placed' : added ? 'added' : 'in the dataset'}
                </Tag>
              </li>
            ))}
          </ul>
        </>
      )}
      <h2>Samples</h2>
      <ul>
        {info.samples.length ? (
          info.samples.map((name) => <li key={name}>{name}</li>)
        ) : (
          <li>no spatial coordinates</li>
        )}
      </ul>
      <h2>Columns</h2>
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
