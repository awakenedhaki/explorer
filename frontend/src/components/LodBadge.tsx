import { useLod } from '../state/lod';
import type { ViewName } from '../views/layers';

const number = new Intl.NumberFormat();

/** Says when a view draws only some of its cells. */
export function LodBadge({ view }: { view: ViewName }) {
  const drawn = useLod((s) => s.drawn[view]);
  if (drawn === null) return null;
  return (
    <div className="lod-badge" data-testid={`${view}-lod`}>
      {drawn.mode === 'view'
        ? 'Showing every cell in view'
        : `Showing ${number.format(drawn.cells.length)} of ${number.format(drawn.total)} cells`}
    </div>
  );
}
