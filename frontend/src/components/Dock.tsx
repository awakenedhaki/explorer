import type { ReactNode } from 'react';

import { useLayout, type Size } from '../state/layout';
import { Divider } from './Divider';

interface Props {
  id: string;
  label: string;
  open: boolean;
  size: Size;
  className: string;
  children: ReactNode;
}

/** A panel at a side of the window, with the divider that resizes it. */
export function Dock({ id, label, open, size, className, children }: Props) {
  const value = useLayout((s) => s.layout[size]);
  const side = size === 'code_height' ? 'height' : 'width';
  const divider = <Divider size={size} label={`Resize ${label.toLowerCase()}`} controls={id} />;
  return (
    <aside
      id={id}
      className={`dock ${size === 'code_height' ? 'below' : ''}`}
      aria-label={label}
      hidden={!open}
      style={{ [side]: value }}
    >
      {size !== 'left_width' && divider}
      <div className={className}>{children}</div>
      {size === 'left_width' && divider}
    </aside>
  );
}
