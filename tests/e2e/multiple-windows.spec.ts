import { mkdir, readFile, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import { serializeBoard } from '../../src/shared/board';
import { test, expect, Desktop, binary, disk, replaceFile } from './desktop';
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

async function pressClose(desk: Desktop, shift = false) {
  const window = await desk.app.browserWindow(desk.page);
  await window.evaluate((window, shift) => {
    const modifiers: ('meta' | 'shift')[] = shift ? ['meta', 'shift'] : ['meta'];
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'W', modifiers });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'W', modifiers });
  }, shift);
}

test('Cmd+Shift+W closes the current native window and Cmd+W closes a pane', async ({ desk }) => {
  const second = await open(desk, await file(desk, 'Split board'));
  await split(second, 'Split board');
  await pressClose(second);
  await expect(second.page.locator('[data-pane-id]')).toHaveCount(1);
  expect(desk.app.windows()).toHaveLength(2);
  await split(second, 'Split board');

  const closed = second.page.waitForEvent('close');
  await pressClose(second, true);
  await closed;
  expect(desk.app.windows()).toEqual([desk.page]);
  await expect(desk.page.getByTestId('canvas')).toBeVisible();

  await focus(desk);
  expect(await desk.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items
    .find(item => item.label === 'File')?.submenu?.items
    .find(item => item.label === 'Close Window')?.accelerator)).toBe('CommandOrControl+Shift+W');
  const lastClosed = desk.page.waitForEvent('close');
  await desk.menu('Close Window');
  await lastClosed;
  expect(await desk.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
});

test('Cmd+Shift+W from the editor uses the native Cancel and Save flow', async ({ desk }) => {
  const second = await open(desk, await file(desk, 'Other window'));
  await desk.create('Untitled board', 200, 160);
  await split(desk, 'Untitled');
  await desk.box('Untitled board').first().dblclick();
  await desk.draft.fill('Keep this edit');
  await expect(desk.draft).toBeFocused();
  const prompts = await desk.app.evaluateHandle(({ dialog }) => {
    const prompts: string[] = [];
    dialog.showMessageBox = async (_target: Electron.BaseWindow | Electron.MessageBoxOptions, options?: Electron.MessageBoxOptions) => {
      if (options) prompts.push(options.message);
      return { response: 2, checkboxChecked: false };
    };
    return prompts;
  });

  await pressClose(desk, true);
  await expect.poll(() => prompts.jsonValue()).toEqual(['Save changes to “Untitled”?']);
  await expect(desk.page.locator('[data-pane-id]')).toHaveCount(2);
  await expect(desk.box('Keep this edit').first()).toBeVisible();
  await expect(second.box('Other window')).toBeVisible();

  const path = join(desk.dir, 'Saved on window close.whiteboard');
  await desk.chooseSave(path);
  await desk.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  });
  const closed = desk.page.waitForEvent('close');
  await pressClose(desk, true);
  await closed;
  expect(Object.values((await disk(path)).boxes)).toContainEqual(expect.objectContaining({ text: 'Keep this edit' }));
  expect(desk.app.windows()).toEqual([second.page]);
});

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

async function switchTo(desk: Desktop, name: string) {
  await focus(desk);
  await desk.page.getByRole('button', { name: 'Switch Whiteboard', exact: true }).click();
  const search = desk.page.getByRole('combobox', { name: 'Search whiteboards' });
  await search.fill(name);
  await expect(desk.page.getByRole('option')).toHaveCount(1);
  await search.press('Enter');
  await expect(desk.page.getByRole('dialog', { name: 'Whiteboards', exact: true })).toHaveCount(0);
}

async function sharedWindows(desk: Desktop) {
  await desk.create('Shared initial', 200, 160);
  const path = await desk.save('Shared.whiteboard');
  const next = desk.app.waitForEvent('window');
  await desk.menu('New Window');
  const second = await ready(desk.app, await next, desk.dir);
  await switchTo(second, 'Shared.whiteboard');
  await expect(second.box('Shared initial')).toBeVisible();
  await expect(desk.box('Shared initial')).toBeVisible();
  const tokens = await Promise.all([desk, second].map(desk => desk.page.evaluate(async () => (await window.boards.start()).token)));
  expect(tokens[0]).toBe(tokens[1]);
  expect(desk.app.windows()).toHaveLength(2);
  return { second, path };
}

