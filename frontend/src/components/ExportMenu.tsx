import { OverflowMenu, OverflowMenuItem } from '@carbon/react';
import { Image } from '@carbon/icons-react';

import { useSession } from '../state/session';
import { exportFigure, type Format, type Size } from '../views/exportFigure';
import type { ViewName } from '../views/layers';

const FORMATS: { text: string; format: Format }[] = [
  { text: 'PNG, 1×', format: { kind: 'png', scale: 1 } },
  { text: 'PNG, 2×', format: { kind: 'png', scale: 2 } },
  { text: 'PNG, 4×', format: { kind: 'png', scale: 4 } },
  { text: 'SVG', format: { kind: 'svg' } },
];

/** Download a view as a figure. */
export function ExportMenu({ view, size }: { view: ViewName; size: Size | null }) {
  const attempt = useSession((s) => s.attempt);
  const label = `Export the ${view} view`;
  return (
    <OverflowMenu size="sm" flipped renderIcon={Image} iconDescription={label} aria-label={label}>
      {FORMATS.map(({ text, format }) => (
        <OverflowMenuItem
          key={text}
          itemText={text}
          disabled={size === null}
          onClick={() => size && void attempt(() => exportFigure(view, size, format))}
        />
      ))}
    </OverflowMenu>
  );
}
