import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import { parseBoardFile, serializeBoard, type Board } from '../../src/shared/board';
import { png } from '../fixtures/image-bytes';
import { binary, disk, expect, test, type Desktop } from './desktop';
import { nativeKey } from './settings-helpers';

const exif = Buffer.from([
  0xFF, 0xE1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4D, 0x4D, 0x00, 0x2A, 0x00, 0x00, 0x00, 0x08,
  0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

async function rotatedJpeg(dir: string, name: string, w: number, h: number) {
  const source = path.join(dir, `${name}-source.png`);
  const plain = path.join(dir, `${name}-plain.jpg`);
  const file = path.join(dir, `${name}.jpg`);
  await writeFile(source, png(80, 48, 255, 3));
  execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-z', String(h), String(w), source, '--out', plain], { stdio: 'ignore' });
  const bytes = await readFile(plain);
  await writeFile(file, Buffer.concat([bytes.subarray(0, 2), exif, bytes.subarray(2)]));
  return file;
}

async function pngFile(dir: string, name: string, w: number, h: number, alpha = 255) {
  const file = path.join(dir, `${name}.png`);
  await writeFile(file, png(w, h, alpha, w % 251));
  return file;
}

async function stubClipboard(app: ElectronApplication, contents: { png?: string; files?: string[] }) {
  await app.evaluate(({ clipboard, ClipboardItem }, { png, files }) => {
    const fs = process.getBuiltinModule('node:fs');
    const url = process.getBuiltinModule('node:url');
    const g = globalThis as unknown as { writes: string[][] };
    g.writes ??= [];
    clipboard.write = async (items) => { g.writes.push(items.flatMap(item => item.types)); };
    clipboard.writeText = async () => {};
    clipboard.read = async () => [new ClipboardItem(png
      ? { 'image/png': new Blob([fs.readFileSync(png)], { type: 'image/png' }) }
      : { 'text/uri-list': files!.map(file => url.pathToFileURL(file).href).join('\r\n'), 'text/plain': files!.join('\n') })];
  }, contents);
}

async function clipboardWrites(app: ElectronApplication) {
  return app.evaluate(() => (globalThis as unknown as { writes?: string[][] }).writes ?? []);
}

async function paste(desk: Desktop, x: number, y: number) {
  await desk.page.getByTestId('canvas').click({ position: { x, y }, button: 'right' });
  await desk.page.getByRole('menuitem', { name: 'Paste', exact: true }).click();
}

async function menu(desk: Desktop, x: number, y: number, item: string) {
  await desk.page.mouse.click(x, y, { button: 'right' });
  await desk.page.getByRole('menuitem', { name: item, exact: true }).click();
}

const images = (page: Page) => page.locator('img.wb-image');

async function startSampling(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { samples: { id: string; src: string; width: number }[]; sampler?: number };
    w.samples = [];
    clearInterval(w.sampler);
    w.sampler = window.setInterval(() => {
      for (const image of document.querySelectorAll<HTMLImageElement>('img.wb-image')) {
        w.samples.push({ id: image.closest<HTMLElement>('[data-box-id]')?.dataset.boxId ?? '', src: image.getAttribute('src') ?? '', width: image.naturalWidth });
      }
    }, 3);
  });
}

async function samples(page: Page) {
  return page.evaluate(() => (window as unknown as { samples: { id: string; src: string; width: number }[] }).samples);
}

async function converted(page: Page, count: number) {
  await expect.poll(async () => images(page).evaluateAll(list =>
    list.filter(image => /\?v=\d+$/.test(image.getAttribute('src') ?? '') && (image as HTMLImageElement).naturalWidth > 0).length),
  { timeout: 20_000 }).toBe(count);
}

function cacheFolders() {
  return readdirSync(os.tmpdir()).filter(name => name.startsWith('whiteboard-png-')).map(name => path.join(os.tmpdir(), name));
}

