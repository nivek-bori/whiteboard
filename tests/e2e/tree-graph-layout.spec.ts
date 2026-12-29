import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { _electron as electron, type ElectronApplication, type Locator } from 'playwright';
import type { ActiveBoard } from '../../src/shared/board';
import { firstPane, splitPane } from '../../src/shared/pane-layout';
import type { WorkspaceSession } from '../../src/shared/workspace-session';
import { binary, Desktop, disk, interior } from './desktop';
import { setEditorRange } from './text-editor-helpers';

test.skip(process.env.WHITEBOARD_LAYOUT_E2E !== '1', 'Requires the isolated managed layout build');

const child: ActiveBoard = {
  schemaVersion: 2,
  boxes: { inner: { text: 'Inner', x: 50, y: 60, width: 90 } },
  arrows: {},
};
const board: ActiveBoard = {
  schemaVersion: 2,
  boxes: {
    a: { x: 55, y: 60, width: 100, text: 'Source', subboard: child },
    b: { x: 195, y: 60, width: 90, text: 'Target' },
    note: { x: 55, y: 155, text: 'Loose note' },
  },
  arrows: { edge: { from: 'a', to: 'b' } },
  trees: { group: { layout: 'tree', members: ['a', 'b'], x: 0, y: 0, order: { roots: ['a'], children: { a: ['b'] } } } },
};

async function point(box: Locator) {
  return box.evaluate((element: HTMLElement) => ({ x: parseFloat(element.style.left), y: parseFloat(element.style.top) }));
}

async function size(box: Locator) {
  return box.evaluate((element: HTMLElement) => ({ w: parseFloat(element.style.width), h: parseFloat(element.style.height) }));
}

async function close(app: ElectronApplication, crash = false) {
  const closed = app.waitForEvent('close');
  await app.evaluate(({ app }, crash) => { setImmediate(() => crash ? app.exit() : app.quit()); }, crash);
  await closed;
}

async function workspace() {
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-managed-layout-'));
  const profile = join(dir, 'profile');
  await mkdir(profile);
  const file = join(dir, 'Managed.whiteboard');
  await writeFile(file, JSON.stringify(board));
  const document = 'board';
  let root = splitPane(firstPane, 'main', 'duplicate', 'right')!;
  root = splitPane(root, 'main', 'sub', 'bottom')!;
  const seed: WorkspaceSession = {
    version: 1,
    documents: [{ id: document, path: await realpath(file), boardFormat: 2 }],
    layout: { root, active: 'main', panes: [
      { id: 'main', kind: 'board', document, camera: { x: 12, y: 12, scale: 1 } },
      { id: 'duplicate', kind: 'board', document, camera: { x: 48, y: 32, scale: .8 } },
      { id: 'sub', kind: 'subwindow', document, owner: 'a', ownerPath: ['a'], source: 'main', camera: { x: 12, y: 12, scale: 1 } },
    ] },
  };
  await writeFile(join(profile, 'last-workspace.json'), JSON.stringify(seed));
  return { dir, file, async launch() {
    const app = await electron.launch({ executablePath: binary, args: [
      '--user-data-dir=' + profile, '--tree-graph-v2', '--tree-graph-layout',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    ] });
    return new Desktop(app, await app.firstWindow(), dir);
  } };
}

