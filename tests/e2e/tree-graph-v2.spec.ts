import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, expect } from '@playwright/test';
import { _electron as electron, type ElectronApplication } from 'playwright';
import { BoardHistory } from '../../src/main/board-history';
import { HistorySession } from '../../src/main/history-session';
import { readWorkspace, saveWorkspace } from '../../src/main/workspace-session';
import { firstPane, splitPane } from '../../src/shared/pane-layout';
import type { ActiveBoard, LegacyBoard } from '../../src/shared/board';
import { binary, Desktop, disk } from './desktop';

test('isolated v2 opens legacy cycles without writing, saves, reopens, and restores a raw legacy version', async ({}, info) => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-tree-graph-v2-'));
  const profile = join(dir, 'profile');
  const historyDirectory = join(profile, 'history');
  const file = join(dir, 'Cycle.whiteboard');
  const historical: LegacyBoard = {
    schemaVersion: 1,
    boxes: {
      a: { x: 80, y: 60, text: 'Archived A' },
      b: { x: 260, y: 90, text: 'B' },
      c: { x: 120, y: 230, text: 'C' },
    },
    arrows: { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' }, ca: { from: 'c', to: 'a' } },
  };
  const legacy: LegacyBoard = { ...historical,
    boxes: { ...historical.boxes, a: { ...historical.boxes.a, text: 'Current A' } } };
  const original = JSON.stringify(legacy, null, 2);
  let app: ElectronApplication | undefined;
  const pageErrors: string[] = [];
  let passed = false;
  async function open(explicit = true) {
    const args = ['--user-data-dir=' + profile, '--tree-graph-v2', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'];
    if (explicit) args.push(file);
    app = await electron.launch({ executablePath: binary, args });
    const page = await app.firstWindow();
    page.on('pageerror', error => pageErrors.push(error.stack ?? error.message));
    if (explicit) await page.locator('[data-box-id="a"]').waitFor();
    else await page.getByTestId('canvas').waitFor();
    return new Desktop(app, page, dir);
  }
  async function close() {
    if (!app) return;
    const closing = app.waitForEvent('close');
    await app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
    await closing;
    app = undefined;
  }

  try {
    await writeFile(file, original);
    const old = new BoardHistory(historyDirectory, file, historical);
    old.named('Legacy cycle');
    const marker = old.list().find(version => version.name === 'Legacy cycle')!;
    old.record(legacy);
    old.close();

    let desk = await open();
    const migrated = await desk.page.evaluate(async () => (await window.boards.start()).board);
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.arrows.ca).toBeUndefined();
    expect(await readFile(file, 'utf8')).toBe(original);
    const [backupDirectory] = (await readdir(historyDirectory)).filter(name => name.startsWith('legacy-'));
    const backup = join(historyDirectory, backupDirectory, 'source.whiteboard');
    expect(await readFile(backup, 'utf8')).toBe(original);
    await expect(desk.page.locator('.pane-error')).toContainText('ca (cycle)');
    await expect(desk.page.locator('.pane-error')).toContainText(backup);
    const screenshot = info.outputPath('migrated-open.png');
    const originalBackup = info.outputPath('original-source-backup.whiteboard');
    const receipt = info.outputPath('backup-receipt.json');
    await desk.page.screenshot({ path: screenshot });
    await copyFile(backup, originalBackup);
    await copyFile(join(historyDirectory, backupDirectory, 'receipt.json'), receipt);
    await info.attach('migrated-open', { path: screenshot, contentType: 'image/png' });
    await info.attach('original-source-backup.whiteboard', { path: originalBackup, contentType: 'application/json' });
    await info.attach('backup-receipt.json', { path: receipt, contentType: 'application/json' });
    const snapshot = new DatabaseSync(join(historyDirectory, backupDirectory, 'board-history.sqlite'), { readOnly: true });
    try { expect(snapshot.prepare('SELECT name FROM marker WHERE id=?').get(marker.id)?.name).toBe(marker.name); }
    finally { snapshot.close(); }

    await desk.menu('Save');
    await expect.poll(() => disk(file)).toEqual(migrated);
    const savedV2 = info.outputPath('saved-v2.whiteboard');
    await copyFile(file, savedV2);
    await info.attach('saved-v2.whiteboard', { path: savedV2, contentType: 'application/json' });
    await close();
    desk = await open(false);
    await expect(desk.page.locator('[data-box-id="a"]')).toBeVisible();
    expect(await desk.page.evaluate(async () => (await window.boards.start()).board)).toEqual(migrated);
    const raw = await desk.page.evaluate(async id => {
      const { token } = await window.boards.start();
      return window.boardHistory.preview(token, id);
    }, marker.id);
    expect(raw).toEqual(historical);
    expect(await desk.page.evaluate(async id => {
      const { token } = await window.boards.start();
      return window.boardHistory.restore(token, id);
    }, marker.id)).toBe(true);
    await expect.poll(async () => (await disk(file)).boxes.a.text).toBe('Archived A');
    expect((await disk(file)).schemaVersion).toBe(2);
    expect((await disk(file)).arrows.ca).toBeUndefined();
    await expect(desk.page.getByRole('status').filter({ hasText: 'ca (cycle)' })).toBeVisible();
    expect((await readdir(historyDirectory)).filter(name => name.startsWith('legacy-'))).toEqual([backupDirectory]);
    await close();

    const workspace = JSON.parse(await readFile(join(profile, 'last-workspace.json'), 'utf8'));
    expect(workspace.documents).toEqual([expect.objectContaining({ boardFormat: 2 })]);
    await writeFile(file, original);
    desk = await open(false);
    await expect(desk.page.locator('.pane-error')).toContainText('expected a version 2 whiteboard');
    expect(await readFile(file, 'utf8')).toBe(original);
    expect((await readdir(historyDirectory)).filter(name => name.startsWith('legacy-'))).toEqual([backupDirectory]);
    await close();
    expect(pageErrors).toEqual([]);
    passed = true;
  } finally {
    if (app) {
      const closing = app.waitForEvent('close', { timeout: 4000 }).catch(() => {});
      await app.evaluate(({ app }) => { setImmediate(() => app.exit()); }).catch(() => {});
      await closing;
    }
    if (passed) await rm(dir, { recursive: true, force: true });
    else {
      await info.attach('retained-fixture-directory', { body: dir, contentType: 'text/plain' });
      if (pageErrors.length) await info.attach('renderer-errors', { body: pageErrors.join('\n'), contentType: 'text/plain' });
    }
  }
});

