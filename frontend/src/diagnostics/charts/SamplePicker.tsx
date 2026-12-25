import { Dropdown } from '@carbon/react';

interface Props {
  id: string;
  samples: string[];
  sample: number;
  onChange: (sample: number) => void;
}

/** Choose the sample whose histograms are shown; nothing when there is one. */
export function SamplePicker({ id, samples, sample, onChange }: Props) {
  if (samples.length < 2) return null;
  return (
    <Dropdown
      id={id}
      size="sm"
      titleText="Sample"
      label="Choose a sample"
      items={samples}
      selectedItem={samples[sample] ?? null}
      onChange={({ selectedItem }) =>
        selectedItem !== null && onChange(samples.indexOf(selectedItem))
      }
    />
  );
}
