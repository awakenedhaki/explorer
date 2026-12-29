import { Slider, Toggle } from '@carbon/react';

import { useChannels } from '../state/channels';
import { useImages } from '../state/images';
import { imageOn, keyOf, listImages, opacityOf, sameImage, turnOn } from '../state/imageSwitch';
import { useSpatial } from '../state/spatial';

/** A switch for each image of the sample, and the opacity of the one that is on. */
export function ImageControls({ id }: { id: string }) {
  const spatial = useSpatial();
  const added = useImages();
  const channels = useChannels();
  const items = listImages(spatial, added);
  if (items.length === 0) return null;
  const image = imageOn(spatial, added);
  const on = keyOf(image);
  return (
    <fieldset className="image-controls" aria-label="Images">
      <legend className="cds--label">{items.length > 1 ? 'Images, one at a time' : 'Image'}</legend>
      {items.map(({ placed, ...key }) => (
        <div key={`${key.added}-${key.name}`}>
          <Toggle
            id={`${id}-image-${key.added ? 'added' : 'own'}-${key.name}`}
            size="sm"
            labelText={key.name}
            disabled={!placed}
            toggled={sameImage(key, on)}
            onToggle={(turned) => void turnOn(turned ? key : null)}
          />
          {!placed && (
            <p className="summary-hint">
              Not placed on this sample. Place it in the Workflow tab, under Regions.
            </p>
          )}
        </div>
      ))}
      <Slider
        // One for each image, so that it does not report the change to another.
        key={image?.source ?? ''}
        id={`${id}-image-opacity`}
        labelText="Image opacity"
        min={0}
        max={1}
        step={0.05}
        value={opacityOf(image, channels, spatial)}
        disabled={image === null}
        onChange={({ value }) => {
          if (image && value !== opacityOf(image)) channels.setOpacity(image.source, value);
        }}
      />
      {image?.cutoffs && (
        <p className="summary-hint">
          An earlier version of Tessellum reduced this image to 8 bits. To keep all its channels and
          values,{' '}
          {image.run !== undefined
            ? 'add the image again under another name.'
            : 'choose Prepare again in the list of datasets, or run tessellum prepare with --force.'}
        </p>
      )}
    </fieldset>
  );
}
