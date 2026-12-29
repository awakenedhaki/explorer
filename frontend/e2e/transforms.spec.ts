import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';

import { TOKEN } from '../playwright.config';
import { serve, type Server } from './serve';
import { expect, test, type Page } from './test';

type XY = [number, number];
type Collection = {
  features: { properties: { name: string }; geometry: { coordinates: XY[][] } }[];
};

const FIXTURES = '../benchmarks/fixtures';
const WIDTH = 1150;
const HEIGHT = 950;
const cores = JSON.parse(readFileSync(`${FIXTURES}/tma_cores.geojson`, 'utf8')) as Collection;
let folder: string;
let slide: string;
let server: Server;

// Where the slide lies: turned by 25 degrees, 5 units a pixel, and mirrored.
const [A, B] = [5 * Math.cos(0.436), 5 * Math.sin(0.436)];
const [X, Y] = [-1353, 2644];
const TRUTH = [
  [A, B, X],
  [B, -A, Y],
  [0, 0, 1],
];
const toImage = ([x, y]: XY): XY => [
  (A * (x - X) + B * (y - Y)) / 25,
  (B * (x - X) - A * (y - Y)) / 25,
];
const centre = (name: string): XY => {
  const ring = cores.features.find((f) => f.properties.name === name)!.geometry.coordinates[0]!;
  const mid = (k: 0 | 1) =>
    (Math.min(...ring.map((p) => p[k])) + Math.max(...ring.map((p) => p[k]))) / 2;
  return [mid(0), mid(1)];
};

/** An uncompressed RGB TIFF of the cores as pink discs, the first one darker. */
function drawSlide(): Buffer {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 3, 244);
  for (const { properties, geometry } of cores.features) {
    const [cx, cy] = toImage(centre(properties.name));
    const [ex, ey] = toImage(geometry.coordinates[0]![0]!);
    const r = Math.hypot(ex - cx, ey - cy);
    for (let y = Math.ceil(cy - r); y <= cy + r; y++) {
      for (let x = Math.ceil(cx - r); x <= cx + r; x++) {
        if (Math.hypot(x - cx, y - cy) > r || x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) continue;
        const colour = properties.name === 'A1' ? [120, 60, 140] : [222, 150, 190];
        pixels.set(colour, (y * WIDTH + x) * 3);
      }
    }
  }
  const tags: [number, number, number, number][] = [
    [256, 4, 1, WIDTH],
    [257, 4, 1, HEIGHT],
    [258, 3, 3, 8 + pixels.length],
    [259, 3, 1, 1],
    [262, 3, 1, 2],
    [273, 4, 1, 8],
    [277, 3, 1, 3],
    [278, 4, 1, HEIGHT],
    [279, 4, 1, pixels.length],
  ];
  const head = Buffer.alloc(8);
  head.write('II');
  head.writeUInt16LE(42, 2);
  head.writeUInt32LE(8 + pixels.length + 6, 4);
  const bits = Buffer.from([8, 0, 8, 0, 8, 0]);
  const directory = Buffer.alloc(2 + tags.length * 12 + 4);
  directory.writeUInt16LE(tags.length, 0);
  tags.forEach(([tag, type, count, value], i) => {
    directory.writeUInt16LE(tag, 2 + i * 12);
    directory.writeUInt16LE(type, 4 + i * 12);
    directory.writeUInt32LE(count, 6 + i * 12);
    directory.writeUInt32LE(value, 10 + i * 12);
  });
  return Buffer.concat([head, pixels, bits, directory]);
}

/** The cores as they would be outlined on the slide. */
const outlined = () => {
  const drawn = structuredClone(cores);
  for (const { geometry } of drawn.features) {
    geometry.coordinates = geometry.coordinates.map((ring) => ring.map(toImage));
  }
  return { name: 'cores.geojson', mimeType: 'application/json', buffer: json(drawn) };
};
const json = (value: unknown) => Buffer.from(JSON.stringify(value));