function cachedPng(id: string, ignored: ReadonlySet<string>) {
  for (const folder of cacheFolders().filter(folder => !ignored.has(folder))) {
    try { return { folder, mtime: statSync(path.join(folder, id)).mtimeMs }; } catch { continue; }
  }
  return undefined;
}

async function fileImages(file: string) {
  return parseBoardFile(await readFile(file, 'utf8')).images as Record<string, string>;
}

async function launch(profile: string) {
  const app = await electron.launch({ colorScheme: null, executablePath: binary,
    args: ['--user-data-dir=' + profile, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] });
  const page = await app.firstWindow();
  await page.getByTestId('canvas').waitFor();
  return { app, page };
}

async function openIn(app: ElectronApplication, file: string) {
  await app.evaluate(({ dialog, Menu, BrowserWindow }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    const item = Menu.getApplicationMenu()?.items.find(m => m.label === 'File')?.submenu?.items.find(m => m.label.startsWith('Open'));
    item!.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  }, file);
}

async function drop(page: Page, x: number, y: number, files: { name: string; type: string; base64: string }[], uri?: string) {
  await page.getByTestId('canvas').evaluate((viewport, { x, y, files, uri }) => {
    const transfer = new DataTransfer();
    for (const file of files) {
      const bytes = Uint8Array.from(atob(file.base64), character => character.charCodeAt(0));
      transfer.items.add(new File([bytes], file.name, { type: file.type }));
    }
    if (uri) transfer.setData('text/uri-list', uri);
    const bounds = viewport.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + x, clientY: bounds.top + y };
    viewport.dispatchEvent(new DragEvent('dragover', init));
    viewport.dispatchEvent(new DragEvent('drop', init));
  }, { x, y, files, uri });
}

