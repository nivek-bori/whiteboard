import { mkdir, readFile, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import { serializeBoard } from '../../src/shared/board';
import { test, expect, Desktop, binary, disk } from './desktop';
import { holdCurrentPaneSplit } from './pane-drop-helpers';

async function ready(app: ElectronApplication, page: Page, dir: string) {
  await page.getByTestId('canvas').first().waitFor();
  await expect(page.locator('.pane-stage')).not.toHaveAttribute('inert');
  return new Desktop(app, page, dir);
}

async function focus(desk: Desktop) {
  const window = await desk.app.browserWindow(desk.page);
  await window.evaluate(window => { window.emit('focus'); });
}

async function file(desk: Desktop, name: string) {
  const path = join(desk.dir, name + '.whiteboard');
  await writeFile(path, serializeBoard({ schemaVersion: 1, boxes: { a: { x: 100, y: 100, text: name } }, arrows: {} }));
  return path;
}

async function open(desk: Desktop, path: string, finder = false) {
  const next = desk.app.waitForEvent('window');
  if (finder) {
    await desk.app.evaluate(({ app }, path) => app.emit('open-file', { preventDefault() {} }, path), path);
  } else {
    await focus(desk);
    await desk.app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, path);
    await desk.menu('Open');
  }
  return ready(desk.app, await next, desk.dir);
}

async function close(desk: Desktop) {
  const closed = desk.page.waitForEvent('close');
  const window = await desk.app.browserWindow(desk.page);
  await window.evaluate(window => { window.close(); });
  await closed;
}

async function split(desk: Desktop, name: string) {
  const release = await holdCurrentPaneSplit(desk, name, desk.page.locator('[data-pane-id="main"]'), .9, .5);
  await release();
  await expect(desk.page.locator('[data-pane-id]')).toHaveCount(2);
}

test('Open and Finder create independent windows; repeated paths focus their existing window', async ({ desk }, info) => {
  await desk.create('Original unsaved', 200, 160);
  await expect.poll(async () => (await desk.page.evaluate(() => window.boards.startWorkspace())).layout.panes[0].selection?.length).toBe(1);
  const firstState = await desk.page.evaluate(() => window.boards.startWorkspace());
  const secondPath = await file(desk, 'Second board');
  const second = await open(desk, secondPath);
  await expect(second.box('Second board')).toBeVisible();
  await expect(desk.box('Original unsaved')).toBeVisible();
  expect((await desk.page.evaluate(() => window.boards.startWorkspace())).layout).toEqual(firstState.layout);
  await split(second, 'Second board');
  const divider = second.page.getByRole('separator');
  await divider.press('Shift+ArrowLeft');
  const secondLayout = await second.page.evaluate(() => window.boards.startWorkspace());
  await expect(desk.page.locator('[data-pane-id]')).toHaveCount(1);

  const third = await open(second, await file(desk, 'Third board'), true);
  await expect(third.box('Third board')).toBeVisible();
  await expect(third.page.locator('[data-pane-id]')).toHaveCount(1);
  expect((await second.page.evaluate(() => window.boards.startWorkspace())).layout).toEqual(secondLayout.layout);
  const foreign = await third.page.evaluate(async token => {
    await window.boards.action('new', token);
    try { await window.boardHistory.list(token); return false; } catch { return true; }
  }, secondLayout.states[0].token);
  expect(foreign).toBe(true);
  await expect(second.box('Second board')).toHaveCount(2);
  await expect(third.box('Third board')).toHaveCount(1);

  const alias = join(desk.dir, 'alias.whiteboard');
  await symlink(secondPath, alias);
  await third.app.evaluate(({ app }, path) => app.emit('open-file', { preventDefault() {} }, path), alias);
  await expect.poll(async () => (await second.app.browserWindow(second.page)).evaluate(window => window.getTitle())).toBe('Second board');
  await focus(third);
  await third.app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, secondPath);
  await third.menu('Open');
  await expect.poll(async () => third.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.find(item => item.label === 'File')?.submenu?.items.some(item => item.label === 'New Window'))).toBe(true);
  expect(third.app.windows()).toHaveLength(3);
  await mkdir(info.outputDir, { recursive: true });
  await second.page.screenshot({ path: info.outputPath('split-window.png') });
  await third.page.screenshot({ path: info.outputPath('separate-window.png') });
  await close(second);
  await expect(desk.box('Original unsaved')).toBeVisible();
  await expect(third.box('Third board')).toBeVisible();
  await third.box('Third board').dblclick();
  await third.draft.fill('Third survives closing second');
  await third.page.keyboard.press('Meta+Enter');
  await expect.poll(async () => (await disk(join(desk.dir, 'Third board.whiteboard'))).boxes.a.text).toBe('Third survives closing second');
});

