import { Dropdown, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import type { PickingInfo } from '@deck.gl/core';
import DeckGL, { type DeckGLRef } from '@deck.gl/react';
import { useRef } from 'react';

import { ExportMenu } from '../components/ExportMenu';
import { LodBadge } from '../components/LodBadge';
import { MaximiseButton, type Maximising } from '../components/MaximiseButton';
import { SelectionOverlay } from '../components/SelectionOverlay';
import { Tooltip } from '../components/Tooltip';
import { ViewWaiting } from '../components/ViewWaiting';
import { useDataset } from '../state/dataset';
import { useOutputLabels } from '../state/outputLabels';
import { useView, type Camera } from '../state/view';
import { embeddingLayers, VIEWS } from './layers';
import { useFittedCamera } from './useFittedCamera';
import { useLevelOfDetail } from './useLevelOfDetail';

/** A WebGL scatter of one stored embedding, fed binary attributes. */
export function EmbeddingView(maximising: Maximising) {
  const labels = useOutputLabels();
  const info = useDataset((s) => s.info);
  const failed = useDataset((s) => s.status === 'error');
  const { embedding, coords, positions, order, colours, embedded, pointSize, camera, setCamera } =
    useView();
  const { fit, pickEmbedding, setHover, markFrame } = useView();
  const { ref, size, reset } = useFittedCamera(coords, fit, setCamera);
  const deck = useRef<DeckGLRef>(null);

  const { data, cells } = useLevelOfDetail(
    'embedding',
    { positions, colours, visible: embedded, cells: order },
    camera,
    size,
  );
  const layers = embeddingLayers(data, pointSize);

  // Points may be drawn in another order; picking returns the drawn position.
  const onHover = (picked: PickingInfo) =>
    setHover(
      picked.index >= 0
        ? {
            view: 'embedding',
            index: cells ? (cells[picked.index] as number) : picked.index,
            x: picked.x,
            y: picked.y,
          }
        : null,
    );

  return (
    <section className="view-pane" data-pane="embedding" aria-label="Embedding view">
      <div className="view-pane-header">
        <h2>Embedding</h2>
        {info !== null && info.embeddings.length > 0 && (
          <>
            <Dropdown
              id="embedding-picker"
              size="sm"
              titleText="Embedding"
              hideLabel
              label="Choose an embedding"
              items={info?.embeddings ?? []}
              itemToString={labels.embedding}
              selectedItem={embedding}
              onChange={({ selectedItem }) => selectedItem && void pickEmbedding(selectedItem)}
            />
            <IconButton kind="ghost" size="sm" label="Reset view" align="left" onClick={reset}>
              <Reset />
            </IconButton>
            <ExportMenu view="embedding" size={size} />
          </>
        )}
        <MaximiseButton view="embedding" {...maximising} />
      </div>
      {info === null ? (
        <ViewWaiting failed={failed} />
      ) : info.embeddings.length === 0 ? (
        <div className="view-placeholder">This dataset has no embeddings.</div>
      ) : (
        <div className="view-canvas" ref={ref} data-testid="embedding-canvas">
          {camera && (
            <DeckGL
              ref={deck}
              views={VIEWS.embedding}
              viewState={camera}
              onViewStateChange={({ viewState: next }) => {
                const { target, zoom } = next as Camera;
                setCamera({ target, zoom });
              }}
              controller
              layers={layers}
              onHover={onHover}
              onAfterRender={() => data && markFrame()}
            />
          )}
          <SelectionOverlay space="embedding" name={embedding} deck={deck} />
          <Tooltip view="embedding" />
          <LodBadge view="embedding" />
        </div>
      )}
    </section>
  );
}