test('pasted pictures display at once, convert in the background and save as JPEG and WebP with a session PNG cache', async ({ desk }) => {
  test.setTimeout(150_000);
  const earlier = new Set(cacheFolders());
  const photo = await rotatedJpeg(desk.dir, 'Rotated photo', 5000, 3000);
  const opaque = await pngFile(desk.dir, 'opaque', 1600, 1200);
  const clear = await pngFile(desk.dir, 'clear', 800, 600, 128);
  const file = await desk.save('Pictures.whiteboard');
  await startSampling(desk.page);

  await stubClipboard(desk.app, { files: [photo] });
  await paste(desk, 80, 80);
  await expect(images(desk.page)).toHaveCount(1);
  const photoBox = desk.page.locator('[data-box-id]').filter({ has: desk.page.locator('img[alt="Rotated photo"]') });
  const photoId = (await photoBox.getAttribute('data-box-id'))!;
  await expect.poll(() => photoBox.locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const before = await photoBox.boundingBox();
  await converted(desk.page, 1);
  expect(await photoBox.boundingBox()).toEqual(before);
  expect(before!.height / before!.width).toBeCloseTo(5000 / 3000, 2);

  await stubClipboard(desk.app, { png: opaque });
  await paste(desk, 700, 80);
  await expect(images(desk.page)).toHaveCount(2);
  await converted(desk.page, 2);
  await stubClipboard(desk.app, { png: clear });
  await paste(desk, 700, 500);
  await expect(images(desk.page)).toHaveCount(3);
  await converted(desk.page, 3);

  const seen = await samples(desk.page);
  for (const id of new Set(seen.map(sample => sample.id))) {
    const own = seen.filter(sample => sample.id === id);
    const firstShown = own.findIndex(sample => sample.width > 0);
    expect(firstShown).toBeGreaterThanOrEqual(0);
    expect(own[firstShown].src).not.toMatch(/\?v=/);
    expect(own.slice(firstShown).every(sample => sample.width > 0)).toBe(true);
    expect(own.some(sample => /\?v=1$/.test(sample.src))).toBe(true);
  }

  await expect.poll(async () => Object.values(await fileImages(file)).map(data => data.slice(0, 15)).sort(), { timeout: 20_000 })
    .toEqual(['data:image/jpeg', 'data:image/jpeg', 'data:image/webp']);
  const saved = await disk(file);
  expect(Object.values(saved.boxes).map(box => box.image && [box.image.w, box.image.h, box.width, box.aiProtected]))
    .toEqual(expect.arrayContaining([[3000, 5000, 288, undefined], [1600, 1200, 480, undefined], [800, 600, 480, undefined]]));
  expect(await readFile(file, 'utf8')).not.toContain('data:image/png');

  await nativeKey(desk, 'Z');
  await expect(images(desk.page)).toHaveCount(2);
  await nativeKey(desk, 'Z', true);
  await expect(images(desk.page)).toHaveCount(3);

  const imageId = saved.boxes[photoId].image!.id;
  const center = await photoBox.boundingBox();
  await photoBox.click();
  await menu(desk, center!.x + center!.width / 2, center!.y + center!.height / 2, 'Copy');
  await expect.poll(() => clipboardWrites(desk.app)).toEqual([[expect.stringContaining('local.whiteboard.fragment'), 'image/png']]);
  const cached = cachedPng(imageId, earlier)!;
  expect(cached).toBeDefined();

  const other = path.join(desk.dir, 'Other.whiteboard');
  await copyFile(path.resolve('examples/two-boxes.whiteboard'), other);
  await desk.open(other);
  await expect(images(desk.page)).toHaveCount(0);
  await desk.open(file);
  await expect(images(desk.page)).toHaveCount(3);
  const reopened = desk.page.locator(`[data-box-id="${photoId}"]`);
  const again = await reopened.boundingBox();
  await reopened.click();
  await menu(desk, again!.x + again!.width / 2, again!.y + again!.height / 2, 'Copy');
  await expect.poll(async () => (await clipboardWrites(desk.app)).length).toBe(2);
  expect((await clipboardWrites(desk.app))[1]).toContain('image/png');
  expect(cachedPng(imageId, earlier)).toEqual(cached);

  const closed = desk.app.waitForEvent('close');
  await desk.app.evaluate(({ app }) => app.quit());
  await closed;
  expect(cacheFolders()).not.toContain(cached.folder);

  const relaunched = await launch(path.join(desk.dir, 'profile'));
  try {
    await expect(relaunched.page.locator('img.wb-image')).toHaveCount(3, { timeout: 15_000 });
    await stubClipboard(relaunched.app, { png: opaque });
    const box = relaunched.page.locator(`[data-box-id="${photoId}"]`);
    const bounds = (await box.boundingBox())!;
    await box.click();
    await relaunched.page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { button: 'right' });
    await relaunched.page.getByRole('menuitem', { name: 'Copy', exact: true }).click();
    await expect.poll(async () => (await clipboardWrites(relaunched.app)).at(-1)).toContain('image/png');
    const remade = cachedPng(imageId, earlier);
    expect(remade).toBeDefined();
    expect(remade?.folder).not.toBe(cached.folder);
  } finally {
    await relaunched.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  }
});

