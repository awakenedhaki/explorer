import { useEffect, useState } from 'react';

import { api } from '../api/client';
import { useView } from '../state/view';

const names = new Map<number, string>();

/** The hovered cell's name, index and the value it is coloured by. */
export function Tooltip() {
  const { hover, codes, categories, colourBy } = useView();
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

  if (hover === null) return null;
  const code = codes?.[hover.index];
  const value = code === undefined ? null : code < 0 ? 'missing' : categories[code];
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
