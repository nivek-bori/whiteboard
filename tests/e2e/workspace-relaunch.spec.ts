import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import { firstPane, leafIds, resizePane, splitPane } from '../../src/shared/pane-layout';
import { serializeBoard, type Board } from '../../src/shared/board';
import type { WorkspaceSession } from '../../src/shared/workspace-session';
import { binary, Desktop, disk, expect, interior, test } from './desktop';
import { configureFixtureCodex, nativeKey } from './settings-helpers';
import { chatPane, closeChat, openChat } from './tool-helpers';

function profile(dir: string) {
  const location = join(dir, 'profile');
  let running: ElectronApplication | undefined;
  async function ready(app: ElectronApplication, page: Page) {
    await page.context().setOffline(true);
    await page.locator('[data-pane-id]').first().waitFor();
    await expect.poll(() => page.locator('.pane-stage').evaluate(node => (node as HTMLElement).inert)).toBe(false);
    return new Desktop(app, page, dir);
  }
  return {
    snapshot: join(location, 'last-workspace.json'),
    async launch(path?: string) {
      running = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + location, ...(path ? [path] : [])] });
      return ready(running, await running.firstWindow());
    },
    async activate() {
      const app = running!;
      const nextWindow = app.waitForEvent('window');
      await app.evaluate(({ app }) => { app.emit('activate', {}, false); });
      return ready(app, await nextWindow);
    },
    async quit() {
      const app = running!;
      const closed = app.waitForEvent('close');
      await app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
      await closed;
      running = undefined;
    },
    async forceQuit() {
      const app = running!;
      const closed = app.waitForEvent('close');
      expect(app.process().kill('SIGKILL')).toBe(true);
      await closed;
      running = undefined;
    },
    async cleanUp() {
      if (!running) return;
      const closed = running.waitForEvent('close', { timeout: 4000 }).catch(() => {});
      await running.evaluate(({ app }) => { setImmediate(() => app.exit()); }).catch(() => {});
      await closed;
    },
  };
}

const pane = (desk: Desktop, id: string) => desk.page.locator(`[data-pane-id="${id}"]`);
const transform = (desk: Desktop, id: string) => pane(desk, id).locator('.wb-world:not(.wb-draft-labels)').evaluate(node => (node as HTMLElement).style.transform);
const nativeBounds = (desk: Desktop) => desk.app.evaluate(({ BrowserWindow }) => {
  const window = BrowserWindow.getAllWindows()[0];
  return { outer: window.getBounds(), content: window.getContentBounds() };
});

test('fills the display work area on each process launch and restores the named board', async ({}, info) => {
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-launch-size-'));
  const app = profile(dir);
  const windowState = (desk: Desktop, saved?: Electron.Rectangle) => desk.app.evaluate(({ BrowserWindow, screen }, saved) => {
    const window = BrowserWindow.getAllWindows()[0];
    return {
      bounds: window.getBounds(),
      workArea: (saved ? screen.getDisplayMatching(saved) : screen.getPrimaryDisplay()).workArea,
      fullScreen: window.isFullScreen(),
      simpleFullScreen: window.isSimpleFullScreen(),
      title: window.getTitle(),
    };
  }, saved);
  try {
    const file = join(dir, 'Launch sizing.whiteboard');
    const content = 'This board stays open after relaunch';
    await writeFile(file, serializeBoard({
      schemaVersion: 1, boxes: { a: { x: 80, y: 90, text: content } }, arrows: {},
    }));
    const first = await app.launch(file);
    await expect(first.box(content)).toBeVisible();
    const initial = await windowState(first);
    expect(initial).toMatchObject({ bounds: initial.workArea, fullScreen: false, simpleFullScreen: false });

    const { x, y, width, height } = initial.workArea;
    const smaller = { x: x + 40, y: y + 40, width: width - 80, height: height - 80 };
    await first.app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), smaller);
    expect((await windowState(first)).bounds).toEqual(smaller);
    await app.quit();

    const saved = JSON.parse(await readFile(app.snapshot, 'utf8')) as WorkspaceSession;
    expect(saved.bounds).toEqual({ x: smaller.x, y: smaller.y, w: smaller.width, h: smaller.height });
    const reopened = await app.launch();
    await expect(reopened.box(content)).toBeVisible();
    const restored = await windowState(reopened, {
      x: saved.bounds!.x, y: saved.bounds!.y, width: saved.bounds!.w, height: saved.bounds!.h,
    });
    expect(restored).toMatchObject({
      bounds: restored.workArea, fullScreen: false, simpleFullScreen: false, title: 'Launch sizing',
    });
    await reopened.page.screenshot({ path: info.outputPath('reopened-window.png') });
    await writeFile(info.outputPath('native-bounds.json'), JSON.stringify({ initial, saved: saved.bounds, restored }, null, 2));
  } finally {
    await app.cleanUp();
    await rm(dir, { recursive: true, force: true });
  }
});