test.beforeAll(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'tessellum-transforms-'));
  slide = path.join(folder, 'H&E slide.tif');
  writeFileSync(slide, drawSlide());
  server = await serve(`${FIXTURES}/tma.h5ad`, 8817, folder);
});
test.afterAll(() => {
  server?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

const start = async (page: Page, run: string) => {
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.goto(`${server.url}/?token=${TOKEN}`);
  await page.waitForFunction(() => window.__tessellum?.spatial().firstFrameAt != null);
  await page.getByRole('tab', { name: 'Workflow' }).click();
  await page.getByLabel('New run').fill(run);
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: /^Regions/ }).click();
};
const addSlide = async (page: Page) => {
  await page.getByLabel('Add an image').fill(slide);
  await expect(page.getByLabel('Name for it')).toHaveValue('H-E-slide');
  await page.getByLabel('Name for it').fill('he');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Not placed yet.')).toBeVisible({ timeout: 20_000 });
};
const click = async (page: Page, view: 'image' | 'spatial', [x, y]: XY) => {
  const box = (await page.getByTestId(`${view}-canvas`).boundingBox())!;
  const { target, zoom } = await page.evaluate(
    (of) => (of === 'image' ? window.__tessellum!.images() : window.__tessellum!.spatial()).camera!,
    view,
  );
  await page.mouse.click(
    box.x + box.width / 2 + (x - target[0]) * 2 ** zoom,
    box.y + box.height / 2 + (y - target[1]) * 2 ** zoom,
  );
};
const accessible = async (page: Page, part: string) => {
  const { violations } = await new AxeBuilder({ page }).include(part).analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
};
/** Assign cells to the cores outlined on the slide; all should be found. */
const useOutlines = async (page: Page) => {
  await page.getByRole('button', { name: 'Add to region files' }).click();
  const files = page.locator('.workflow-panel input[accept=".geojson,.json"]');
  await files.first().setInputFiles(outlined());
  await expect(page.locator('#step-regions-files-0-file')).toContainText('cores.geojson');
  for (const [id, option] of [
    ['id_property', 'name'],
    ['coordinate_system', 'pixels of he'],
  ]) {
    await page.locator(`#step-regions-files-0-${id}`).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(
    page.getByTestId('regions-report').getByRole('row', { name: 's1 3,000 0 0' }),
  ).toBeVisible({ timeout: 20_000 });
};

test('a slide is placed by landmarks, and regions drawn on it are used', async ({ page }) => {
  test.setTimeout(90_000);
  await start(page, 'landmarks');
  await addSlide(page);
  await page.getByRole('button', { name: 'Place by landmarks' }).click();
  await expect(page.getByTestId('image-canvas').locator('canvas')).toBeVisible();
  await page.waitForFunction(() => window.__tessellum?.images().camera != null);
  await page.waitForTimeout(500);
  const panel = page.getByTestId('landmark-panel');
  await expect(panel).toContainText('Click a place you recognise');

  const add = async (name: string, off = 0) => {
    const [x, y] = centre(name);
    await click(page, 'image', toImage([x, y]));
    await expect(panel).toContainText('same place in the spatial view');
    await page.waitForTimeout(400); // so that two clicks are not a double click
    await click(page, 'spatial', [x + off, y]);
    await page.waitForTimeout(400);
  };
  await add('A1');
  await add('A4');
  await expect(panel).toContainText('2 pairs always fit exactly');
  await add('C1');
  const rms = async () => {
    const text = await page.getByTestId('landmark-rms').innerText();
    return Number(text.replace(/[^\d.]/g, ''));
  };
  // The slide is mirrored, which three pairs can tell.
  await expect(panel).toContainText('if the image is mirrored');
  expect(await rms()).toBeGreaterThan(100);
  await page.getByText('The image is a mirror image').click();
  await expect(panel).not.toContainText('if the image is mirrored');
  await expect.poll(rms).toBeLessThan(15); // of about 5 units a pixel
  await expect(panel.getByRole('row')).toHaveCount(4);

  // A misplaced pair is pointed out, and can be corrected.
  await add('C4');
  await add('B2', 400);
  await expect(panel).toContainText('Check pair 5');
  await page.getByText('Show it under the cells').click();
  await page.waitForTimeout(800);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: 'test-results/landmarks-suspect.png' });
  await accessible(page, '.landmark-panel');
  await accessible(page, '[data-pane=image]');
  const marker = page.getByRole('button', { name: 'Landmark 5 in the spatial view' });
  const box = (await marker.locator('circle').last().boundingBox())!;
  const zoom = await page.evaluate(() => window.__tessellum!.spatial().camera!.zoom);
  const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] - 400 * 2 ** zoom, at[1], { steps: 5 });
  await page.mouse.up();
  await expect(panel).not.toContainText('Check pair 5');
  await expect.poll(rms).toBeLessThan(15);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/landmarks.png' });

  // The same with the keyboard.
  const place = () =>
    page.evaluate(() => window.__tessellum!.images().placing!.pairs[4]!.sample![0]);
  const before = await place();
  await marker.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => ((await place()) - before) * 2 ** zoom).toBeCloseTo(10, 1);
  await page.keyboard.press('Shift+ArrowLeft');
  await panel.getByRole('button', { name: 'Add a pair at the middle of both views' }).click();
  await expect(panel.getByRole('row')).toHaveCount(7);
  await page.getByRole('button', { name: 'Landmark 6 in the image' }).focus();
  await page.keyboard.press('Delete');
  await expect(panel.getByRole('row')).toHaveCount(6);

  await panel.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Placed on this sample by 5 landmarks.')).toBeVisible();
  await expect(page.locator('[data-pane=embedding]')).toBeVisible();
  await useOutlines(page);

  // Another placement makes the step stale.
  await page.getByRole('button', { name: 'Adjust landmarks' }).click();
  await expect(panel.getByRole('row')).toHaveCount(6);
  await panel.getByRole('button', { name: 'Delete pair 5' }).click();
  await panel.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.workflow-panel')).toContainText('results are out of date');
});

