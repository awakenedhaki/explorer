import { Button, TextInput } from '@carbon/react';
import { useState } from 'react';

import { fromHsv, parseHex, toHsv } from '../lib/colour';
import { ColourWheel } from './ColourWheel';
import { SettledSlider } from './SettledSlider';

/** The colours of the palettes. */
const PRESETS: readonly (readonly [name: string, colour: string])[] = [
  ['Blue', '#0060FF'],
  ['Light blue', '#0080FF'],
  ['Cyan', '#00FFFF'],
  ['Green', '#00FF00'],
  ['Yellow', '#FFFF00'],
  ['Orange', '#FF7F00'],
  ['Brown', '#D06000'],
  ['Rose', '#D06060'],
  ['Red', '#FF0000'],
  ['Magenta', '#FF00FF'],
  ['White', '#FFFFFF'],
];

/** Choose any colour: a preset, on a wheel with a brightness, or by its hex code. */
export function ColourPicker({
  id,
  name,
  colour,
  presets = PRESETS,
  onChange,
}: {
  id: string;
  /** What is coloured, for screen readers. */
  name: string;
  /** `#RRGGBB`. */
  colour: string;
  presets?: typeof PRESETS;
  onChange: (colour: string) => void;
}) {
  // Kept because grey has no hue, and black has no saturation either.
  const [last, setLast] = useState(() => toHsv(colour));
  const hsv = fromHsv(last) === colour ? last : toHsv(colour);
  const [draft, setDraft] = useState<{ text: string; of: string; wrong: boolean } | null>(null);
  // What was typed is dropped once the colour changes elsewhere.
  const typed = draft?.of === colour ? draft : null;
  const choose = (next: typeof hsv) => {
    setLast(next);
    if (fromHsv(next) !== colour) onChange(fromHsv(next));
  };
  const enter = () => {
    if (typed === null) return;
    const hex = parseHex(typed.text);
    setDraft(hex === null ? { ...typed, wrong: true } : null);
    if (hex !== null && hex !== colour) onChange(hex);
  };
  return (
    <div className="colour-picker" role="group" aria-label={`Colour of ${name}`}>
      <div className="colour-presets">
        {presets.map(([label, hex]) => (
          <Button
            key={hex}
            kind="ghost"
            size="sm"
            className="colour-swatch"
            aria-label={`${label} ${hex}`}
            aria-pressed={hex === colour}
            title={label}
            onClick={() => onChange(hex)}
          >
            <span style={{ background: hex }} />
          </Button>
        ))}
      </div>
      <ColourWheel label={`Hue and saturation of ${name}`} value={hsv} onChange={choose} />
      <SettledSlider
        id={`${id}-brightness`}
        labelText="Brightness (%)"
        ariaLabelInput={`Brightness of ${name}`}
        min={0}
        max={100}
        value={Math.round(100 * hsv.v)}
        onChange={({ value }) => choose({ ...hsv, v: value / 100 })}
      />
      <TextInput
        id={`${id}-hex`}
        size="sm"
        labelText="Hex code"
        value={typed?.text ?? colour}
        invalid={typed?.wrong ?? false}
        invalidText="Not a hex code, so the colour is unchanged. Type one such as #0080FF or 08F."
        spellCheck={false}
        autoComplete="off"
        onChange={({ target }) => setDraft({ text: target.value, of: colour, wrong: false })}
        onBlur={enter}
        onKeyDown={({ key }) => key === 'Enter' && enter()}
      />
    </div>
  );
}