test('selection outlines stay visible over opaque images, including multi-select and zoom', async ({ desk }) => {
  const { page } = desk;
  await drop(page, 240, 210, [0, 96].map(seed => ({
    name: `Picture ${seed}.png`, type: 'image/png', base64: png(180, 120, 255, seed).toString('base64'),
  })));
  await converted(page, 2);
  const boxes = desk.boxes.filter({ has: images(page) });
  const outlines = page.locator('.wb-outline');
  const clear = () => page.mouse.click(120, 120);
  await clear();
  await expect(outlines).toHaveCount(0);
  const first = (await boxes.first().boundingBox())!;
  const topEdge = () => page.screenshot({ clip: { x: first.x + 20, y: first.y, width: 40, height: 2 } });
  const plain = await topEdge();

  await boxes.first().click();
  await expect(outlines).toHaveCount(1);
  expect(await boxes.first().boundingBox()).toEqual(first);
  expect((await topEdge()).equals(plain)).toBe(false);
  await boxes.last().click({ modifiers: ['Shift'] });
  await expect(outlines).toHaveCount(2);
  await nativeKey(desk, '-');
  await expect(page.getByRole('button', { name: 'Zoom 80%' })).toBeVisible();
  await expect(outlines.first()).toHaveCSS('stroke-width', '1.5px');
  const bounds = (items: Element[]) => items.map(item => item.getBoundingClientRect().toJSON());
  expect(await outlines.evaluateAll(bounds)).toEqual(await boxes.evaluateAll(bounds));
  await clear();
  await expect(outlines).toHaveCount(0);
});