test('a slide is placed by a matrix, inverted if need be', async ({ page }) => {
  await start(page, 'matrix');
  await addSlide(page);
  // This one leads from the sample to the slide, and counts half units.
  const back = [
    [A / 12.5, B / 12.5, -(A * X + B * Y) / 25],
    [B / 12.5, -A / 12.5, -(B * X - A * Y) / 25],
    [0, 0, 1],
  ];
  const file = page.locator('.run-images input[type=file]').first();
  await file.setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from('1,2\n') });
  await expect(page.locator('.workflow-panel')).toContainText('2 or 3 rows of 3 numbers');
  await file.setInputFiles({
    name: 'he_imagealignment.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(back.map((row) => row.join()).join('\n')),
  });
  await expect(page.getByText('Placed on this sample by he_imagealignment.csv.')).toBeVisible();
  await page.getByRole('button', { name: 'Invert' }).click();
  await expect(page.getByText('Inverted.')).toBeVisible();
  await page.getByLabel('Pixel size (µm)').fill('2');
  await page.getByLabel('Pixel size (µm)').blur();
  const matrix = () =>
    page.evaluate(() => window.__tessellum!.images().transforms[0]!.matrix.flat());
  await expect.poll(async () => (await matrix())[0]).toBeCloseTo(TRUTH[0]![0]!, 6);
  (await matrix()).forEach((value, i) => expect(value).toBeCloseTo(TRUTH.flat()[i]!, 6));
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/matrix.png' });
  await accessible(page, '.side-panel.left');
  const panel = page.locator('.side-panel.left');
  expect(await panel.evaluate((p) => p.scrollWidth - p.clientWidth)).toBe(0);
  await useOutlines(page);
});

