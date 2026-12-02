/** A scale bar for an orthographic view. */

export interface ScaleBar {
  /** Length on screen, in pixels. */
  pixels: number;
  label: string;
}

/** The largest 1, 2 or 5 times a power of ten that is at most `value`. */
export function niceLength(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  const leading = value / power;
  return (leading >= 5 ? 5 : leading >= 2 ? 2 : 1) * power;
}

/**
 * A bar of a round length, at most `maxPixels` long.
 *
 * @param zoom The view's zoom: one coordinate unit is 2^zoom pixels.
 * @param micronsPerUnit Micrometres per coordinate unit; null when unknown,
 *   so the bar is labelled in coordinate units.
 */
export function scaleBar(zoom: number, micronsPerUnit: number | null, maxPixels = 120): ScaleBar {
  const pixelsPerUnit = 2 ** zoom;
  const perUnit = micronsPerUnit ?? 1;
  const length = niceLength((maxPixels / pixelsPerUnit) * perUnit);
  const unit = micronsPerUnit === null ? (length === 1 ? 'unit' : 'units') : 'µm';
  return {
    pixels: (length / perUnit) * pixelsPerUnit,
    label: `${new Intl.NumberFormat('en').format(length)} ${unit}`,
  };
}
