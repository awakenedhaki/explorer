import { Button, Checkbox, NumberInput, Slider, Toggle } from '@carbon/react';

import {
  isMixed,
  MAX_CHANNELS,
  purposes,
  settingsOf,
  type ChannelDisplay,
  type ImageDisplay,
} from '../lib/channels';
import { formatValue } from '../lib/continuous';
import type { ShownImage } from '../lib/landmarks';
import { displayOf, toggleChannel, useChannels } from '../state/channels';
import { useImages } from '../state/images';
import { imageOn } from '../state/imageSwitch';
import { useSpatial } from '../state/spatial';

const STEPS = 1000;
/** The histogram is drawn on this many units, and stretched to the panel. */
const WIDTH = 1000;
const HEIGHT = 40;

/** Pixels by value, on a logarithmic height, with the part outside the range faded. */
function ChannelHistogram({
  name,
  bins,
  limits: [lowest, highest],
  domain: [from, to],
  range: [low, high],
}: {
  name: string;
  bins: readonly number[];
  limits: readonly number[];
  domain: readonly [number, number];
  range: readonly [number, number];
}) {
  const most = Math.log1p(Math.max(...bins));
  const x = (value: number) => ((value - from) / (to - from || 1)) * WIDTH;
  const [start = 0, end = 0] = [lowest, highest].map((value) => x(value as number));
  const width = (end - start) / bins.length;
  const path = bins
    .map((n, i) => `L${start + i * width},${HEIGHT * (1 - Math.log1p(n) / most)}h${width}`)
    .join('');
  return (
    <svg
      className="channel-histogram"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`Pixels of ${name} by value, on a logarithmic height`}
    >
      <path d={`M${start},${HEIGHT}${path}V${HEIGHT}Z`} />
      <rect x={0} width={Math.max(0, x(low))} height={HEIGHT} />
      <rect x={x(high)} width={Math.max(0, WIDTH - x(high))} height={HEIGHT} />
    </svg>
  );
}

/** The range and gamma of a channel that is shown. */
function ChannelSettings({
  id,
  image,
  channel,
  display,
}: {
  id: string;
  image: ShownImage;
  channel: number;
  display: ImageDisplay;
}) {
  const setChannel = useChannels((s) => s.setChannel);
  const { name, limits, histogram } = image.channels[channel] as ShownImage['channels'][number];
  const { range, gamma } = settingsOf(image, channel, display);
  const [low, high] = range;
  // A range can go beyond the sample's values, when it is shared or typed.
  const from = Math.min(limits[0] as number, low);
  const to = Math.max(limits[1] as number, high);
  const step = (to - from) / STEPS || 1;
  // The slider also reports, rounded to a step, values that were set elsewhere.
  const moved = (value: number, before: number) =>
    Math.abs(value - before) > 0.6 * step ? value : before;
  const change = (to: Partial<ChannelDisplay>) => setChannel(image.source, name, to);
  const typed = (which: 0 | 1, text: string | number | undefined) => {
    const value = Number(text);
    if (text === '' || !Number.isFinite(value)) return;
    const next = which === 0 ? ([value, high] as const) : ([low, value] as const);
    if (next[0] < next[1] && value !== Number(range[which].toPrecision(6))) change({ range: next });
  };
  return (
    <>
      <ChannelHistogram
        name={name}
        bins={histogram}
        limits={limits}
        domain={[from, to]}
        range={range}
      />
      <Slider
        className="channel-range"
        id={`${id}-range`}
        labelText={`Range of ${name}`}
        hideLabel
        ariaLabelInput={`Minimum of ${name}`}
        unstable_ariaLabelInputUpper={`Maximum of ${name}`}
        formatLabel={formatValue}
        min={from}
        max={to}
        step={step}
        value={low}
        unstable_valueUpper={high}
        onChange={({ value, valueUpper = high }) => {
          const next = [moved(value, low), moved(valueUpper, high)] as const;
          if (next[0] < next[1] && (next[0] !== low || next[1] !== high)) change({ range: next });
        }}
      />
      <div className="range-inputs">
        {(['Minimum', 'Maximum'] as const).map((label, which) => (
          <NumberInput
            // Remount when the range changes elsewhere, so the field shows it.
            key={`${label}-${range[which]}`}
            id={`${id}-${label}`}
            label={label}
            size="sm"
            hideSteppers
            allowEmpty
            step={0.000001}
            defaultValue={Number((range[which] as number).toPrecision(6))}
            onBlur={(_, value) => typed(which as 0 | 1, value)}
          />
        ))}
      </div>
      <Slider
        id={`${id}-gamma`}
        labelText="Gamma"
        ariaLabelInput={`Gamma of ${name}`}
        min={0.1}
        max={5}
        step={0.1}
        value={gamma}
        onChange={({ value }) => value !== gamma && change({ gamma: value })}
      />
    </>
  );
}

