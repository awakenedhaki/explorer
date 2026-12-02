import { Dropdown, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import { OrthographicView, type PickingInfo } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import DeckGL from '@deck.gl/react';
import { useMemo } from 'react';

import { MaximiseButton, type Maximising } from '../components/MaximiseButton';
import { Tooltip } from '../components/Tooltip';
import { useDataset } from '../state/dataset';
import { useView, type Camera } from '../state/view';
import { useFittedCamera } from './useFittedCamera';

// y points up, as in scanpy plots.
const VIEW = new OrthographicView({ id: 'embedding', flipY: false });

/** A WebGL scatter of one stored embedding, fed binary attributes. */
export function EmbeddingView(maximising: Maximising) {
  const info = useDataset((s) => s.info);
  const { embedding, coords, positions, order, colours, pointSize, camera, setCamera } = useView();
  const { setEmbedding, setHover, markFrame } = useView();
  const { ref, reset } = useFittedCamera(coords, setCamera);

  const data = useMemo(() => {
    if (!positions || !colours || positions.length / 2 !== colours.length / 4) return null;
    return {
      length: positions.length / 2,
      attributes: {
        getPosition: { value: positions, size: 2 },
        getFillColor: { value: colours, size: 4 },
      },
    };
  }, [positions, colours]);

  const layers = data
    ? [
        new ScatterplotLayer({
          id: 'cells',
          data,
          radiusUnits: 'pixels',
          getRadius: pointSize,
          stroked: false,
          pickable: true,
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
        <Tooltip view="embedding" />
      </div>
    </section>
  );
}