test('keeps current chat panes, live boards and split geometry through renderer reloads', async () => {
  test.setTimeout(45_000);
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-chat-renderer-reload-'));
  const app = profile(dir);
  try {
    const file = join(dir, 'Reload.whiteboard');
    await writeFile(file, serializeBoard({
      schemaVersion: 1, boxes: { a: { x: 40, y: 60, text: 'Opened from disk' } }, arrows: {},
    }));
    const desk = await app.launch(file);
    const token = await desk.page.evaluate(async () => (await window.boards.start()).token);
    await configureFixtureCodex(desk);
    await openChat(desk);
    const chatId = (await chatPane(desk).getAttribute('data-pane-id'))!;
    const divider = desk.page.getByRole('separator', { name: 'Resize left and right panes' });
    const originalRatio = await divider.getAttribute('aria-valuenow');
    await divider.press('Shift+ArrowLeft');
    await expect(divider).not.toHaveAttribute('aria-valuenow', originalRatio!);
    const ratio = await divider.getAttribute('aria-valuenow');

    const sourcePane = pane(desk, 'main');
    await sourcePane.getByRole('button', { name: /^Zoom \d+%$/ }).click();
    await sourcePane.getByRole('button', { name: 'Fit', exact: true }).click();
    await desk.box('Opened from disk').dblclick();
    await desk.draft.fill('Edited before renderer reload');
    await desk.draft.press('Meta+Enter');
    await expect(desk.box('Edited before renderer reload')).toBeVisible();
    const chat = chatPane(desk);
    const composer = chat.getByRole('textbox', { name: 'Message' });
    const send = chat.getByRole('button', { name: 'Send', exact: true });
    const accept = chat.getByRole('button', { name: 'Accept', exact: true });
    const editPrompt = 'Rename the first box to Draft title';
    await composer.fill(editPrompt);
    await expect(send).toBeEnabled();
    await composer.press('Enter');
    await expect(accept).toBeVisible();
    await composer.fill('Wait');
    await composer.press('Enter');
    await expect(chat.getByRole('button', { name: 'Stop' })).toBeVisible();
    await composer.fill('Unsent composer text');
    await expect(pane(desk, chatId)).toHaveAttribute('data-active', 'true');
    const camera = await transform(desk, 'main');

    async function reload() {
      const navigated = desk.page.waitForEvent('framenavigated', frame => frame === desk.page.mainFrame());
      await desk.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].webContents.reload();
      });
      await navigated;
      await expect(desk.page.locator('.pane-stage')).not.toHaveAttribute('inert');
    }

    await reload();
    await expect(desk.page.locator('[data-pane-id]')).toHaveCount(2);
    await expect(pane(desk, chatId)).toHaveAttribute('data-active', 'true');
    await expect(composer).toHaveText('');
    await expect(divider).toHaveAttribute('aria-valuenow', ratio!);
    await expect.poll(() => transform(desk, 'main')).toBe(camera);
    await expect(desk.box('Edited before renderer reload')).toBeVisible();
    expect(await desk.page.evaluate(async () => (await window.boards.start()).token)).toBe(token);
    await expect(accept).toHaveCount(0);
    await expect(chat.getByRole('button', { name: 'Stop' })).toHaveCount(0);
    await composer.fill(editPrompt);
    await expect(send).toBeEnabled();
    await composer.press('Enter');
    await expect(accept).toBeVisible({ timeout: 5000 });

    await chat.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(accept).toHaveCount(0);
    await closeChat(desk);
    await desk.box('Edited before renderer reload').dblclick();
    await desk.draft.fill('Typing when the renderer reloads');
    await expect.poll(async () => (await disk(file)).boxes.a.text).toBe('Typing when the renderer reloads');
    const generation = await desk.page.evaluate(async () => (await window.boards.start()).generation);
    await reload();
    await expect(desk.page.locator('[data-pane-id]')).toHaveCount(1);
    await expect(pane(desk, chatId)).toHaveCount(0);
    await expect(desk.box('Typing when the renderer reloads')).toBeVisible();
    await expect(desk.draft).toHaveCount(0);
    expect(await desk.page.evaluate(() => window.boards.start())).toMatchObject({ token, generation });
    await desk.page.evaluate(() => window.boards.start().then(({ token }) => window.boardHistory.step(token, 'undo')));
    await expect(desk.box('Edited before renderer reload')).toBeVisible();
    await expect.poll(async () => (await disk(file)).boxes.a.text).toBe('Edited before renderer reload');

    await openChat(desk);
    await app.quit();
    const saved = JSON.parse(await readFile(app.snapshot, 'utf8')) as WorkspaceSession;
    expect(saved.layout.panes).toHaveLength(2);
    expect(saved.documents).toHaveLength(1);
    expect(saved.layout.panes.find(view => view.kind === 'chat')).toMatchObject({
      document: saved.documents[0].id, source: 'main',
    });
  } finally {
    await app.cleanUp();
    await rm(dir, { recursive: true, force: true });
  }
});

