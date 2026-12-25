/** Blue for positive and orange for negative, stronger as `share` nears 1 or -1. */
export function shade(share: number | null): string | undefined {
  if (share === null) return undefined;
  const rgb = share > 0 ? '69 137 255' : '255 131 43';
  return `rgb(${rgb} / ${(0.6 * Math.min(1, Math.abs(share))).toFixed(3)})`;
}
