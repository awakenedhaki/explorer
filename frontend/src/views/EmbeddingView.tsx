import { Dropdown, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import { OrthographicView, type PickingInfo } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import DeckGL from '@deck.gl/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Tooltip } from '../components/Tooltip';
import { boundsOf, fitBounds } from '../lib/bounds';
import { useDataset } from '../state/dataset';
import { useView, type Camera } from '../state/view';

// y points up, as in scanpy plots.
const VIEW = new OrthographicView({ id: 'embedding', flipY: false });

/** A WebGL scatter of one stored embedding, fed binary attributes. */
export function EmbeddingView() {
  const info = useDataset((s) => s.info);
  const { embedding, coords, positions, order, colours, pointSize, camera, setCamera } = useView();
  const { setEmbedding, setHover, markFrame } = useView();
  const container = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const fittedFor = useRef<Float32Array | null>(null);

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const bounds = useMemo(() => (coords ? boundsOf(coords) : null), [coords]);
  const reset = () => {
    if (bounds && size) setCamera(fitBounds(bounds, size.width, size.height));
  };
  useEffect(() => {
    // Fit once per loaded embedding, when its size is known.
    if (bounds && size && fittedFor.current !== coords) {
      fittedFor.current = coords;
      setCamera(fitBounds(bounds, size.width, size.height));
    }
  }, [bounds, size, coords, setCamera]);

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
            index: order ? (order[picked.index] as number) : picked.index,
            x: picked.x,
            y: picked.y,
          }
        : null,
    );

  return (
    <section className="view-pane" aria-label="Embedding view">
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
      </div>
      <div className="view-canvas" ref={container} data-testid="embedding-canvas">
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
        <Tooltip />
      </div>
    </section>
  );
}
