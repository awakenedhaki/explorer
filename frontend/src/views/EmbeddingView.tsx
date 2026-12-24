import { Dropdown, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import { OrthographicView, type PickingInfo } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import { DataFilterExtension } from '@deck.gl/extensions';
import DeckGL, { type DeckGLRef } from '@deck.gl/react';
import { useMemo, useRef } from 'react';

import { MaximiseButton, type Maximising } from '../components/MaximiseButton';
import { SelectionOverlay } from '../components/SelectionOverlay';
import { Tooltip } from '../components/Tooltip';
import { useDataset } from '../state/dataset';
import { useView, type Camera } from '../state/view';
import { useFittedCamera } from './useFittedCamera';

// y points up, as in scanpy plots.
const FILTER = new DataFilterExtension({ filterSize: 1 });
const VIEW = new OrthographicView({ id: 'embedding', flipY: false });

/** A WebGL scatter of one stored embedding, fed binary attributes. */
export function EmbeddingView(maximising: Maximising) {
  const info = useDataset((s) => s.info);
  const { embedding, coords, positions, order, colours, visible, pointSize, camera, setCamera } =
    useView();
  const { fit, setEmbedding, setHover, markFrame } = useView();
  const { ref, reset } = useFittedCamera(coords, fit, setCamera);
  const deck = useRef<DeckGLRef>(null);

  const data = useMemo(() => {
    if (!positions || !colours || positions.length / 2 !== colours.length / 4) return null;
    return {
      length: positions.length / 2,
      attributes: {
        getPosition: { value: positions, size: 2 },
        getFillColor: { value: colours, size: 4 },
        ...(visible ? { getFilterValue: { value: visible, size: 1 } } : {}),
      },
    };
  }, [positions, colours, visible]);

  const layers = data
    ? [
        new ScatterplotLayer({
          id: 'cells',
          data,
          radiusUnits: 'pixels',
          getRadius: pointSize,
          stroked: false,
          pickable: true,
          // Hidden categories are left out of drawing and picking.
          extensions: [FILTER],
          getFilterValue: 1,
          filterRange: [0.5, 1],
          parameters: { depthCompare: 'always' },
        }),
      ]
    : [];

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
        <MaximiseButton view="embedding" {...maximising} />
      </div>
      <div className="view-canvas" ref={ref} data-testid="embedding-canvas">
        {camera && (
          <DeckGL
            ref={deck}
            views={VIEW}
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
    </section>
  );
}
