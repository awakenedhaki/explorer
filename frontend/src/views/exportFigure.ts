/** Export what a view shows as a PNG or SVG figure. */
import { Deck } from '@deck.gl/core';

import { channelLegend } from '../lib/channels';
import { cssColour } from '../lib/colourmaps';
import { formatValue, tallies, zeroColour } from '../lib/continuous';
import { downloadBlob, fileName } from '../lib/download';
import {
  background,
  figureSvg,
  layout,
  MARGIN,
  TITLE_HEIGHT,
  type ColourBar,
  type Figure,
  type LegendEntry,
} from '../lib/figure';
import { categoryColour, MISSING } from '../lib/palettes';
import { scaleBar } from '../lib/scalebar';
import { imageOn, opacityOf } from '../state/imageSwitch';
import { displayOf, useChannels } from '../state/channels';
import { useDataset } from '../state/dataset';
import { shownOutlines } from '../state/regions';
import { useSpatial, type CellStyle } from '../state/spatial';
import { useView, type Camera } from '../state/view';
import {
  embeddingLayers,
  NEUTRAL,
  pointData,
  regionLayers,
  spatialLayers,
  VIEWS,
  type ViewName,
} from './layers';

export type Format = { kind: 'png'; scale: 1 | 2 | 4 } | { kind: 'svg' };
export interface Size {
  width: number;
  height: number;
}

/** Pixels per CSS pixel of the points embedded in an SVG. */
const SVG_SCALE = 2;
const RENDER_TIMEOUT_MS = 60_000;
const number = new Intl.NumberFormat();

/** Cells per category, and cells with none, among `cells`. */
function countCodes(codes: Int32Array | null, cells: Int32Array, categories: number) {
  const counts = new Array<number>(categories).fill(0);
  let missing = 0;
  for (const cell of cells) {
    const code = codes?.[cell] ?? -1;
    if (code < 0) missing++;
    else counts[code] = (counts[code] ?? 0) + 1;
  }
  return { counts, missing };
}

/**
 * What the colours mean, with cell counts.
 *
 * @param cells The cells of the sample drawn; null when every cell is, so
 *   that the counts are always those of the figure.
 */
function legend(cells: Int32Array | null): {
  heading: string;
  entries: LegendEntry[];
  colourBar: ColourBar | null;
} {
  const view = useView.getState();
  const { colourBy, categories, dark, shownRange } = view;
  if (colourBy === null) return { heading: '', entries: [], colourBar: null };
  const entry = (rgb: LegendEntry['rgb'], label: string, n: number) => ({
    rgb,
    label: `${label} (${number.format(n)})`,
  });
  const all = view.values;
  const values = all && cells ? Float32Array.from(cells, (cell) => all[cell] ?? NaN) : all;
  if (values === null || shownRange === null) {
    const { counts, missing } = cells ? countCodes(view.codes, cells, categories.length) : view;
    const shown = categories
      .map((label, code) => entry(categoryColour(code, dark), label, counts[code] ?? 0))
      .filter((_, code) => !view.hidden[code]);
    if (missing > 0) shown.push(entry(MISSING, 'missing', missing));
    return { heading: colourBy, entries: shown, colourBar: null };
  }
  const tally = tallies(values, shownRange.max);
  const entries: LegendEntry[] = [];
  if (view.zerosGrey && tally.zeros > 0) entries.push(entry(zeroColour(dark), 'zero', tally.zeros));
  if (tally.missing > 0) entries.push(entry(MISSING, 'missing', tally.missing));
  const source = view.colourKind === 'gene' ? (view.layer ?? 'main matrix') : 'cell column';
  return {
    heading: `${colourBy}, ${source}`,
    entries,
    colourBar: {
      stops: Array.from({ length: 33 }, (_, i) => cssColour(view.colourMap, Math.min(255, 8 * i))),
      min: formatValue(shownRange.min),
      max: `${tally.above > 0 ? '≥ ' : ''}${formatValue(shownRange.max)}`,
    },
  };
}

/** What the legend says of the cells of the sample, when not of their colours. */
function plainLegend(style: CellStyle): ReturnType<typeof legend> {
  const { visible, positions } = useSpatial.getState();
  const n = visible ? visible.filter((v) => v > 0).length : (positions?.length ?? 0) / 2;
  const label = `cells, in one colour (${number.format(n)})`;
  return style === 'neutral'
    ? { heading: 'Cells', entries: [{ rgb: NEUTRAL, label }], colourBar: null }
    : { heading: 'Cells are hidden', entries: [], colourBar: null };
}