test('resizing keeps the ratio and the label renames with one undo step', async ({ desk }, testInfo) => {
  const picture = await pngFile(desk.dir, 'wide', 300, 200);
  await stubClipboard(desk.app, { png: picture });
  await paste(desk, 120, 120);
  const image = images(desk.page);
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute('alt', 'Image');
  const box = desk.page.locator('[data-box-id]').filter({ has: image });
  await box.click();
  const start = (await box.boundingBox())!;
  expect(start.width).toBeCloseTo(300, 0);
  const handle = desk.page.locator('[data-resize-handle="right"]');
  const grip = (await handle.boundingBox())!;
  await desk.page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await desk.page.mouse.down();
  await desk.page.mouse.move(grip.x + 150, grip.y + grip.height / 2, { steps: 6 });
  await desk.page.mouse.up();
  await expect.poll(async () => Math.round((await box.boundingBox())!.width)).toBeGreaterThan(400);
  const resized = (await box.boundingBox())!;
  expect(resized.height / resized.width).toBeCloseTo(200 / 300, 2);

  await box.click();
  const bottom = desk.page.locator('[data-resize-handle="bottom"]');
  const bottomGrip = (await bottom.boundingBox())!;
  const beforeBottom = (await box.boundingBox())!;
  await desk.page.mouse.move(beforeBottom.x + beforeBottom.width / 4, beforeBottom.y + beforeBottom.height - 1);
  await expect(desk.page.getByTestId('canvas')).toHaveCSS('cursor', 'ns-resize');
  await desk.page.mouse.move(bottomGrip.x + bottomGrip.width / 2, bottomGrip.y + bottomGrip.height / 2);
  await desk.page.mouse.down();
  await desk.page.mouse.move(bottomGrip.x + bottomGrip.width / 2, bottomGrip.y + 80, { steps: 6 });
  await desk.page.mouse.up();
  const bottomResized = (await box.boundingBox())!;
  expect(bottomResized.height).toBeGreaterThan(beforeBottom.height + 60);
  expect(bottomResized.y).toBeCloseTo(beforeBottom.y, 0);
  expect(bottomResized.x + bottomResized.width / 2).toBeCloseTo(beforeBottom.x + beforeBottom.width / 2, 0);
  expect(bottomResized.height / bottomResized.width).toBeCloseTo(200 / 300, 2);

  const top = desk.page.locator('[data-resize-handle="top"]');
  const topGrip = (await top.boundingBox())!;
  const beforeTop = (await box.boundingBox())!;
  await desk.page.mouse.move(beforeTop.x + beforeTop.width / 4, beforeTop.y + 1);
  await expect(desk.page.getByTestId('canvas')).toHaveCSS('cursor', 'ns-resize');
  await desk.page.mouse.move(topGrip.x + topGrip.width / 2, topGrip.y + topGrip.height / 2);
  await desk.page.mouse.down();
  await desk.page.mouse.move(topGrip.x + topGrip.width / 2, topGrip.y - 70, { steps: 6 });
  await desk.page.mouse.up();
  const topResized = (await box.boundingBox())!;
  expect(topResized.height).toBeGreaterThan(beforeTop.height + 50);
  expect(topResized.y + topResized.height).toBeCloseTo(beforeTop.y + beforeTop.height, 0);
  expect(topResized.height / topResized.width).toBeCloseTo(200 / 300, 2);
  expect(topResized.x + topResized.width / 2).toBeCloseTo(beforeTop.x + beforeTop.width / 2, 0);
  await desk.page.screenshot({ path: testInfo.outputPath('image-resize-pivots.png') });

  await box.dblclick();
  const field = desk.page.getByRole('textbox', { name: 'Image name' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Image');
  await field.fill('Lab setup');
  await field.press('Enter');
  await expect(field).toHaveCount(0);
  await expect(image).toHaveAttribute('alt', 'Lab setup');

  await box.dblclick();
  await field.fill('Not this');
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(image).toHaveAttribute('alt', 'Lab setup');

  await box.click();
  await desk.page.keyboard.press('Enter');
  await field.fill('   ');
  await field.press('Enter');
  await expect(image).toHaveAttribute('alt', 'Lab setup');

  await nativeKey(desk, 'Z');
  await expect(image).toHaveAttribute('alt', 'Image');
  await expect.poll(async () => Math.round((await box.boundingBox())!.width)).toBe(Math.round(topResized.width));
});

test('a drag started before the conversion finishes completes', async ({ desk }) => {
  const photo = await rotatedJpeg(desk.dir, 'Drag photo', 5000, 3000);
  const file = await desk.save('Drag.whiteboard');
  await stubClipboard(desk.app, { files: [photo] });
  await paste(desk, 100, 60);
  const box = desk.page.locator('[data-box-id]').filter({ has: images(desk.page) });
  await expect.poll(() => box.locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(await box.locator('img').getAttribute('src')).not.toMatch(/\?v=/);
  const id = (await box.getAttribute('data-box-id'))!;
  await expect.poll(async () => (await disk(file)).boxes[id]?.x).toBeDefined();
  const pastedX = (await disk(file)).boxes[id].x;
  const start = (await box.boundingBox())!;
  await desk.page.mouse.move(start.x + 60, start.y + 60);
  await desk.page.mouse.down();
  await desk.page.mouse.move(start.x + 260, start.y + 110, { steps: 30 });
  await converted(desk.page, 1);
  await desk.page.mouse.up();
  await expect.poll(async () => Math.round((await box.boundingBox())!.x - start.x)).toBe(200);
  await expect.poll(async () => (await disk(file)).boxes[id]?.x, { timeout: 10_000 }).toBe(pastedX + 200);
  await expect.poll(async () => Object.values(await fileImages(file))[0]?.slice(0, 15), { timeout: 10_000 }).toBe('data:image/jpeg');
});

test('undo, redo and save keep the picture for a fresh profile', async ({ desk }) => {
  const picture = await pngFile(desk.dir, 'portable', 640, 480);
  await stubClipboard(desk.app, { png: picture });
  await paste(desk, 100, 100);
  await expect(images(desk.page)).toHaveCount(1);
  await converted(desk.page, 1);
  await nativeKey(desk, 'Z');
  await expect(images(desk.page)).toHaveCount(0);
  await nativeKey(desk, 'Z', true);
  await expect(images(desk.page)).toHaveCount(1);
  const bounds = (await images(desk.page).boundingBox())!;
  await menu(desk, bounds.x + 20, bounds.y + 20, 'Prohibit AI');
  const file = await desk.save('Portable.whiteboard');
  expect(Object.values((await disk(file)).boxes)[0].aiProtected).toBe(true);
  await expect.poll(async () => Object.keys(await fileImages(file)).length).toBe(1);

  const fresh = await launch(path.join(desk.dir, 'fresh-profile'));
  try {
    const next = fresh.app.waitForEvent('window');
    await openIn(fresh.app, file);
    const opened = await next;
    const shown = opened.locator('img.wb-image');
    await expect(shown).toHaveCount(1);
    await expect.poll(() => shown.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect(opened.getByText('Image unavailable')).toHaveCount(0);
    await shown.click({ button: 'right' });
    await expect(opened.getByRole('menuitem', { name: 'Allow AI', exact: true })).toBeVisible();
  } finally {
    await fresh.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  }
});

test('dropping two files adds both in one step, a URL drop explains itself, and new images offer Prohibit AI', async ({ desk }) => {
  const first = await readFile(await pngFile(desk.dir, 'first', 200, 100));
  const second = await readFile(await rotatedJpeg(desk.dir, 'second', 120, 90));
  await drop(desk.page, 100, 100, [
    { name: 'First drop.png', type: 'image/png', base64: first.toString('base64') },
    { name: 'Second drop.jpg', type: 'image/jpeg', base64: second.toString('base64') },
  ]);
  await expect(images(desk.page)).toHaveCount(2);
  await expect(desk.page.locator('img[alt="First drop"]')).toHaveCount(1);
  await expect(desk.page.locator('img[alt="Second drop"]')).toHaveCount(1);
  const firstBox = (await desk.page.locator('[data-box-id]').filter({ has: desk.page.locator('img[alt="First drop"]') }).boundingBox())!;
  const secondBox = (await desk.page.locator('[data-box-id]').filter({ has: desk.page.locator('img[alt="Second drop"]') }).boundingBox())!;
  expect(Math.round(secondBox.x - (firstBox.x + firstBox.width))).toBe(24);
  expect(Math.round(secondBox.y)).toBe(Math.round(firstBox.y));

  await menu(desk, firstBox.x + 20, firstBox.y + 20, 'Prohibit AI');
  await desk.page.mouse.click(firstBox.x + 20, firstBox.y + 20, { button: 'right' });
  await expect(desk.page.getByRole('menuitem', { name: 'Allow AI', exact: true })).toBeVisible();
  await desk.page.keyboard.press('Escape');
  await nativeKey(desk, 'Z');
  await desk.page.mouse.click(firstBox.x + 20, firstBox.y + 20, { button: 'right' });
  await expect(desk.page.getByRole('menuitem', { name: 'Prohibit AI', exact: true })).toBeVisible();
  await desk.page.keyboard.press('Escape');

  await nativeKey(desk, 'Z');
  await expect(images(desk.page)).toHaveCount(0);
  await nativeKey(desk, 'Z', true);
  await expect(images(desk.page)).toHaveCount(2);

  await drop(desk.page, 400, 400, [], 'https://example.com/picture.png');
  await expect(desk.page.getByRole('alert')).toHaveText('Drop an image file, or copy the image and paste it.');
  await expect(images(desk.page)).toHaveCount(2);
});

test('a missing picture shows a placeholder and text edits still save', async ({ desk }) => {
  const file = path.join(desk.dir, 'Missing.whiteboard');
  const board: Board = { schemaVersion: 1, arrows: {}, boxes: {
    note: { x: 0, y: 0, text: 'Notes' },
    gone: { x: 0, y: 120, text: 'Lost photo', width: 240, image: { id: '9'.repeat(64), w: 400, h: 300 } },
  } };
  await writeFile(file, serializeBoard(board));
  await desk.open(file);
  const placeholder = desk.page.getByText('Image unavailable: Lost photo');
  await expect(placeholder).toBeVisible();
  const shape = (await placeholder.boundingBox())!;
  expect(shape.height / shape.width).toBeCloseTo(300 / 400, 1);
  await desk.box('Notes').dblclick();
  await desk.draft.fill('Notes edited');
  await desk.page.keyboard.press('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.note.text).toBe('Notes edited');
  expect((await disk(file)).boxes.gone.image).toEqual({ id: '9'.repeat(64), w: 400, h: 300 });
});
