import { IconButton } from '@carbon/react';
import { SidePanelClose, SidePanelOpen } from '@carbon/icons-react';
import { useId, useState, type ReactNode } from 'react';

interface Props {
  title: string;
  side: 'left' | 'right';
  children: ReactNode;
}

/** A labelled side panel that collapses to a narrow strip with one button. */
export function SidePanel({ title, side, children }: Props) {
  const [open, setOpen] = useState(true);
  const contentId = useId();
  const label = `${open ? 'Collapse' : 'Expand'} ${title.toLowerCase()}`;
  const Icon = open === (side === 'left') ? SidePanelClose : SidePanelOpen;
  return (
    <aside className={`side-panel ${side}${open ? '' : ' collapsed'}`} aria-label={title}>
      <div className="side-panel-header">
        {open && <h2>{title}</h2>}
        <IconButton
          kind="ghost"
          label={label}
          align={side === 'left' ? 'right' : 'left'}
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen(!open)}
        >
          <Icon />
        </IconButton>
      </div>
      <div id={contentId} className="side-panel-content" hidden={!open}>
        {children}
      </div>
    </aside>
  );
}
