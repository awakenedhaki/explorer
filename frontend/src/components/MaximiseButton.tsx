import { IconButton } from '@carbon/react';
import { Maximize, Minimize } from '@carbon/icons-react';

export interface Maximising {
  maximised: boolean;
  onMaximise: () => void;
}

/** Fill the views area with one view, or restore both. */
export function MaximiseButton({ maximised, onMaximise, view }: Maximising & { view: string }) {
  return (
    <IconButton
      kind="ghost"
      size="sm"
      label={maximised ? `Show both views` : `Maximise the ${view} view`}
      align="left"
      aria-pressed={maximised}
      onClick={onMaximise}
    >
      {maximised ? <Minimize /> : <Maximize />}
    </IconButton>
  );
}
