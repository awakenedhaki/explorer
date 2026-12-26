import { cssColour } from '../../lib/colourmaps';
import { colourLimit } from './logScale';
import { squares } from './pixels';

interface Props {
  bins: number;
  /** Columns from the left and rows from the bottom. */
  x: number[];
  y: number[];
  /** What each bin is coloured by, from 0. */
  colours: number[];
  label: string;
}

/** Square bins in viridis, for a report. */
export function BinsSvg({ bins, x, y, colours, label }: Props) {
  const limit = colourLimit(colours);
  const byColour = new Map<number, [number, number][]>();
  colours.forEach((value, i) => {
    // 64 steps of colour are as many as an eye can tell apart here.
    const entry = Math.min(255, 4 * Math.round(64 * Math.min(1, value / limit)));
    const corner: [number, number] = [x[i] as number, bins - 1 - (y[i] as number)];
    const same = byColour.get(entry);
    if (same) same.push(corner);
    else byColour.set(entry, [corner]);
  });
  return (
    <svg className="plot" viewBox={`0 0 ${bins} ${bins}`} role="img" aria-label={label}>
      {[...byColour].map(([entry, corners]) => (
        <path key={entry} d={squares(corners, 1)} fill={cssColour('viridis', entry)} />
      ))}
    </svg>
  );
}