test('New Window, active-window menus, cancelled quit and relaunch retain independent workspaces', async ({ desk }, info) => {
  test.setTimeout(60_000);
  await desk.create('First kept', 200, 160);
  await desk.save('First.whiteboard');
  await split(desk, 'First');
  const ratio = await desk.page.getByRole('separator').getAttribute('aria-valuenow');
  const firstLayout = await desk.page.evaluate(() => window.boards.startWorkspace());
  await focus(desk);
  const next = desk.app.waitForEvent('window');
  await desk.menu('New Window');
  const second = await ready(desk.app, await next, desk.dir);
  await second.create('Second kept', 200, 160);
  await focus(desk);
  await desk.menu('Save');
  await expect(second.box('Second kept')).toBeVisible();
  await desk.app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 2, checkboxChecked: false }); });
  await desk.app.evaluate(({ app }) => { app.quit(); });
  await expect(desk.page.locator('.pane-stage')).not.toHaveAttribute('inert');
  await expect(second.page.locator('.pane-stage')).not.toHaveAttribute('inert');
  expect(desk.app.windows()).toHaveLength(2);
  await second.box('Second kept').dblclick();
  await second.draft.fill('Second retained after cancel');
  await second.page.keyboard.press('Meta+Enter');
  await expect(second.box('Second retained after cancel')).toBeVisible();
  await desk.app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 3, checkboxChecked: false }); });
  const closed = desk.app.waitForEvent('close');
  await desk.app.evaluate(({ app }) => { app.quit(); });
  await closed;
  const saved = JSON.parse(await readFile(join(desk.dir, 'profile', 'last-workspace.json'), 'utf8'));
  expect(saved.version).toBe(2);
  expect(saved.windows.map((window: { layout: { panes: unknown[] } }) => window.layout.panes.length)).toEqual([2, 1]);
  const relaunched = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + join(desk.dir, 'profile')] });
  try {
    await expect.poll(() => relaunched.windows().length).toBe(2);
    const pages = relaunched.windows();
    const first = await ready(relaunched, pages[0], desk.dir);
    const other = await ready(relaunched, pages[1], desk.dir);
    await expect(first.box('First kept')).toHaveCount(2);
    await expect(first.page.getByRole('separator')).toHaveAttribute('aria-valuenow', ratio!);
    expect((await first.page.evaluate(() => window.boards.startWorkspace())).layout.root).toEqual(firstLayout.layout.root);
    await expect(other.box('Second retained after cancel')).toBeVisible();
    await mkdir(info.outputDir, { recursive: true });
    await other.page.screenshot({ path: info.outputPath('restored-window.png') });
    await close(first);
    await expect(other.box('Second retained after cancel')).toBeVisible();
  } finally {
    await relaunched.evaluate(({ app }) => { app.exit(); }).catch(() => {});
  }
});