test('landmarks are exported from one run, and repeat the placement in another', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const panel = page.getByTestId('landmark-panel');
  const exported = page.getByRole('group', { name: 'Export landmarks' });
  const input = panel.locator('input[type=file]');
  const errors = page.locator('.workflow-panel');
  const matrix = () =>
    page.evaluate(() => window.__tessellum!.images().transforms[0]?.matrix ?? null);
  const pairs = () => page.evaluate(() => window.__tessellum!.images().placing!.pairs);
  const add = (places: { image?: XY; sample?: XY }[]) =>
    page.evaluate((all) => {
      for (const { image, sample } of all) {
        if (image) window.__tessellum!.images().addPoint('image', image);
        if (sample) window.__tessellum!.images().addPoint('sample', sample);
      }
    }, places);
  const download = async (form: 'JSON' | 'CSV') => {
    const saving = page.waitForEvent('download');
    await exported.getByRole('button', { name: form }).click();
    const file = await saving;
    return { name: file.suggestedFilename(), text: readFileSync((await file.path())!, 'utf8') };
  };
  const open = (name: string, text: string) =>
    input.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  const placing = async (run: string) => {
    await start(page, run);
    await addSlide(page);
    await page.getByRole('button', { name: 'Place by landmarks' }).click();
    await expect(panel).toBeVisible();
  };

  await placing('sender');
  await expect(exported.getByRole('button', { name: 'JSON' })).toBeDisabled();
  await page.getByText('The image is a mirror image').click();
  const whole = ['A1', 'A4', 'C1', 'C4'].map((name, i) => {
    const [x, y] = centre(name);
    return { image: toImage([x, y]), sample: [x + i / 3, y] as XY };
  });
  await add([...whole, { image: [5, 5] }]); // the last pair is not complete
  const { name, text } = await download('JSON');
  expect(name).toBe('he-landmarks.json');
  expect(text).not.toContain(folder);
  expect((JSON.parse(text) as { landmarks: unknown }).landmarks).toEqual(whole);
  const csv = await download('CSV');
  expect(csv.text.trim().split('\n')).toHaveLength(5);
  await panel.getByRole('button', { name: 'Delete pair 5' }).click();
  await expect(panel.getByTestId('landmark-rms')).toBeVisible();
  await panel.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Placed on this sample by 4 landmarks.')).toBeVisible();
  const sent = await matrix();
  const beside = JSON.parse((await download('JSON')).text) as { result: { matrix: unknown } };
  expect(beside.result.matrix).toEqual(sent);

  await placing('receiver');
  await open('other.json', text.replace(`"width": ${WIDTH}`, '"width": 99999'));
  await expect(errors).toContainText('99,999 by 950 pixels, and he has 1,150 by 950');
  expect(await pairs()).toEqual([]);
  await open(name, text);
  await expect(panel.getByRole('row')).toHaveCount(5);
  await expect(errors).not.toContainText('99,999');
  await expect(panel).not.toContainText('From the file');
  expect(await matrix()).toBeNull(); // not saved yet
  await accessible(page, '.landmark-panel');
  await panel.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Placed on this sample by 4 landmarks.')).toBeVisible();
  expect(await matrix()).toEqual(sent);

  // Pairs that are there are replaced only if the user says so.
  await page.getByRole('button', { name: 'Adjust landmarks' }).click();
  await expect(panel.getByRole('row')).toHaveCount(5);
  const three = csv.text.trim().split('\n').slice(0, 4).join('\n');
  const dialog = page.getByRole('dialog', { name: 'Replace the landmarks?' });
  await open('pairs.csv', three);
  await expect(dialog).toContainText('The file has 3 pairs. They would replace the 4 pairs here.');
  await dialog.getByRole('button', { name: 'Keep' }).click();
  await expect(dialog).toBeHidden();
  expect(await pairs()).toHaveLength(4);
  await open('pairs.csv', three);
  await dialog.getByRole('button', { name: 'Replace' }).click();
  await expect(panel.getByRole('row')).toHaveCount(4);
  await expect(panel).toContainText('A CSV file does not say which image');
  await expect(page.getByRole('switch', { name: 'The image is a mirror image' })).toBeChecked();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/landmark-files.png' });
  const side = page.locator('.side-panel.left');
  expect(await side.evaluate((p) => p.scrollWidth - p.clientWidth)).toBe(0);
});