test('ordinary launch still opens and saves a legacy board in v1', async ({}, info) => {
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-tree-graph-normal-'));
  const profile = join(dir, 'profile');
  const file = join(dir, 'Legacy.whiteboard');
  const original: LegacyBoard = { schemaVersion: 1, boxes: { a: { x: 80, y: 60, text: 'Legacy A' } }, arrows: {} };
  let app: ElectronApplication | undefined;
  const pageErrors: string[] = [];
  let passed = false;
  try {
    await writeFile(file, JSON.stringify(original));
    app = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + profile, file] });
    const page = await app.firstWindow();
    page.on('pageerror', error => pageErrors.push(error.stack ?? error.message));
    await page.locator('[data-box-id="a"]').waitFor();
    expect(await page.evaluate(async () => (await window.boards.start()).board)).toEqual(original);
    await page.locator('[data-box-id="a"]').dblclick();
    const draft = page.getByRole('textbox', { name: 'Edit text' });
    await draft.fill('Edited legacy A');
    await draft.press('Meta+Enter');
    await new Desktop(app, page, dir).menu('Save');
    await expect.poll(() => disk(file)).toEqual({
      ...original, boxes: { a: { ...original.boxes.a, text: 'Edited legacy A' } },
    });
    expect((await readdir(join(profile, 'history'))).some(name => name.startsWith('legacy-'))).toBe(false);
    expect(pageErrors).toEqual([]);
    passed = true;
  } finally {
    if (app) {
      const closing = app.waitForEvent('close', { timeout: 4000 }).catch(() => {});
      await app.evaluate(({ app }) => { setImmediate(() => app.exit()); }).catch(() => {});
      await closing;
    }
    if (passed) await rm(dir, { recursive: true, force: true });
    else {
      await info.attach('retained-fixture-directory', { body: dir, contentType: 'text/plain' });
      if (pageErrors.length) await info.attach('renderer-errors', { body: pageErrors.join('\n'), contentType: 'text/plain' });
    }
  }
});