test('cancelled or invalid Open leaves existing windows unchanged', async ({ desk }) => {
  await desk.create('Keep this', 200, 160);
  await desk.app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  });
  await desk.menu('Open');
  const bad = join(desk.dir, 'invalid.whiteboard');
  await writeFile(bad, '{broken');
  await desk.app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, bad);
  await desk.menu('Open');
  await expect(desk.box('Keep this')).toBeVisible();
  expect(desk.app.windows()).toHaveLength(1);
});

test('kept untitled windows survive closing before another window quits', async ({ desk }) => {
  test.setTimeout(60_000);
  await desk.create('Keep closed window', 200, 160);
  const second = await open(desk, await file(desk, 'Remaining named window'));
  await desk.app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 3, checkboxChecked: false }); });
  await close(desk);
  const closed = second.app.waitForEvent('close');
  await second.app.evaluate(({ app }) => { app.quit(); });
  await closed;
  const relaunched = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + join(desk.dir, 'profile')] });
  try {
    await expect.poll(() => relaunched.windows().length).toBe(2);
    const restored = await Promise.all(relaunched.windows().map(page => ready(relaunched, page, desk.dir)));
    const states = await Promise.all(restored.map(desk => desk.page.evaluate(() => window.boards.start())));
    const kept = restored[states.findIndex(state => state.filename === null)];
    const named = restored[states.findIndex(state => state.filename === 'Remaining named window.whiteboard')];
    expect(kept).toBeDefined();
    expect(named).toBeDefined();
    await expect(kept.box('Keep closed window')).toBeVisible();
    await expect(named.box('Remaining named window')).toBeVisible();
    expect((await kept.page.evaluate(() => window.boards.start())).canUndo).toBe(true);
  } finally {
    await relaunched.evaluate(({ app }) => { app.exit(); }).catch(() => {});
  }
});

test('early quit preserves saved bindings and untitled recovery before renderer readiness', async ({ desk }) => {
  test.setTimeout(60_000);
  await desk.create('Recovered before mount', 200, 160);
  await desk.app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 3, checkboxChecked: false }); });
  await close(desk);
  await desk.app.evaluate(({ app }) => {
    app.once('browser-window-created', (_event, window) => {
      window.webContents.once('did-start-loading', () => {
        window.webContents.ipc.removeHandler('boards:workspace-ready');
        window.webContents.ipc.handle('boards:workspace-ready', () => new Promise(() => {}));
      });
    });
  });
  const next = desk.app.waitForEvent('window');
  await desk.app.evaluate(({ app }) => app.emit('activate', {}, false));
  const pending = await next;
  await expect(pending.locator('[data-box-id]').filter({ hasText: 'Recovered before mount' })).toBeVisible();
  const closed = desk.app.waitForEvent('close');
  await desk.app.evaluate(({ app }) => { app.quit(); });
  await closed;
  const saved = JSON.parse(await readFile(join(desk.dir, 'profile', 'last-workspace.json'), 'utf8'));
  expect(saved.layout.panes[0].document).toBe(saved.documents[0].id);
  const relaunched = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + join(desk.dir, 'profile')] });
  try {
    const restored = await ready(relaunched, await relaunched.firstWindow(), desk.dir);
    await expect(restored.box('Recovered before mount')).toBeVisible();
    expect((await restored.page.evaluate(() => window.boards.start())).canUndo).toBe(true);
  } finally {
    await relaunched.evaluate(({ app }) => { app.exit(); }).catch(() => {});
  }
});

test('Open still creates a window after every window has closed', async ({ desk }) => {
  const path = await file(desk, 'Opened with no windows');
  await close(desk);
  const next = desk.app.waitForEvent('window');
  await desk.app.evaluate(({ dialog, Menu }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    const item = Menu.getApplicationMenu()!.items.find(item => item.label === 'File')!.submenu!.items.find(item => item.label.startsWith('Open'))!;
    item.click(undefined, undefined, undefined);
  }, path);
  const opened = await ready(desk.app, await next, desk.dir);
  await expect(opened.box('Opened with no windows')).toBeVisible();
});
