import { Dropdown } from '@carbon/react';
import { useEffect, useState } from 'react';

import { fetchImageName } from '../api/client';
import { useImages } from '../state/images';

const GLOBAL = 'global';

interface Props {
  id: string;
  title: string;
  help: string;
  /** The sample the coordinates are for; null until it is chosen. */
  sample: string | null;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

const show = (system: string | null) =>
  !system || system === GLOBAL ? GLOBAL : `pixels of ${system.replace(/^image:/, '')}`;

/** Choose what the coordinates of a file count. */
export function CoordinateSystemPicker(props: Props) {
  const { id, title, help, sample, value, disabled, onChange } = props;
  const [image, setImage] = useState<{ sample: string; name: string | null } | null>(null);
  useEffect(() => {
    if (sample === null) return;
    let current = true;
    fetchImageName(sample).then(
      (name) => current && setImage({ sample, name }),
      () => current && setImage({ sample, name: null }), // the step says what is wrong
    );
    return () => {
      current = false;
    };
  }, [sample]);
  const transforms = useImages((s) => s.transforms);
  const systems = new Set([GLOBAL, value]);
  if (image?.sample === sample && image.name) systems.add(`image:${image.name}`);
  for (const t of transforms) if (t.sample === sample) systems.add(t.source);
  return (
    <Dropdown
      id={id}
      size="sm"
      titleText={title}
      label="Choose"
      helperText={help}
      disabled={disabled}
      items={[...systems]}
      itemToString={show}
      selectedItem={value}
      onChange={({ selectedItem }) => selectedItem && onChange(selectedItem)}
    />
  );
}