test('an external save reaches both windows without focus and remains undoable after one closes', async ({ desk }) => {
  const { second, path } = await sharedWindows(desk);
  await second.box('Shared initial').click();
  const view = () => second.page.evaluate(async () => (await window.boards.startWorkspace()).layout.panes[0]);
  await expect.poll(async () => (await view()).selection?.length).toBe(1);
  const before = await view();
  const board = await disk(path);
  const box = Object.values(board.boxes)[0];
  box.text = 'Replaced on disk';
  await replaceFile(path, serializeBoard(board));
  for (const window of [desk, second]) await expect(window.box(box.text)).toBeVisible();
  expect(await view()).toEqual(before);
  await close(second);
  box.text = 'Written in place';
  await writeFile(path, serializeBoard(board));
  await expect(desk.box(box.text)).toBeVisible();
  await desk.page.evaluate(async () => { await window.boardHistory.step((await window.boards.start()).token, 'undo'); });
  await expect(desk.box('Replaced on disk')).toBeVisible();
  await expect.poll(async () => Object.values((await disk(path)).boxes)[0].text).toBe('Replaced on disk');
});

test('Use Disk Version cannot discard an active draft from another window', async ({ desk }) => {
  const { second, path } = await sharedWindows(desk);
  await second.box('Shared initial').dblclick();
  await second.draft.fill('Draft in the second window');
  await expect.poll(async () => Object.values((await disk(path)).boxes)[0].text).toBe('Draft in the second window');
  const board = await disk(path);
  Object.values(board.boxes)[0].text = 'External change';
  await replaceFile(path, serializeBoard(board));
  const useDisk = desk.page.getByRole('button', { name: 'Use Disk Version' });
  await expect(useDisk).toBeVisible();
  await desk.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (...args: unknown[]) => {
      const options = args.at(-1);
      if (options && typeof options === 'object' && 'message' in options) Object.assign(dialog, { testMessage: options.message });
      return { response: 0, checkboxChecked: false };
    };
  });
  await useDisk.click();
  await expect.poll(() => desk.app.evaluate(({ dialog }) => Reflect.get(dialog, 'testMessage'))).toMatch(/other window/i);
  await expect(second.draft).toBeVisible();
  await second.page.keyboard.press('Meta+Enter');
  await expect(second.draft).toHaveCount(0);
  await useDisk.click();
  for (const window of [desk, second]) await expect(window.box('External change')).toBeVisible();
});

