import { Dropdown, Slider, Toggle } from '@carbon/react';

import { useImages } from '../state/images';
import { useSpatial } from '../state/spatial';

/** Choose the image under the cells, show or hide it, and set its opacity. */
export function ImageControls({ id }: { id: string }) {
  const { image: own, sample, showImage, imageOpacity } = useSpatial();
  const { setShowImage, setImageOpacity } = useSpatial();
  const { images, transforms, placing, shown, show } = useImages();
  const added = images
    .map((i) => i.name)
    .filter(
      (name) =>
        transforms.some((t) => t.name === name && t.sample === sample) ||
        (placing?.image.name === name && placing.fit !== null),
    );
  if (own === null && added.length === 0) return null;
  const current = shown !== null && added.includes(shown) ? shown : (own?.source ?? null);
  const old = current === shown ? images.find((i) => i.name === shown)?.cutoffs : own?.cutoffs;
  return (
    <fieldset className="image-controls" aria-label="Tissue image">
      {added.length > 0 && (
        <Dropdown
          id={`${id}-image`}
          size="sm"
          titleText="Image under the cells"
          label="Choose an image"
          items={[...(own ? [own.source] : []), ...added]}
          selectedItem={current}
          onChange={({ selectedItem }) =>
            show(selectedItem && added.includes(selectedItem) ? selectedItem : null)
          }
        />
      )}
      <Toggle
        id={`${id}-show-image`}
        size="sm"
        labelText={added.length > 0 ? 'Show it' : `Tissue image (${own?.source})`}
        toggled={showImage}
        onToggle={setShowImage}
      />
      <Slider
        id={`${id}-image-opacity`}
        labelText="Image opacity"
        min={0}
        max={1}
        step={0.05}
        value={imageOpacity}
        disabled={!showImage}
        onChange={({ value }) => setImageOpacity(value)}
      />
      {old && (
        <p className="summary-hint">
          An earlier version of Tessellum reduced this image to 8 bits. To keep all its channels and
          values,{' '}
          {current === shown
            ? 'add the image again under another name.'
            : 'choose Prepare again in the list of datasets, or run tessellum prepare with --force.'}
        </p>
      )}
    </fieldset>
  );
}