test('restores a live layout after native window close and activation and keeps individually closed panes closed', async () => {
  test.skip(process.platform !== 'darwin', 'macOS keeps the app running after its last window closes');
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-window-reopen-'));
  const app = profile(dir);
  try {
    const placed = await app.launch();
    await openChat(placed);
    const panes = placed.page.locator('[data-pane-id]');
    await expect(panes).toHaveCount(2);
    const ids = await panes.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.paneId!));
    const chat = placed.page.locator('[data-kind="chat"][data-pane-id]');
    const chatId = (await chat.getAttribute('data-pane-id'))!;
    const divider = placed.page.getByRole('separator', { name: 'Resize left and right panes' });
    const initialRatio = await divider.getAttribute('aria-valuenow');
    await divider.press('Shift+ArrowLeft');
    await expect(divider).not.toHaveAttribute('aria-valuenow', initialRatio!);
    await chat.getByRole('textbox', { name: 'Message' }).focus();
    await expect(chat).toHaveAttribute('data-active', 'true');
    await placed.app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      const bounds = window.getBounds();
      window.setBounds({ x: bounds.x + 40, y: bounds.y + 40, width: bounds.width - 80, height: bounds.height - 80 });
    });
    const bounds = await nativeBounds(placed);
    await expect.poll(() => placed.page.locator('.pane-plane').evaluate(element => ({
      width: element.clientWidth, height: element.clientHeight,
    }))).toEqual({ width: bounds.content.width, height: bounds.content.height });
    const rects = await Promise.all(ids.map(id => pane(placed, id).boundingBox()));

    const closed = placed.page.waitForEvent('close');
    await placed.app.evaluate(({ BrowserWindow }) => {
      // BrowserWindow.close() follows the same close event as the red button.
      BrowserWindow.getAllWindows()[0].close();
    });
    await closed;
    await expect.poll(() => placed.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
    const reopened = await app.activate();
    await expect(pane(reopened, chatId)).toHaveAttribute('data-active', 'true');
    expect(await nativeBounds(reopened)).toEqual(bounds);
    await expect.poll(() => Promise.all(ids.map(id => pane(reopened, id).boundingBox()))).toEqual(rects);

    await nativeKey(reopened, 'W');
    await expect(pane(reopened, chatId)).toHaveCount(0);
    const lastClosed = reopened.page.waitForEvent('close');
    await nativeKey(reopened, 'W');
    await lastClosed;
    await expect.poll(() => reopened.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
    const lastPane = await app.activate();
    await expect(lastPane.page.locator('[data-pane-id]')).toHaveCount(1);
    await expect(pane(lastPane, 'main')).toHaveAttribute('data-active', 'true');
    await expect(pane(lastPane, chatId)).toHaveCount(0);
  } finally {
    await app.cleanUp();
    await rm(dir, { recursive: true, force: true });
  }
});