function describe(view: ViewName, { width, height }: Size): Figure {
  const name = useDataset.getState().info?.name ?? '';
  const { embedding, dark } = useView.getState();
  const { sample, camera, info, indices, cellStyle } = useSpatial.getState();
  const spatial = view === 'spatial';
  const image = spatial ? imageOn() : null;
  return {
    title: `${name}: ${spatial ? `sample ${sample}` : embedding}`,
    width,
    height,
    ...(spatial && cellStyle !== 'colour'
      ? plainLegend(cellStyle)
      : legend(spatial ? indices : null)),
    image: image && {
      heading: `Image: ${image.source}`,
      entries: channelLegend(image, displayOf(useChannels.getState(), image)),
    },
    scaleBar:
      spatial && camera && info ? scaleBar(camera.zoom, info.microns_per_unit ?? null) : null,
    dark,
  };
}

/** The view's camera and layers, for a canvas `scale` times its size. */
function scene(view: ViewName, scale: number): { camera: Camera | null; layers: object[] } {
  if (view === 'embedding') {
    const { camera, positions, colours, embedded, pointSize } = useView.getState();
    const data = pointData(positions, colours, embedded);
    return { camera, layers: embeddingLayers(data, pointSize * scale) };
  }
  const { camera, positions, colours, visible, info, ...rest } = useSpatial.getState();
  const data = pointData(positions, colours, visible);
  const image = imageOn();
  const display = image ? displayOf(useChannels.getState(), image) : undefined;
  const { dark } = useView.getState();
  return {
    camera,
    layers: [
      ...spatialLayers(data, info, image, opacityOf(image), display, rest.cellStyle, 0.5 * scale),
      ...regionLayers(shownOutlines(rest.sample), dark, scale),
    ],
  };
}

/**
 * Draw a view again, off screen, at `scale` times its size.
 *
 * The canvas is larger and zoomed in, rather than denser, so the tissue image
 * is drawn from the pyramid level that suits the exported size.
 */
async function drawPoints(view: ViewName, size: Size, scale: number): Promise<HTMLCanvasElement> {
  const { camera, layers } = scene(view, scale);
  if (camera === null) throw new Error('the view has not loaded yet');
  const canvas = document.createElement('canvas');
  const copy = document.createElement('canvas');
  canvas.width = copy.width = Math.round(size.width * scale);
  canvas.height = copy.height = Math.round(size.height * scale);
  // deck.gl sizes a canvas from its layout, so it must be in the page.
  const holder = document.createElement('div');
  holder.style.cssText = 'position: fixed; left: -100000px; top: 0';
  holder.setAttribute('aria-hidden', 'true');
  holder.append(canvas);
  document.body.append(holder);
  let deck: Deck | undefined;
  let timer: number | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timer = window.setTimeout(
        () => reject(new Error('drawing the figure took too long')),
        RENDER_TIMEOUT_MS,
      );
      deck = new Deck({
        canvas,
        width: canvas.width,
        height: canvas.height,
        useDevicePixels: false,
        views: VIEWS[view],
        viewState: { ...camera, zoom: camera.zoom + Math.log2(scale) },
        layers: layers as never[],
        onError: reject,
        onAfterRender: ({ gl }: { gl: WebGL2RenderingContext }) => {
          // The size is set, and image tiles arrive, over the first frames.
          if (canvas.width !== copy.width || canvas.height !== copy.height) return;
          if (!(layers as { isLoaded: boolean }[]).every((layer) => layer.isLoaded)) return;
          if (gl.drawingBufferWidth < copy.width || gl.drawingBufferHeight < copy.height) {
            reject(new Error('this view is too large to export at this scale'));
            return;
          }
          copy.getContext('2d')?.drawImage(canvas, 0, 0);
          resolve();
        },
      } as never);
    });
  } finally {
    window.clearTimeout(timer);
    deck?.finalize();
    // Browsers keep few WebGL contexts, and drop the oldest: the views' own.
    canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    holder.remove();
  }
  return copy;
}

function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('could not write the image'))),
      'image/png',
    ),
  );
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('could not read the image'));
    reader.readAsDataURL(blob);
  });
}

async function loadImage(svg: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  return image;
}

async function figurePng(figure: Figure, points: HTMLCanvasElement, scale: number): Promise<Blob> {
  const { width, height } = layout(figure);
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('could not draw the figure');
  ctx.fillStyle = background(figure.dark);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(points, MARGIN * scale, TITLE_HEIGHT * scale);
  ctx.drawImage(await loadImage(figureSvg(figure, null, scale)), 0, 0);
  return toPng(canvas);
}

/** Download the view as it is now, `size` CSS pixels large. */
export async function exportFigure(view: ViewName, size: Size, format: Format): Promise<void> {
  const figure = describe(view, size);
  const scale = format.kind === 'png' ? format.scale : SVG_SCALE;
  const points = await drawPoints(view, size, scale);
  const name = fileName(figure.title.replace(': ', '.'));
  if (format.kind === 'png') {
    downloadBlob(await figurePng(figure, points, scale), `${name}@${scale}x.png`);
  } else {
    const svg = figureSvg(figure, await dataUrl(await toPng(points)));
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${name}.svg`);
  }
}