/** What each channel of the image that is on shows, and how. */
export function ChannelPanel({ id }: { id: string }) {
  const image = imageOn(useSpatial(), useImages());
  const state = useChannels();
  if (image === null || image.kind !== 'channels') return null;
  const display = displayOf(state, image);
  const names = image.channels.map(({ name }) => name);
  const labels = purposes(names);
  const settings = names.map((_, i) => settingsOf(image, i, display));
  const full = settings.filter(({ visible }) => visible).length >= MAX_CHANNELS;
  const solo = display.solo !== null && names.includes(display.solo) ? display.solo : null;
  const shared = image.run === undefined ? state.ranges[image.source] : undefined;
  const perSample = state.images[image.source]?.perSample ?? false;
  return (
    <fieldset className="channel-panel" aria-label="Channels">
      <legend className="cds--label">Channels of {image.source}</legend>
      {names.map((name, i) => {
        const { visible } = settings[i] as ChannelDisplay;
        const purpose = labels[i];
        return (
          <div key={name} className="channel" role="group" aria-label={name}>
            <div className="channel-heading">
              <Checkbox
                id={`${id}-channel-${i}`}
                labelText={purpose ?? name}
                helperText={purpose ? name : undefined}
                checked={visible}
                disabled={full && !visible}
                onChange={() => toggleChannel(image, i)}
              />
              <Button
                size="sm"
                kind={solo === name ? 'secondary' : 'ghost'}
                aria-label={`Solo ${name}`}
                aria-pressed={solo === name}
                onClick={() => state.setSolo(image.source, solo === name ? null : name)}
              >
                Solo
              </Button>
              <Button
                size="sm"
                kind="ghost"
                aria-label={`Auto ${name}`}
                title="Automatic range, and gamma 1"
                onClick={() => state.setChannel(image.source, name, { range: null, gamma: 1 })}
              >
                Auto
              </Button>
            </div>
            {(solo === null ? visible : solo === name) && (
              <ChannelSettings
                id={`${id}-channel-${i}`}
                image={image}
                channel={i}
                display={display}
              />
            )}
          </div>
        );
      })}
      {full && names.length > MAX_CHANNELS && (
        <p className="summary-hint">At most {MAX_CHANNELS} channels are shown at once.</p>
      )}
      {names.some(isMixed) && (
        <p className="summary-hint">
          A channel named after several markers shows them together. Its signal does not say which
          one is present.
        </p>
      )}
      {shared && shared.samples > 1 && (
        <>
          <Toggle
            id={`${id}-per-sample`}
            size="sm"
            labelText="Range for each sample"
            toggled={perSample}
            onToggle={(on) => state.setPerSample(image.source, on)}
          />
          <p className="summary-hint">
            {perSample
              ? 'Each sample has its own automatic range, so samples cannot be compared by brightness.'
              : `The automatic range is the same for the ${shared.samples} samples with this image.`}
          </p>
        </>
      )}
    </fieldset>
  );
}
