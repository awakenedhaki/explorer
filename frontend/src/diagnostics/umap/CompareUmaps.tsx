import { Dropdown, Modal } from '@carbon/react';
import DeckGL from '@deck.gl/react';
import { useEffect, useMemo, useState } from 'react';

import {
  fetchArray,
  fetchRecord,
  runQuery,
  type RunState,
  type StepRecord,
} from '../../api/client';
import { Swatch } from '../../components/Legend';
import { placed } from '../../lib/bounds';
import { reorder } from '../../lib/gather';
import { categoryColour } from '../../lib/palettes';
import { useDataset } from '../../state/dataset';
import { useOutputLabels } from '../../state/outputLabels';
import { useView, type Camera } from '../../state/view';
import { embeddingLayers, pointData, VIEWS } from '../../views/layers';
import { useFittedCamera } from '../../views/useFittedCamera';

const POINT_RADIUS = 1.5;
const NONE = '(none)';

/** Two UMAPs of one run side by side, in the colours of the other views. */
export function CompareUmaps({ run, onClose }: { run: RunState; onClose: () => void }) {
  const info = useDataset((s) => s.info);
  const labels = useOutputLabels();
  const { colourBy, colourKind, categories, hidden, dark, setColourBy } = useView();
  const columns = (info?.columns ?? []).filter((c) => c.kind !== 'unsupported').map((c) => c.name);
  return (
    <Modal
      open
      passiveModal
      size="lg"
      modalHeading="Compare UMAPs"
      onRequestClose={onClose}
      className="compare-umaps"
      data-testid="compare-umaps"
    >
      <Dropdown
        id="compare-colour-by"
        size="sm"
        titleText="Colour by cell column"
        label={colourKind === 'gene' ? `Expression of ${colourBy}` : 'Choose a column'}
        items={[NONE, ...columns]}
        itemToString={labels.column}
        selectedItem={colourKind === 'gene' ? null : (colourBy ?? NONE)}
        onChange={({ selectedItem }) =>
          void setColourBy(selectedItem === NONE || !selectedItem ? null : selectedItem)
        }
      />
      <div className="compare-panes">
        <Pane run={run} step="umap_a" />
        <Pane run={run} step="umap_b" />
      </div>
      {categories.length > 0 && (
        <ul className="compare-key" aria-label={`Categories of ${colourBy}`}>
          {categories.map(
            (label, code) =>
              !hidden[code] && (
                <li key={label}>
                  <Swatch rgb={categoryColour(code, dark)} />
                  {label}
                </li>
              ),
          )}
        </ul>
      )}
      <p className="summary-hint">
        A pattern that only one of them shows depends on the settings. Distances between groups, and
        the sizes of groups, are not meaningful in either.
      </p>
    </Modal>
  );
}

/** One UMAP with the settings that made it. */
function Pane({ run, step }: { run: RunState; step: string }) {
  const steps = useDataset((s) => s.info?.embedding_steps);
  // The name shown differs from the one stored when the source has the same.
  const name = Object.entries(steps ?? {}).find(([, by]) => by === step)?.[0];
  const [coords, setCoords] = useState<Float32Array | null>(null);
  const [record, setRecord] = useState<StepRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState<Camera | null>(null);
  const { colours, order, visible } = useView();
  const { ref, size } = useFittedCamera(coords, true, setCamera);

  useEffect(() => {
    if (name === undefined) return;
    let current = true;
    const query = runQuery(run.name);
    Promise.all([
      fetchArray('/api/embeddings/{name}', { path: { name }, query }),
      fetchRecord(run.name, step),
    ]).then(
      ([{ data }, found]) => {
        if (!current) return;
        setCoords(data as Float32Array);
        setRecord(found);
      },
      (problem: unknown) =>
        current && setError(problem instanceof Error ? problem.message : String(problem)),
    );
    return () => {
      current = false;
    };
  }, [run.name, step, name]);

  const data = useMemo(() => {
    const positions = coords && order ? reorder(coords, order) : coords;
    return pointData(positions, colours, placed(positions, visible));
  }, [coords, order, colours, visible]);

  const { min_dist, spread, start } = (record?.parameters ?? {}) as Record<string, unknown>;
  const stale = run.steps.find((s) => s.name === step)?.outputs === 'stale';
  return (
    <figure data-testid={`compare-${step}`}>
      <figcaption>
        <strong>{step === 'umap_a' ? 'UMAP A' : 'UMAP B'}</strong>
        {record &&
          ` minimum distance ${min_dist}, spread ${spread}, start ${start}, seed ${record.seed}`}
        {stale && ' (out of date)'}
      </figcaption>
      {error !== null && <p className="selection-error">{error}</p>}
      <div className="compare-canvas" ref={ref} data-drawn={data !== null && camera !== null}>
        {camera && size && (
          <DeckGL
            views={VIEWS.embedding}
            viewState={camera}
            onViewStateChange={({ viewState }) => {
              const { target, zoom } = viewState as Camera;
              setCamera({ target, zoom });
            }}
            controller
            layers={embeddingLayers(data, POINT_RADIUS)}
          />
        )}
      </div>
    </figure>
  );
}