test('restores pane kinds, attachments, cameras, focus, split geometry and authoritative named files', async () => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-workspace-relaunch-'));
  const app = profile(dir);
  try {
    const file = join(dir, 'Named.whiteboard');
    const board: Board = {
      schemaVersion: 1,
      boxes: {
        owner: { x: 80, y: 90, text: 'Owner', subboard: { schemaVersion: 1, boxes: { inner: { x: 20, y: 20, text: 'Inside' } }, arrows: {} } },
        connected: { x: 340, y: 110, text: 'Connected' },
      },
      arrows: { connector: { from: 'owner', to: 'connected' } },
    };
    await writeFile(file, serializeBoard(board));
    const setup = await app.launch(file);
    await expect(setup.box('Owner')).toBeVisible();
    const version = await setup.page.evaluate(async () => {
      const { token } = await window.boards.start();
      await window.boardHistory.name(token, 'Before external change');
      return (await window.boardHistory.list(token)).find(entry => entry.name === 'Before external change')!;
    });
    const bounds = await setup.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getNormalBounds());
    await app.quit();
    let root = splitPane(firstPane, 'main', 'duplicate', 'right')!;
    root = splitPane(root, 'main', 'graph', 'bottom')!;
    root = splitPane(root, 'graph', 'sub', 'right')!;
    root = splitPane(root, 'duplicate', 'version', 'bottom')!;
    root = splitPane(root, 'duplicate', 'chat', 'right')!;
    root = resizePane(root, 'split-duplicate', .57);
    const document = 'named';
    const seed: WorkspaceSession = {
      version: 1,
      bounds: { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height },
      documents: [{ id: document, path: await realpath(file) }],
      layout: { root, active: 'version', panes: [
        { id: 'main', document, kind: 'board', camera: { x: 45, y: 38, scale: .7 }, selection: ['owner'] },
        { id: 'duplicate', document, kind: 'board', camera: { x: 101, y: 83, scale: .54 }, selection: ['connected'] },
        { id: 'graph', document, kind: 'graph', source: 'main', selection: ['owner'], camera: { x: .5, y: .5, scale: 1.25 } },
        { id: 'sub', document, kind: 'subwindow', source: 'main', owner: 'owner', selection: ['inner'], camera: { x: 62, y: 51, scale: .8 } },
        { id: 'chat', document, kind: 'chat', source: 'duplicate' },
        { id: 'version', document, kind: 'version', version: { id: version.id, frame: version.frame }, camera: { x: 25, y: 19, scale: .67 } },
      ] },
    };
    await writeFile(app.snapshot, JSON.stringify(seed));
    const placed = await app.launch();
    const ids = leafIds(root);
    await expect(placed.page.locator('[data-pane-id]')).toHaveCount(ids.length);
    await expect(pane(placed, 'version')).toHaveAttribute('data-active', 'true');
    await expect(pane(placed, 'graph').getByLabel('Local graph zoom')).toHaveText('125%');
    await expect(pane(placed, 'sub').locator('[data-box-id="inner"]')).toHaveAttribute('data-selection', 'true');
    await expect.poll(() => transform(placed, 'main')).toContain('scale(0.7)');
    await expect.poll(() => transform(placed, 'duplicate')).toContain('scale(0.54)');
    await expect.poll(() => transform(placed, 'version')).toContain('scale(0.67)');
    const divider = placed.page.getByRole('separator', { name: 'Resize left and right panes' }).first();
    const offset = await divider.getAttribute('aria-valuenow');
    await divider.press('Shift+ArrowLeft');
    await expect(divider).not.toHaveAttribute('aria-valuenow', offset!);
    await pane(placed, 'version').getByRole('region', { name: 'Version preview' }).focus();
    const placedBounds = await nativeBounds(placed);
    const rects = await Promise.all(ids.map(id => pane(placed, id).boundingBox()));
    const cameras = await Promise.all(['main', 'duplicate', 'sub', 'version'].map(id => transform(placed, id)));
    await app.quit();
    const external = structuredClone(board);
    external.boxes.owner.text = 'Changed outside Whiteboard';
    const updated = serializeBoard(external);
    await writeFile(file, updated);

    const reopened = await app.launch();
    expect(await nativeBounds(reopened)).toEqual(placedBounds);
    await expect(reopened.page.locator('[data-pane-id]')).toHaveCount(ids.length);
    await expect(pane(reopened, 'version')).toHaveAttribute('data-active', 'true');
    await expect(pane(reopened, 'version').getByRole('region', { name: 'Version preview' })).toBeFocused();
    await expect(pane(reopened, 'version').locator('[data-version-box="owner"]')).toHaveText('Owner');
    await expect(pane(reopened, 'chat').getByRole('textbox', { name: 'Message' })).toHaveText('');
    await expect(pane(reopened, 'graph').locator('[data-local-node="owner"]')).toHaveAttribute('data-active', 'false');
    await expect(pane(reopened, 'sub')).toHaveAttribute('aria-label', 'Named/"Changed outside Whiteboard"');
    for (const id of ['main', 'duplicate']) {
      await expect(pane(reopened, id).locator('[data-box-id="owner"]')).toHaveText('Changed outside Whiteboard');
    }
    expect(await Promise.all(ids.map(id => pane(reopened, id).boundingBox()))).toEqual(rects);
    await expect.poll(() => Promise.all(['main', 'duplicate', 'sub', 'version'].map(id => transform(reopened, id)))).toEqual(cameras);
    expect(await readFile(file, 'utf8')).toBe(updated);

    await pane(reopened, 'graph').getByRole('complementary', { name: 'Local graph' }).focus();
    await expect(pane(reopened, 'graph').locator('[data-local-node="owner"]')).toHaveAttribute('data-active', 'true');
    await nativeKey(reopened, 'W');
    await expect(pane(reopened, 'graph')).toHaveCount(0);
    await app.quit();
    const explicit = join(dir, 'Explicit.whiteboard');
    await writeFile(explicit, serializeBoard({ ...board, boxes: { ...board.boxes, owner: { ...board.boxes.owner, text: 'Explicit launch' } } }));
    const launched = await app.launch(explicit);
    await expect.poll(() => launched.app.windows().length).toBe(2);
    const explicitWindow = new Desktop(launched.app, launched.app.windows()[1], dir);
    await expect(explicitWindow.page.locator('[data-pane-id][data-active="true"] [data-box-id="owner"]')).toHaveText('Explicit launch');
    await expect(pane(explicitWindow, 'graph')).toHaveCount(0);
    await expect(launched.page.locator('[data-pane-id]')).toHaveCount(ids.length - 1);
    await expect(pane(launched, 'graph')).toHaveCount(0);
  } finally {
    await app.cleanUp();
    await rm(dir, { recursive: true, force: true });
  }
});