test('duplicate panes share held drag and resize bounds, cancel together, and Save commits once while held', async ({}, info) => {
  const fixture = await workspace();
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const { page } = desk;
    const box = (pane: string, id: string) => page.locator(`[data-pane-id="${pane}"] [data-box-id="${id}"]`);
    const main = box('main', 'a'), duplicate = box('duplicate', 'a');
    await expect(main).toBeVisible();
    await expect(duplicate).toBeVisible();
    const state = await page.evaluate(() => window.boards.start());
    expect(state.managedLayout).toBe(true);
    const start = await interior(main);
    const expected = { x: board.boxes.a.x + 82, y: board.boxes.a.y + 52 };
    async function hold() {
      await page.keyboard.down('Meta');
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 82, start.y + 52, { steps: 4 });
      await expect.poll(() => point(main)).toEqual(expected);
      await expect.poll(() => point(duplicate)).toEqual(expected);
    }
    await hold();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.keyboard.up('Meta');
    await expect.poll(() => point(main)).toEqual({ x: 55, y: 60 });
    await expect.poll(() => point(duplicate)).toEqual({ x: 55, y: 60 });
    expect(await disk(fixture.file)).toEqual(board);

    const note = box('main', 'note'), duplicateNote = box('duplicate', 'note');
    await note.click();
    const defaultSize = await size(note);
    const handle = page.locator('[data-pane-id="main"] [data-resize-handle="right"]');
    const resizeStart = await interior(handle, .5, .5);
    await page.keyboard.down('Meta');
    await page.mouse.move(resizeStart.x, resizeStart.y);
    await page.mouse.down();
    await page.mouse.move(resizeStart.x + 40 - defaultSize.w, resizeStart.y, { steps: 4 });
    await expect.poll(async () => (await size(note)).w).toBeCloseTo(40, 0);
    await expect.poll(async () => (await size(note)).h).toBeGreaterThan(defaultSize.h);
    await expect.poll(() => size(duplicateNote)).toEqual(await size(note));
    await expect(duplicateNote).toHaveClass(/wb-text-fixed/);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.keyboard.up('Meta');
    await expect.poll(() => size(note)).toEqual(defaultSize);
    await expect.poll(() => size(duplicateNote)).toEqual(defaultSize);
    await expect(duplicateNote).not.toHaveClass(/wb-text-fixed/);
    expect((await disk(fixture.file)).boxes.note.width).toBeUndefined();

    await hold();
    await desk.menu('Save');
    await expect.poll(async () => (await page.evaluate(() => window.boards.start())).generation).toBeGreaterThan(state.generation);
    await expect.poll(async () => (await disk(fixture.file)).boxes.a).toMatchObject(expected);
    await page.mouse.up();
    await page.keyboard.up('Meta');
    expect(await page.evaluate(async ({ token }) => window.boardHistory.step(token, 'undo'), state)).toBe(true);
    await expect.poll(() => point(main)).toEqual({ x: 55, y: 60 });
    await expect.poll(() => point(duplicate)).toEqual({ x: 55, y: 60 });
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});

test('neighbor motion preserves the rich editor during IME and native Undo, and nested Undo is scoped', async ({}, info) => {
  const fixture = await workspace();
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const { page, draft } = desk;
    const main = page.locator('[data-pane-id="main"]');
    const source = main.locator('[data-box-id="a"]');
    const neighbor = main.locator('[data-box-id="note"]');
    await expect(source).toBeVisible();
    const original = await point(neighbor);
    await source.dblclick();
    await expect(draft).toBeFocused();
    const editor = await draft.elementHandle();
    if (!editor) throw new Error('The board did not create a rich editor');
    await setEditorRange(draft, 6, 6);
    const added = ' extra words'.repeat(8);
    await page.keyboard.insertText(added);
    const text = 'Source' + added;
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.text).toBe(text);
    await expect.poll(() => point(neighbor)).not.toEqual(original);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 });
    expect((await disk(fixture.file)).boxes.a.text).toBe(text);
    await cdp.send('Input.insertText', { text: '日本' });
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.text).toBe(text + '日本');
    await draft.press('Meta+z');
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.text).toBe(text);
    expect(await editor.evaluate(node => node.isConnected && document.activeElement === node)).toBe(true);
    await draft.press('Meta+Enter');
    await expect(draft).toHaveCount(0);

    const nested = page.locator('[data-pane-id="sub"] [data-box-id="inner"]');
    await nested.dblclick();
    await setEditorRange(draft, 5, 5);
    await page.keyboard.insertText(' edit');
    await draft.press('Meta+Enter');
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.subboard?.boxes.inner.text).toBe('Inner edit');
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.subboard?.boxes.inner.text).toBe('Inner');
    expect((await disk(fixture.file)).boxes.a.text).toBe(text);
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});

test('release reaches disk and reopens at its accepted pose without animation frames', async ({}, info) => {
  const fixture = await workspace();
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const { page } = desk;
    const main = page.locator('[data-pane-id="main"] [data-box-id="a"]');
    await expect(main).toBeVisible();
    await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
    const start = await interior(main);
    const expected = { x: 55 + 77, y: 60 + 35 };
    await page.keyboard.down('Meta');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 77, start.y + 35, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Meta');
    await expect.poll(async () => (await disk(fixture.file)).boxes.a).toMatchObject(expected);
    await close(desk.app, true);
    desk = await fixture.launch();
    const reopened = desk.page.locator('[data-pane-id="main"] [data-box-id="a"]');
    await expect.poll(() => point(reopened)).toEqual(expected);
    const durable = await disk(fixture.file);
    expect(await desk.page.evaluate(async () => (await window.boards.start()).board)).toEqual(durable);
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});
