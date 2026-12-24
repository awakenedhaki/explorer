/** Geometry for the summary charts, kept apart so it can be unit-tested. */
import { area, curveMonotoneY } from 'd3-shape';

import { categoryColour, MISSING } from './palettes';

export interface Segment {
  label: string;
  count: number;
  start: number;
  share: number;
  colour: readonly number[];
}

/** Category shares of one bar, in category order, missing last. */
export function segments(counts: number[], missing: number, categories: string[], dark: boolean) {
  const total = counts.reduce((a, b) => a + b, 0) + missing;
  const out: Segment[] = [];
  let start = 0;
  const push = (label: string, count: number, colour: readonly number[]) => {
    const share = total === 0 ? 0 : count / total;
    out.push({ label, count, start, share, colour });
    start += share;
  };
  counts.forEach((count, code) =>
    push(categories[code] as string, count, categoryColour(code, dark)),
  );
  if (missing > 0) push('missing', missing, MISSING);
  return out;
}

/** The violin outline of one histogram, widest at the largest bin. */
export function violinPath(
  counts: number[],
  edges: number[],
  halfWidth: number,
  y: (v: number) => number,
) {
  const peak = Math.max(1, ...counts);
  const points = counts.map((count, i) => ({
    y: y(((edges[i] as number) + (edges[i + 1] as number)) / 2),
    w: (count / peak) * halfWidth,
  }));
  return (
    area<{ y: number; w: number }>()
      .y((p) => p.y)
      .x0((p) => -p.w)
      .x1((p) => p.w)
      .curve(curveMonotoneY)(points) ?? ''
  );
}
