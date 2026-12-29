/** A picture of a view, against what Python computed for each pixel. */
import { readFileSync } from 'node:fs';

import { expect, type Page } from './test';

/** How far a picture of a view is from what Python computed, of 255. */
export async function difference(
  page: Page,
  png: Buffer,
  /** Red, green and blue from 0 to 255, as `<f4`. */
  expected: string,
  /** The width of the image. */
  columns: number,
  { left = 0, top = 0, view = 'spatial' as 'spatial' | 'image' } = {},
) {
  const box = (await page.getByTestId(`${view}-canvas`).boundingBox())!;
  expect([box.x, box.width].map((n) => n % 1)).toEqual([0, 0]);
  return page.evaluate(
    async ({ png, expected, view, left, top, width, height, columns }) => {
      const bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
      const wanted = new Float32Array(bytes(expected).buffer);
      const bitmap = await createImageBitmap(new Blob([bytes(png)]));
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const hook = window.__tessellum!;
      const { camera } = view === 'image' ? hook.images() : hook.spatial();
      // An image being placed is drawn in its own pixels.
      const matrix =
        view === 'image'
          ? [
              [1, 0, 0],
              [0, 1, 0],
            ]
          : hook.spatial().image!.to_sample;
      const [[a, b, c], [d, e, f]] = matrix as [[number, number, number], [number, number, number]];
      const k = 2 ** camera!.zoom;
      let worst = 0;
      let checked = 0;
      // The middle, away from the scale bar and the buttons.
      for (let sy = Math.ceil(height * 0.2); sy < height * 0.8; sy++) {
        for (let sx = Math.ceil(width * 0.2); sx < width * 0.8; sx++) {
          const x = camera!.target[0] + (sx + 0.5 - width / 2) / k - c;
          const y = camera!.target[1] + (sy + 0.5 - height / 2) / k - f;
          const u = (e * x - b * y) / (a * e - b * d);
          const v = (a * y - d * x) / (a * e - b * d);
          // Edges of tiles are smoothed, and those of pixels may round either way.
          const edge = (t: number, every: number) => Math.abs(t / every - Math.round(t / every)) * every; // prettier-ignore
          if (Math.min(edge(u, 1), edge(v, 1)) < 0.05) continue;
          if (Math.min(edge(u, 256), edge(v, 256)) < 0.5) continue;
          const at = 4 * ((sy + top) * bitmap.width + sx + left);
          const from = 3 * (Math.floor(v) * columns + Math.floor(u));
          for (let i = 0; i < 3; i++)
            worst = Math.max(worst, Math.abs(data[at + i]! - wanted[from + i]!));
          checked++;
        }
      }
      return { worst, checked };
    },
    {
      png: png.toString('base64'),
      expected: readFileSync(expected).toString('base64'),
      view,
      left,
      top,
      width: box.width,
      height: box.height,
      columns,
    },
  );
}