test('an open version can restore after Save As and reopens on the renamed copy', async () => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-version-save-as-'));
  const app = profile(dir);
  try {
    const original = join(dir, 'Original.whiteboard');
    const copy = join(dir, 'Copy.whiteboard');
    const renamed = join(dir, 'Renamed copy.whiteboard');
    const board: Board = { schemaVersion: 1, boxes: { a: { x: 80, y: 90, text: 'Version text' } }, arrows: {} };
    await writeFile(original, serializeBoard(board));
    const setup = await app.launch(original);
    await expect(setup.box('Version text')).toBeVisible();
    const version = await setup.page.evaluate(async () => {
      const { token } = await window.boards.start();
      await window.boardHistory.name(token, 'Open preview');
      await window.boardHistory.name(token, 'Other version on the same frame');
      return (await window.boardHistory.list(token)).find(entry => entry.name === 'Open preview')!;
    });
    await app.quit();
    const seed: WorkspaceSession = {
      version: 1,
      documents: [{ id: 'original', path: await realpath(original) }],
      layout: { root: splitPane(firstPane, 'main', 'version', 'right')!, active: 'main', panes: [
        { id: 'main', document: 'original', kind: 'board' },
        { id: 'version', document: 'original', kind: 'version', version: { id: version.id, frame: version.frame } },
      ] },
    };
    await writeFile(app.snapshot, JSON.stringify(seed));
    await writeFile(original, serializeBoard({ ...board, boxes: { a: { ...board.boxes.a, text: 'Live text' } } }));
    const placed = await app.launch();
    const preview = pane(placed, 'version');
    await expect(preview).toHaveAttribute('aria-label', 'Original · Open preview');
    await expect(placed.box('Live text')).toBeVisible();
    await placed.chooseSave(copy);
    await placed.page.evaluate(async () => window.boards.action('save-as', (await window.boards.start()).token));
    await expect(preview).toHaveAttribute('aria-label', 'Copy · Open preview');
    const copiedVersion = await placed.page.evaluate(async () => {
      const { token } = await window.boards.start();
      return (await window.boardHistory.list(token)).find(entry => entry.name === 'Open preview')!;
    });
    expect(copiedVersion.id).not.toBe(version.id);
    await preview.getByRole('button', { name: 'Restore Version' }).click();
    await expect(placed.box('Version text')).toBeVisible();
    await expect.poll(async () => (await disk(copy)).boxes.a.text).toBe('Version text');
    expect((await disk(original)).boxes.a.text).toBe('Live text');
    await placed.page.evaluate(async () => {
      const { token } = await window.boards.start();
      await window.boardHistory.step(token, 'undo');
      await window.boards.rename('main', token, 'Renamed copy');
    });
    await expect(placed.box('Live text')).toBeVisible();
    await app.quit();

    const reopened = await app.launch();
    await expect(pane(reopened, 'version')).toHaveAttribute('aria-label', 'Renamed copy · Open preview');
    await expect(pane(reopened, 'version').locator('[data-version-box="a"]')).toHaveText('Version text');
    await expect(reopened.box('Live text')).toBeVisible();
    expect((await disk(renamed)).boxes.a.text).toBe('Live text');
    await app.quit();
    const saved = JSON.parse(await readFile(app.snapshot, 'utf8')) as WorkspaceSession;
    expect(saved.layout.panes.find(view => view.id === 'version')?.version).toEqual({ id: copiedVersion.id, frame: version.frame });
  } finally {
    await app.cleanUp();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Keep in Workspace preserves untitled undo and redo through a later forced exit', async () => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-untitled-relaunch-'));
  const app = profile(dir);
  const choose = async (desk: Desktop, button: string) => {
    await desk.app.evaluate(({ dialog }, label) => {
      dialog.showMessageBox = async (first: Electron.BaseWindow | Electron.MessageBoxOptions, options?: Electron.MessageBoxOptions) => {
        const response = (options ?? first as Electron.MessageBoxOptions).buttons?.indexOf(label) ?? -1;
        if (response < 0) throw new Error('Missing close choice ' + label);
        return { response, checkboxChecked: false };
      };
    }, button);
  };
  const boardState = (desk: Desktop) => desk.page.evaluate(async () => {
    const { board, dirty, historyFrame } = await window.boards.start();
    return { labels: Object.values(board.boxes).map(box => box.text), dirty, historyFrame };
  });
  try {
    await app.launch();
    await app.quit();
    const before = await readFile(app.snapshot, 'utf8');
    const editing = await app.launch();
    const point = await interior(editing.page.getByTestId('canvas'));
    await editing.page.mouse.dblclick(point.x, point.y);
    await editing.draft.fill('Earlier untitled text');
    await editing.draft.fill('Live untitled text');

    await choose(editing, 'Cancel');
    await editing.app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
    await expect(editing.draft).toHaveCount(0);
    await expect(editing.box('Live untitled text')).toBeVisible();
    expect(await readFile(app.snapshot, 'utf8')).toBe(before);

    await choose(editing, 'Keep in Workspace');
    await app.quit();
    const lastKeptSnapshot = await readFile(app.snapshot, 'utf8');
    const recovered = await app.launch();
    await expect(recovered.box('Live untitled text')).toBeVisible();
    const kept = await boardState(recovered);
    expect(kept).toMatchObject({ labels: ['Live untitled text'], dirty: true, historyFrame: expect.any(Number) });
    const step = (desk: Desktop, direction: 'undo' | 'redo') => desk.page.evaluate(async direction => {
      const { token } = await window.boards.start();
      return window.boardHistory.step(token, direction);
    }, direction);
    expect(await step(recovered, 'undo')).toBe(true);
    await expect(recovered.box('Earlier untitled text')).toBeVisible();
    const undone = await boardState(recovered);
    expect(undone).toMatchObject({ labels: ['Earlier untitled text'], dirty: true, historyFrame: expect.any(Number) });
    expect(undone.historyFrame).not.toBe(kept.historyFrame);
    await app.forceQuit();
    expect(await readFile(app.snapshot, 'utf8')).toBe(lastKeptSnapshot);

    const rewound = await app.launch();
    await expect(rewound.box('Earlier untitled text')).toBeVisible();
    expect(await boardState(rewound)).toEqual(undone);
    expect(await step(rewound, 'redo')).toBe(true);
    await expect(rewound.box('Live untitled text')).toBeVisible();
    expect(await boardState(rewound)).toEqual(kept);
    await choose(rewound, 'Discard');
    await app.quit();
    const discarded = await app.launch();
    await expect(discarded.page.getByTestId('canvas')).toBeVisible();
    await expect(discarded.box('Live untitled text')).toHaveCount(0);
  } finally {
    await app.cleanUp();
    await rm(dir, { recursive: true, force: true });
  }
});

