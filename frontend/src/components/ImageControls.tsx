import { Dropdown, Slider, Toggle } from '@carbon/react';

import { useImages } from '../state/images';
import { useSpatial } from '../state/spatial';

// An added image may have the name of one of the dataset's.
const OWN = 'own:';
const ADDED = 'added:';
const label = (item: string | null) => item?.replace(/^(own|added):/, '') ?? '';

/** Choose the image under the cells, show or hide it, and set its opacity. */
export function ImageControls({ id }: { id: string }) {
  const { image: own, info, sample, showImage, imageOpacity } = useSpatial();
  const { setImage, setShowImage, setImageOpacity } = useSpatial();
  const { images, transforms, placing, shown, show } = useImages();
  const added = images
    .map((i) => i.name)
    .filter(
      (name) =>
        transforms.some((t) => t.name === name && t.sample === sample) ||
        (placing?.image.name === name && placing.fit !== null),
    );
  const items = [
    ...(info?.images ?? []).map((name) => OWN + name),
    ...added.map((name) => ADDED + name),
  ];
  if (items.length === 0) return null;
  const isAdded = shown !== null && added.includes(shown);
  const current = isAdded ? ADDED + shown : own && OWN + own.source;
  const choose = (item: string) => {
    if (item.startsWith(ADDED)) return show(label(item));
    show(null);
    void setImage(label(item));
  };
  const old = isAdded ? images.find((i) => i.name === shown)?.cutoffs : own?.cutoffs;
  return (
    <fieldset className="image-controls" aria-label="Tissue image">
      {items.length > 1 && (
        <Dropdown
          id={`${id}-image`}
          size="sm"
          titleText="Image under the cells"
          label="Choose an image"
          items={items}
          itemToString={label}
          selectedItem={current}
          onChange={({ selectedItem }) => selectedItem && choose(selectedItem)}
        />
      )}
      <Toggle
        id={`${id}-show-image`}
        size="sm"
        labelText={items.length > 1 ? 'Show it' : `Tissue image (${label(items[0] ?? null)})`}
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
          {isAdded
            ? 'add the image again under another name.'
            : 'choose Prepare again in the list of datasets, or run tessellum prepare with --force.'}
        </p>
      )}
    </fieldset>
  );
}
