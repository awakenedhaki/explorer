import { Dropdown, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import type { PickingInfo } from '@deck.gl/core';
import DeckGL, { type DeckGLRef } from '@deck.gl/react';
import { useMemo, useRef } from 'react';

import { ExportMenu } from '../components/ExportMenu';
import { MaximiseButton, type Maximising } from '../components/MaximiseButton';
import { SelectionOverlay } from '../components/SelectionOverlay';
import { Tooltip } from '../components/Tooltip';
import { useDataset } from '../state/dataset';
import { useView, type Camera } from '../state/view';
import { embeddingLayers, pointData, VIEWS } from './layers';
import { useFittedCamera } from './useFittedCamera';

/** A WebGL scatter of one stored embedding, fed binary attributes. */
export function EmbeddingView(maximising: Maximising) {
  const info = useDataset((s) => s.info);
  const { embedding, coords, positions, order, colours, visible, pointSize, camera, setCamera } =
    useView();
  const { fit, setEmbedding, setHover, markFrame } = useView();
  const { ref, size, reset } = useFittedCamera(coords, fit, setCamera);
  const deck = useRef<DeckGLRef>(null);

  const data = useMemo(() => pointData(positions, colours, visible), [positions, colours, visible]);
  const layers = embeddingLayers(data, pointSize);

  // Points may be drawn in another order; picking returns the drawn position.
  const onHover = (picked: PickingInfo) =>
    setHover(
      picked.index >= 0
        ? {
            view: 'embedding',
            index: order ? (order[picked.index] as number) : picked.index,
            x: picked.x,
            y: picked.y,
          }
        : null,
    );

  return (
    <section className="view-pane" data-pane="embedding" aria-label="Embedding view">
      <div className="view-pane-header">
        <h2>Embedding</h2>
        {info?.embeddings.length !== 0 && (
          <>
            <Dropdown
              id="embedding-picker"
              size="sm"
              titleText="Embedding"
              hideLabel
              label="Choose an embedding"
              items={info?.embeddings ?? []}
              selectedItem={embedding}
              onChange={({ selectedItem }) => selectedItem && void setEmbedding(selectedItem)}
            />
            <IconButton kind="ghost" size="sm" label="Reset view" align="left" onClick={reset}>
              <Reset />
            </IconButton>
            <ExportMenu view="embedding" size={size} />
          </>
        )}
        <MaximiseButton view="embedding" {...maximising} />
      </div>
      {info?.embeddings.length === 0 ? (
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
              onAfterRender={markFrame}
            />
          )}
          <SelectionOverlay space="embedding" name={embedding} deck={deck} />
          <Tooltip view="embedding" />
        </div>
      )}
    </section>
  );
}
