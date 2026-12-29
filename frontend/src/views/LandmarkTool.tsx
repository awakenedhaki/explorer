import { Button, IconButton } from '@carbon/react';
import { Reset } from '@carbon/icons-react';
import DeckGL from '@deck.gl/react';
import { useMemo, useState } from 'react';

import { ChannelPanel } from '../components/ChannelPanel';
import { LandmarkMarkers } from '../components/LandmarkMarkers';
import { placeImage } from '../lib/landmarks';
import type { Point } from '../lib/imageTiles';
import { displayOf, onChannelKey, useChannels } from '../state/channels';
import { useImages, type Placing } from '../state/images';
import type { Camera } from '../state/view';
import { imageLayer } from './imageLayer';
import { VIEWS } from './layers';
import { useFittedCamera } from './useFittedCamera';

const ITSELF = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** The image being placed, in its own pixels, beside the spatial view. */
export function LandmarkTool({ placing, run }: { placing: Placing; run: string }) {
  const { image } = placing;
  const { camera, setCamera, addPoint } = useImages();
  const [height, width] = image.levels[0] as [number, number];
  const channels = useChannels();
  const [open, setOpen] = useState(false);
  const corners = useMemo(() => new Float32Array([0, 0, width, height]), [width, height]);
  const { ref, size, reset } = useFittedCamera(corners, true, setCamera);
  const info = useMemo(
    () => placeImage(image, structuredClone(ITSELF), run, 'itself'),
    [image, run],
  );
  return (
    <section className="view-pane" data-pane="image" aria-label="Image to place">
      <div className="view-pane-header">
        <h2>{image.name}</h2>
        {image.kind === 'channels' && (
          <Button
            kind="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls="image-pane-channels"
            onClick={() => setOpen(!open)}
          >
            Channels
          </Button>
        )}
        <IconButton kind="ghost" size="sm" label="Reset view" align="left" onClick={reset}>
          <Reset />
        </IconButton>
      </div>
      <div id="image-pane-channels" className="pane-channels" hidden={!open}>
        {open && <ChannelPanel id="image-pane" image={info} />}
      </div>
      <div
        className="view-canvas"
        ref={ref}
        data-testid="image-canvas"
        role="group"
        aria-label="Image to place. Keys 1 to 8 show or hide channels."
        tabIndex={0}
        onKeyDown={(event) => onChannelKey(event, info)}
      >
        {camera && (
          <DeckGL
            views={VIEWS.spatial}
            viewState={camera}
            onViewStateChange={({ viewState: next }) => {
              const { target, zoom } = next as Camera;
              setCamera({ target, zoom });
            }}
            controller={{ doubleClickZoom: false }}
            layers={[imageLayer(info, 1, displayOf(channels, info))]}
            onClick={({ coordinate }) => {
              if (coordinate) addPoint('image', coordinate.slice(0, 2) as Point);
            }}
          />
        )}
        {camera && size && <LandmarkMarkers side="image" camera={camera} size={size} />}
      </div>
    </section>
  );
}