test('separate app instances follow saves in both directions and protect an active edit', async ({ desk }) => {
  const path = await file(desk, 'Live board');
  await desk.open(path);
  const app = await electron.launch({
    executablePath: binary,
    args: ['--user-data-dir=' + join(desk.dir, 'other-profile'), '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
  });
  try {
    const other = await ready(app, await app.firstWindow(), desk.dir);
    await other.page.context().setOffline(true);
    await other.open(path);
    await expect(other.box('Live board')).toBeVisible();
    await desk.box('Live board').dblclick();
    await desk.draft.fill('First save');
    await desk.page.keyboard.press('Meta+Enter');
    await expect(other.box('First save')).toBeVisible();
    await other.box('First save').dblclick();
    await other.draft.fill('Other window still typing');
    await expect(desk.box('Other window still typing')).toBeVisible();
    await desk.box('Other window still typing').dblclick();
    await desk.draft.fill('Concurrent save');
    await desk.page.keyboard.press('Meta+Enter');
    const keep = other.page.getByRole('button', { name: /save (my |a )?copy/i });
    await expect(keep).toBeVisible();
    const copy = join(desk.dir, 'Preserved.whiteboard');
    await other.chooseSave(copy);
    await keep.click();
    await expect.poll(async () => (await disk(copy).catch(() => null))?.boxes.a.text).toBe('Other window still typing');
    expect((await disk(path)).boxes.a.text).toBe('Concurrent save');
    const saved = await disk(copy);
    saved.boxes.a.text = 'Only the copy';
    await replaceFile(copy, serializeBoard(saved));
    await expect(other.box('Only the copy')).toBeVisible();
    await expect(desk.box('Concurrent save')).toBeVisible();
  } finally {
    await app.evaluate(({ app }) => { app.exit(); }).catch(() => {});
  }
});

test('the switcher shares a board in the current window with live edits, undo and independent layouts', async ({ desk }, info) => {
  const { second, path } = await sharedWindows(desk);
  await split(second, 'Shared');
  await second.page.locator('[data-pane-id="main"]').locator('[data-box-id]').dblclick();
  await second.draft.fill('Edited from second');
  await second.page.keyboard.press('Meta+Enter');
  await expect(desk.box('Edited from second')).toBeVisible();
  await expect(second.box('Edited from second')).toHaveCount(2);
  await expect(desk.page.locator('[data-pane-id]')).toHaveCount(1);
  await expect.poll(async () => (await disk(path)).boxes[Object.keys((await disk(path)).boxes)[0]].text).toBe('Edited from second');
  await focus(desk);
  await desk.box('Edited from second').dblclick();
  await desk.draft.fill('Edited from first');
  await desk.page.keyboard.press('Meta+Enter');
  await expect(second.box('Edited from first')).toHaveCount(2);
  await desk.page.evaluate(async () => { const { token } = await window.boards.start(); await window.boardHistory.step(token, 'undo'); });
  await expect(desk.box('Edited from second')).toBeVisible();
  await expect(second.box('Edited from second')).toHaveCount(2);
  await mkdir(info.outputDir, { recursive: true });
  await second.page.screenshot({ path: info.outputPath('shared-board-second-window.png') });
  await close(second);
  await desk.box('Edited from second').dblclick();
  await desk.draft.fill('Still saves after closing the other window');
  await desk.page.keyboard.press('Meta+Enter');
  await expect.poll(async () => Object.values((await disk(path)).boxes)[0].text).toBe('Still saves after closing the other window');
  expect((await desk.page.evaluate(() => window.boards.start())).saveError).toBeNull();
});

test('two windows restore views of the same document and keep one live history', async ({ desk }) => {
  const { second } = await sharedWindows(desk);
  await split(second, 'Shared');
  const closed = desk.app.waitForEvent('close');
  await desk.app.evaluate(({ app }) => { app.quit(); });
  await closed;
  const relaunched = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + join(desk.dir, 'profile')] });
  try {
    await expect.poll(() => relaunched.windows().length).toBe(2);
    const restored = await Promise.all(relaunched.windows().map(page => ready(relaunched, page, desk.dir)));
    const states = await Promise.all(restored.map(desk => desk.page.evaluate(() => window.boards.start())));
    expect(states[0].token).toBe(states[1].token);
    expect(await Promise.all(restored.map(desk => desk.page.locator('[data-pane-id]').count()))).toEqual(expect.arrayContaining([1, 2]));
    await restored[0].page.locator('[data-box-id]').first().dblclick();
    await restored[0].draft.fill('Shared after relaunch');
    await restored[0].page.keyboard.press('Meta+Enter');
    await expect(restored[1].box('Shared after relaunch').first()).toBeVisible();
    expect((await restored[1].page.evaluate(() => window.boards.start())).saveError).toBeNull();
  } finally {
    await relaunched.evaluate(({ app }) => { app.exit(); }).catch(() => {});
  }
});

test('stale simultaneous edits are preserved in a copy without overwriting the other window', async ({ desk }) => {
  const { second, path } = await sharedWindows(desk);
  const original = await desk.page.evaluate(() => window.boards.start());
  const id = Object.keys(original.board.boxes)[0];
  const message = { token: original.token, revision: original.revision, generation: original.generation + 1,
    activityVersion: original.activityVersion, active: false, board: original.board };
  message.board.boxes[id].text = 'Winning edit';
  const accepted = await desk.page.evaluate(message => window.boards.update(message), message);
  expect(accepted?.token).toBe(original.token);
  expect(accepted?.generation).toBe(message.generation);
  message.board.boxes[id].text = 'Preserved competing edit';
  const preserved = await second.page.evaluate(message => window.boards.update(message), message);
  expect(preserved?.token).not.toBe(original.token);
  expect(preserved?.filename).toBeNull();
  await expect(desk.box('Winning edit')).toBeVisible();
  await expect(second.box('Preserved competing edit')).toBeVisible();
  expect((await second.page.evaluate(() => window.boards.start())).filename).toBeNull();
  await expect.poll(async () => (await disk(path)).boxes[id].text).toBe('Winning edit');
  await focus(second);
  const copy = await second.save('Preserved copy.whiteboard');
  expect((await disk(copy)).boxes[id].text).toBe('Preserved competing edit');
  expect((await disk(path)).boxes[id].text).toBe('Winning edit');
});
