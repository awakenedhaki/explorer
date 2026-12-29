import { Button, Dropdown, RadioButton, RadioButtonGroup } from '@carbon/react';
import { useState } from 'react';

import type { ShownImage } from '../lib/landmarks';
import { IMAGE_TYPES, stainShown, viewsOf, type ImageType, type StainView } from '../lib/stains';
import { displayOf, useChannels } from '../state/channels';
import { ColourPicker } from './ColourPicker';
import { RangeSettings } from './RangeSettings';

/** The slider's highest density: a stain that lets a thousandth of the light through. */
const DENSEST = 3;

/** Dark, because stains are drawn on white; black gives a picture in grey. */
const PRESETS = [
  ['Black', '#000000'],
  ['Blue', '#0060FF'],
  ['Brown', '#804000'],
  ['Magenta', '#C000C0'],
] as const;

/** What a colour image is, and which of its stains is shown. */
export function StainPanel({ id, image }: { id: string; image: ShownImage | null }) {
  const state = useChannels();
  const [picking, setPicking] = useState(false);
  if (image === null || image.kind !== 'colour') return null;
  const { source } = image;
  const display = displayOf(state, image);
  const views = viewsOf(display);
  const shown = stainShown(image, display);
  return (
    <fieldset className="channel-panel" aria-label="Stains">
      <legend className="cds--label">Stains of {source}</legend>
      <Dropdown
        id={`${id}-image-type`}
        size="sm"
        titleText="Image type"
        label="Choose"
        // Other brightfield needs controls to name its stains, which come next.
        items={(Object.keys(IMAGE_TYPES) as ImageType[]).filter((type) => type !== 'other')}
        itemToString={(item) => (item ? IMAGE_TYPES[item].label : '')}
        selectedItem={display.type}
        onChange={({ selectedItem }) => selectedItem && state.setType(source, selectedItem)}
      />
      {views.length > 1 && (
        <RadioButtonGroup
          name={`${id}-stain-view`}
          legendText="Show"
          orientation="vertical"
          valueSelected={shown ? display.view : 'original'}
          onChange={(view) => state.setView(source, view as StainView)}
        >
          {views.map(({ view, name }) => (
            <RadioButton key={view} id={`${id}-stain-view-${view}`} value={view} labelText={name} />
          ))}
        </RadioButtonGroup>
      )}
      {shown && (
        <div className="channel" role="group" aria-label={shown.name}>
          <div className="channel-heading">
            <span className="stain-name">{shown.name}</span>
            <Button
              size="sm"
              kind="ghost"
              className="colour-swatch"
              aria-label={`Colour of ${shown.name}, ${shown.colour}`}
              aria-expanded={picking}
              title="Choose a colour"
              onClick={() => setPicking(!picking)}
            >
              <span style={{ background: shown.colour }} />
            </Button>
            <Button
              size="sm"
              kind="ghost"
              aria-label={`Reset ${shown.name}`}
              title="Its own colour, range 0 to 1, and gamma 1"
              onClick={() =>
                state.setStain(source, shown.name, { colour: null, range: null, gamma: 1 })
              }
            >
              Reset
            </Button>
          </div>
          {picking && (
            <ColourPicker
              // Another stain starts with its own hue.
              key={shown.name}
              id={`${id}-stain`}
              name={shown.name}
              colour={shown.colour}
              presets={PRESETS}
              onChange={(colour) => state.setStain(source, shown.name, { colour })}
            />
          )}
          <RangeSettings
            id={`${id}-stain`}
            name={shown.name}
            range={shown.range}
            domain={[Math.min(0, shown.range[0]), Math.max(DENSEST, shown.range[1])]}
            gamma={shown.gamma}
            onChange={(change) => state.setStain(source, shown.name, change)}
          />
          <p className="summary-hint">
            Separated stains are for looking at, not for measuring. The range is in optical density,
            and starts the same for every stain and image.
          </p>
        </div>
      )}
    </fieldset>
  );
}