test('ordinary close preserves a mixed workspace and the isolated launch recovers the original v2 journal', async ({}, info) => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-tree-graph-workspace-'));
  const profile = join(dir, 'profile');
  const journalDir = join(profile, 'history');
  const workspaceFile = join(profile, 'last-workspace.json');
  const legacyFile = join(dir, 'Legacy.whiteboard');
  const legacy: LegacyBoard = { schemaVersion: 1, boxes: { legacy: { x: 70, y: 65, text: 'Named legacy' } }, arrows: {} };
  const active: ActiveBoard = { schemaVersion: 2, boxes: { active: { x: 82, y: 70, text: 'Recovered v2' } }, arrows: {} };
  let app: ElectronApplication | undefined;
  const pageErrors: string[] = [];
  let passed = false;

  async function close() {
    if (!app) return;
    const closing = app.waitForEvent('close');
    await app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
    await closing;
    app = undefined;
  }

  try {
    await writeFile(legacyFile, JSON.stringify(legacy));
    const journal = new HistorySession(journalDir, null, active);
    const store = journal.flush();
    store.named('V2 recovery marker');
    const marker = store.list().find(entry => entry.name === 'V2 recovery marker')!;
    const identity = journal.prepareRecovery(active);
    journal.retainForWorkspace(identity);
    journal.close();
    saveWorkspace(profile, {
      version: 1, documents: [{ id: 'legacy', path: legacyFile }, { id: identity.document, board: active, history: identity }],
      layout: { root: splitPane(firstPane, 'main', 'other', 'right')!, active: 'other',
        panes: [{ id: 'main', document: 'legacy', kind: 'board' }, { id: 'other', document: identity.document, kind: 'board' }] },
    });
    const original = await readFile(workspaceFile);
    app = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + profile] });
    let page = await app.firstWindow();
    page.on('pageerror', error => pageErrors.push(error.stack ?? error.message));
    await expect(page.locator('.pane-error')).toContainText('recovery snapshot is preserved');
    expect(await page.evaluate(async () => (await window.boards.start()).board.schemaVersion)).toBe(1);
    await close();
    expect(await readFile(workspaceFile)).toEqual(original);
    const preserved = new DatabaseSync(join(journalDir, 'board-history.sqlite'), { readOnly: true });
    try {
      expect(preserved.prepare('SELECT track FROM recovery WHERE document=?').get(identity.document)?.track).toBe(identity.track);
    } finally { preserved.close(); }

    app = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + profile, '--tree-graph-v2'] });
    page = await app.firstWindow();
    page.on('pageerror', error => pageErrors.push(error.stack ?? error.message));
    await expect(page.locator('[data-box-id="active"]')).toHaveText('Recovered v2');
    await expect(page.locator('[data-box-id="legacy"]')).toHaveText('Named legacy');
    expect(await page.evaluate(async id => {
      const session = await window.boards.startWorkspace();
      const state = session.states.find(state => state.board.boxes.active);
      if (!state) throw new Error('Missing recovered v2 whiteboard.');
      return window.boardHistory.preview(state.token, id);
    }, marker.id)).toEqual(active);
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async (first: Electron.BaseWindow | Electron.MessageBoxOptions, options?: Electron.MessageBoxOptions) => {
        const response = (options ?? first as Electron.MessageBoxOptions).buttons?.indexOf('Keep in Workspace') ?? -1;
        if (response < 0) throw new Error('Recovered v2 whiteboard could not be kept in the workspace.');
        return { response, checkboxChecked: false };
      };
    });
    await close();
    const recovered = readWorkspace(profile).session?.documents.find(document => !('path' in document));
    expect(recovered).toMatchObject({ board: active, history: { track: identity.track } });
    const persisted = new DatabaseSync(join(journalDir, 'board-history.sqlite'), { readOnly: true });
    try {
      expect(persisted.prepare('SELECT track FROM recovery WHERE document=?').get(recovered!.id)?.track).toBe(identity.track);
    } finally { persisted.close(); }
    expect(pageErrors).toEqual([]);
    passed = true;
  } finally {
    if (app) {
      const closing = app.waitForEvent('close', { timeout: 4000 }).catch(() => {});
      await app.evaluate(({ app }) => { setImmediate(() => app.exit()); }).catch(() => {});
      await closing;
    }
    if (passed) await rm(dir, { recursive: true, force: true });
    else {
      await info.attach('retained-fixture-directory', { body: dir, contentType: 'text/plain' });
      if (pageErrors.length) await info.attach('renderer-errors', { body: pageErrors.join('\n'), contentType: 'text/plain' });
    }
  }
});
