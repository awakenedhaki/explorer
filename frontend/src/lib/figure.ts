/**
 * A view as a figure: its drawn points as an image, with the title, legend
 * and scale bar as SVG elements. The PNG export draws the same SVG.
 */
import type { Rgb } from './palettes';
import type { ScaleBar } from './scalebar';

export interface LegendEntry {
  rgb: Rgb;
  label: string;
}

export interface ColourBar {
  /** CSS colours from the lowest value to the highest. */
  stops: string[];
  min: string;
  max: string;
}

export interface Figure {
  title: string;
  /** Size of the view, in CSS pixels. */
  width: number;
  height: number;
  /** What colours the cells; empty when nothing does. */
  heading: string;
  entries: LegendEntry[];
  colourBar: ColourBar | null;
  scaleBar: ScaleBar | null;
  dark: boolean;
}

export const MARGIN = 16;
export const TITLE_HEIGHT = 40;
const ROW = 20;
const BAR_WIDTH = 160;
/** A generous width per character at 12 pixels, so labels are not cut. */
const CHARACTER = 7.5;

export function background(dark: boolean): string {
  return dark ? '#161616' : '#ffffff';
}

function escape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function textWidth(text: string): number {
  return text.length * CHARACTER;
}

interface Layout {
  width: number;
  height: number;
  /** Legend entries per column. */
  rows: number;
  columnWidth: number;
}

/** Overall size; a long legend wraps into columns as high as the view. */
export function layout({ width, height, heading, entries, colourBar }: Figure): Layout {
  const top = ROW + (colourBar ? 2 * ROW : 0);
  const rows = Math.max(1, Math.floor((height - top) / ROW));
  const columnWidth = Math.ceil(24 + Math.max(0, ...entries.map((e) => textWidth(e.label))));
  const legend = Math.max(
    textWidth(heading),
    colourBar ? BAR_WIDTH : 0,
    Math.ceil(entries.length / rows) * columnWidth,
  );
  return {
    width: Math.ceil(MARGIN + width + (legend > 0 ? MARGIN + legend : 0) + MARGIN),
    height: Math.ceil(TITLE_HEIGHT + height + MARGIN),
    rows,
    columnWidth,
  };
}

function legendSvg(figure: Figure, { rows, columnWidth }: Layout): string {
  const { heading, entries, colourBar } = figure;
  const x = MARGIN + figure.width + MARGIN;
  let y = TITLE_HEIGHT;
  const parts = [`<text x="${x}" y="${y + 12}" font-weight="600">${escape(heading)}</text>`];
  y += ROW;
  if (colourBar) {
    const { stops, min, max } = colourBar;
    const list = stops.map(
      (colour, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${colour}"/>`,
    );
    parts.push(
      `<defs><linearGradient id="colour-bar">${list.join('')}</linearGradient></defs>`,
      `<rect x="${x}" y="${y}" width="${BAR_WIDTH}" height="12" fill="url(#colour-bar)"/>`,
      `<text x="${x}" y="${y + 26}">${escape(min)}</text>`,
      `<text x="${x + BAR_WIDTH}" y="${y + 26}" text-anchor="end">${escape(max)}</text>`,
    );
    y += 2 * ROW;
  }
  entries.forEach(({ rgb, label }, i) => {
    const left = x + Math.floor(i / rows) * columnWidth;
    const middle = y + (i % rows) * ROW + ROW / 2;
    parts.push(
      `<circle cx="${left + 6}" cy="${middle}" r="6" fill="rgb(${rgb.join(',')})"/>`,
      `<text x="${left + 20}" y="${middle + 4}">${escape(label)}</text>`,
    );
  });
  return parts.join('');
}

function scaleBarSvg({ pixels, label }: ScaleBar, figure: Figure): string {
  const x = MARGIN + 16;
  const y = TITLE_HEIGHT + figure.height - 48;
  const width = Math.max(pixels, textWidth(label)) + 16;
  return (
    `<rect x="${x}" y="${y}" width="${width}" height="32" fill="${background(figure.dark)}"/>` +
    `<rect x="${x + 8}" y="${y + 6}" width="${pixels}" height="4" fill="currentColor"/>` +
    `<text x="${x + 8}" y="${y + 25}">${escape(label)}</text>`
  );
}

/**
 * The figure as SVG text.
 *
 * @param points The drawn points as an image URL. Without it, the background
 *   and points are left out, to be drawn under the SVG.
 * @param scale Size of the SVG, in pixels per CSS pixel.
 */
export function figureSvg(figure: Figure, points: string | null, scale = 1): string {
  const size = layout(figure);
  const { width, height } = size;
  const ink = figure.dark ? '#f4f4f4' : '#161616';
  const drawn =
    points === null
      ? ''
      : `<rect width="${width}" height="${height}" fill="${background(figure.dark)}"/>` +
        `<image x="${MARGIN}" y="${TITLE_HEIGHT}" width="${figure.width}" ` +
        `height="${figure.height}" href="${points}"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" ` +
    `height="${height * scale}" viewBox="0 0 ${width} ${height}" color="${ink}" fill="${ink}" ` +
    `font-family="'IBM Plex Sans', Helvetica, Arial, sans-serif" font-size="12">` +
    drawn +
    `<text x="${MARGIN}" y="26" font-size="16" font-weight="600">${escape(figure.title)}</text>` +
    (figure.heading ? legendSvg(figure, size) : '') +
    (figure.scaleBar ? scaleBarSvg(figure.scaleBar, figure) : '') +
    '</svg>'
  );
}