test('keeps conversations in the open window and reopens chat panes without saved chat text', async () => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-chat-relaunch-'));
  const app = profile(dir);
  try {
    const initial = await app.launch();
    await configureFixtureCodex(initial);
    const chat = await openChat(initial);
    const composer = chat.getByRole('textbox', { name: 'Message' });
    await composer.fill('Original conversation');
    await expect(chat.getByRole('button', { name: 'Send' })).toBeEnabled();
    await composer.press('Enter');
    await expect(chat.getByRole('group', { name: 'Assistant' })).toContainText('Question: Original conversation');
    await closeChat(initial);
    await openChat(initial);
    await expect(chat.getByRole('group', { name: 'Assistant' })).toContainText('Question: Original conversation');
    await composer.fill('Completed follow-up');
    await composer.press('Enter');
    const replies = chat.getByRole('group', { name: 'Assistant' });
    await expect(replies).toHaveCount(2);
    await expect(replies.last()).toContainText('Previous: Original conversation');
    await composer.fill('Wait');
    await composer.press('Enter');
    await expect(chat.getByRole('button', { name: 'Stop' })).toBeVisible();
    for (const prompt of ['First queued', 'Second queued']) {
      await composer.fill(prompt);
      await composer.press('Enter');
    }
    await expect(chat.getByRole('list', { name: 'Queued prompts' }).getByRole('listitem')).toHaveCount(2);
    await composer.fill('Unsent after queueing');
    await app.quit();

    const saved = JSON.parse(await readFile(app.snapshot, 'utf8')) as WorkspaceSession;
    const chatPane = saved.layout.panes.find(pane => pane.kind === 'chat')!;
    const boardPane = saved.layout.panes.find(pane => pane.kind === 'board')!;
    expect(chatPane).toMatchObject({ document: boardPane.document, source: boardPane.id });
    expect(saved.layout).not.toHaveProperty('chats');

    // Exercise upgrade from a snapshot written by a release that stored chat.
    const completed = { id: 1, question: 'Legacy question', answer: 'Legacy answer' };
    const legacy = [{ document: chatPane.document, state: { branches: [[], [completed]], branch: 1, message: 'Legacy composer' } }];
    await writeFile(app.snapshot, JSON.stringify({ ...saved, layout: { ...saved.layout, chats: legacy } }));
    const reopened = await app.launch();
    const restored = reopened.page.getByRole('complementary', { name: 'Chat' });
    await expect(pane(reopened, chatPane.id)).toHaveAttribute('data-active', 'true');
    await expect(restored.getByRole('textbox', { name: 'Message' })).toHaveText('');
    await expect(restored.getByRole('combobox', { name: 'Conversation branch' })).toHaveCount(0);
    await expect(restored.getByRole('group', { name: 'Assistant' })).toHaveCount(0);
    await expect(restored.getByRole('group', { name: 'You' })).toHaveCount(0);
    await expect(restored.getByRole('button', { name: 'Stop' })).toHaveCount(0);
    await expect(restored.getByRole('list', { name: 'Queued prompts' })).toHaveCount(0);
    await app.quit();
    expect(JSON.parse(await readFile(app.snapshot, 'utf8')).layout).not.toHaveProperty('chats');
  } finally {
    await app.cleanUp();
    await rm(dir, { recursive: true, force: true });
  }
});
