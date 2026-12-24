import { useEffect, useState } from 'react';

import { api } from '../api/client';
import { formatValue } from '../lib/continuous';
import { useView, type Hover } from '../state/view';

const names = new Map<number, string>();

/** The hovered cell's name, index and the value it is coloured by. */
export function Tooltip({ view }: { view: Hover['view'] }) {
  const { hover, codes, values, categories, colourBy } = useView();
  const [, setFetched] = useState(0); // re-render when a name arrives

  useEffect(() => {
    if (hover === null || names.has(hover.index)) return;
    const index = hover.index;
    const timer = window.setTimeout(async () => {
      const { data } = await api.GET('/api/cells/{index}', { params: { path: { index } } });
      if (data) {
        names.set(index, data.name);
        setFetched((n) => n + 1);
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [hover]);

  if (hover === null || hover.view !== view) return null;
  const code = codes?.[hover.index];
  const number = values?.[hover.index];
  const value =
    number !== undefined
      ? formatValue(number)
      : code === undefined
        ? null
        : code < 0
          ? 'missing'
          : categories[code];
  return (
    <div className="tooltip" role="status" style={{ left: hover.x + 12, top: hover.y + 12 }}>
      <div className="tooltip-name">{names.get(hover.index) ?? '…'}</div>
      <div>cell {hover.index}</div>
      {colourBy && value !== null && (
        <div>
          {colourBy}: {value}
        </div>
      )}
    </div>
  );
}
