import { NumberInput } from '@carbon/react';

import type { ChannelDisplay } from '../lib/channels';
import { formatValue } from '../lib/continuous';
import { SettledSlider } from './SettledSlider';

const STEPS = 1000;

/** The range and gamma that a channel or a stain is drawn with. */
export function RangeSettings({
  id,
  name,
  range,
  domain: [from, to],
  gamma,
  onChange: change,
}: {
  id: string;
  name: string;
  range: readonly [number, number];
  /** The ends of the slider. */
  domain: readonly [number, number];
  gamma: number;
  onChange: (change: Partial<Pick<ChannelDisplay, 'range' | 'gamma'>>) => void;
}) {
  const [low, high] = range;
  const step = (to - from) / STEPS || 1;
  const typed = (which: 0 | 1, text: string | number | undefined) => {
    const value = Number(text);
    if (text === '' || !Number.isFinite(value)) return;
    const next = which === 0 ? ([value, high] as const) : ([low, value] as const);
    if (next[0] < next[1] && value !== Number(range[which].toPrecision(6))) change({ range: next });
  };
  return (
    <>
      <SettledSlider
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
        onChange={({ value, valueUpper = high }) =>
          value < valueUpper && change({ range: [value, valueUpper] })
        }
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
      <SettledSlider
        id={`${id}-gamma`}
        labelText="Gamma"
        ariaLabelInput={`Gamma of ${name}`}
        min={0.1}
        max={5}
        step={0.1}
        value={gamma}
        onChange={({ value }) => change({ gamma: value })}
      />
    </>
  );
}
