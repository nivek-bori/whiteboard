import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron, type ElectronApplication, type Locator } from 'playwright';
import { serializeBoard } from '../../src/shared/board';
import { binary, Desktop, disk, drag, expect, interior, test } from './desktop';
import { nativeKey } from './settings-helpers';

test('deleted owners leave editable independent child panes and history after relaunch', async ({}, info) => {
  test.setTimeout(90_000);
  const dir = await mkdtemp(join(tmpdir(), 'codex-5db14f63-independent-'));
  const file = join(dir, 'Independent boards.whiteboard');
  let app: ElectronApplication | undefined;
  const errors: string[] = [];
  const launch = async (initial = false) => {
    app = await electron.launch({
      executablePath: binary,
      env: { ...process.env, WHITEBOARD_E2E_BACKGROUND: '1' },
      args: ['--user-data-dir=' + join(dir, 'profile'), ...(initial ? [file] : [])],
    });
    const page = await app.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await page.locator('[data-pane-id]').first().waitFor();
    await expect.poll(() => page.locator('.pane-stage').evaluate(node => (node as HTMLElement).inert)).toBe(false);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1440, 900]);
    return new Desktop(app, page, dir);
  };
  const quit = async () => {
    const running = app!;
    const closed = running.waitForEvent('close');
    await running.evaluate(({ app }) => { setImmediate(() => app.quit()); });
    await closed;
    app = undefined;
  };
  const edit = async (desk: Desktop, box: Locator, text: string) => {
    await box.dblclick();
    await desk.draft.fill(text);
    await desk.page.keyboard.press('Meta+Enter');
    await expect(desk.draft).toHaveCount(0);
  };
  const child = (desk: Desktop) => desk.page.locator('[data-kind="subwindow"]').first();
  const persistedNote = (text: string) => ({
    x: 80, y: 100, text,
    subboard: { schemaVersion: 1, arrows: {}, boxes: {
      leaf: { x: 80, y: 100, text: 'Grandchild survives both deleted ancestors' },
    } },
  });
  try {
    await writeFile(file, serializeBoard({ schemaVersion: 1, boxes: {
      owner: { x: 100, y: 100, text: 'Parent access point', subboard: {
        schemaVersion: 1, boxes: { note: { x: 80, y: 100, text: 'Child original', subboard: {
          schemaVersion: 1, boxes: { leaf: { x: 80, y: 100, text: 'Grandchild original' } }, arrows: {},
        } } }, arrows: {},
      } },
      other: { x: 350, y: 220, text: 'Parent board remains' },
    }, arrows: {} }));
    const desk = await launch(true);
    const root = desk.page.locator('[data-pane-id="main"]');
    await root.getByRole('button', { name: /^Zoom \d/ }).click();
    await root.getByRole('button', { name: 'Fit', exact: true }).click();
    await root.locator('[data-box-id="owner"]').click({ modifiers: ['Meta'] });
    await expect(desk.page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
    const point = await interior(root, .87, .5);
    await desk.page.mouse.click(point.x, point.y);
    const note = child(desk).locator('[data-box-id="note"]');
    await expect(note).toHaveText('Child original');
    await edit(desk, note, 'Child edited independently');
    await expect.poll(async () => (await disk(file)).boxes.owner.subboard?.boxes.note.text).toBe('Child edited independently');
    await desk.page.evaluate(async () => {
      const { token } = await window.boards.start();
      await window.boardHistory.name(token, 'Child milestone', ['owner']);
    });
    await root.locator('[data-box-id="owner"]').click();
    await desk.page.keyboard.press('Backspace');
    await expect(root.locator('[data-box-id="owner"]')).toHaveCount(0);
    await expect(note).toHaveText('Child edited independently');
    await expect.poll(async () => (await disk(file)).detached?.owner.subboard?.boxes.note.text).toBe('Child edited independently');
    await edit(desk, note, 'Still editable after parent deletion');
    await expect.poll(async () => (await disk(file)).detached?.owner.subboard?.boxes.note.text).toBe('Still editable after parent deletion');
    await nativeKey(desk, 'z');
    await expect(note).toHaveText('Child edited independently');
    await expect(root.locator('[data-box-id="owner"]')).toHaveCount(0);
    await nativeKey(desk, 'z', true);
    await expect(note).toHaveText('Still editable after parent deletion');
    await note.click({ modifiers: ['Meta'] });
    await expect(desk.page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
    const nestedPoint = await interior(child(desk), .86, .5);
    await desk.page.mouse.click(nestedPoint.x, nestedPoint.y);
    const grandchild = desk.page.locator('[data-kind="subwindow"]').last();
    await expect(grandchild.locator('[data-box-id="leaf"]')).toHaveText('Grandchild original');
    await note.click();
    await desk.page.keyboard.press('Backspace');
    await expect(note).toHaveCount(0);
    await edit(desk, grandchild.locator('[data-box-id="leaf"]'), 'Grandchild survives both deleted ancestors');
    await child(desk).getByTestId('canvas').focus();
    await nativeKey(desk, 'z');
    await expect(note).toHaveText('Still editable after parent deletion');
    await expect(grandchild.locator('[data-box-id="leaf"]')).toHaveText('Grandchild survives both deleted ancestors');
    const dividers = desk.page.getByRole('separator', { name: 'Resize left and right panes' });
    for (const [index, x] of [[0, 480], [1, 960]]) {
      const start = await interior(dividers.nth(index));
      await drag(desk.page, start, { x, y: start.y });
    }
    for (const pane of [root, child(desk), grandchild]) {
      await pane.getByRole('button', { name: /^Zoom \d/ }).click();
      await pane.getByRole('button', { name: 'Fit', exact: true }).click();
    }
    await desk.page.screenshot({ path: info.outputPath('parent-deleted-child-editable.png'), scale: 'css' });
    await quit();

    const reopened = await launch();
    const reopenedRoot = reopened.page.locator('[data-pane-id="main"]');
    const reopenedNote = child(reopened).locator('[data-box-id="note"]');
    await expect(reopenedNote).toHaveText('Still editable after parent deletion');
    await expect(reopened.page.locator('[data-box-id="leaf"]')).toHaveText('Grandchild survives both deleted ancestors');
    await expect(reopenedRoot.locator('[data-box-id="owner"]')).toHaveCount(0);
    await expect(child(reopened)).toHaveAttribute('aria-label', 'Independent boards/"Parent access point"');
    await child(reopened).getByTestId('canvas').focus();
    await nativeKey(reopened, 'z');
    await expect(reopenedNote).toHaveText('Child edited independently');
    await expect(reopenedRoot.locator('[data-box-id="owner"]')).toHaveCount(0);
    await nativeKey(reopened, 'z', true);
    await expect(reopenedNote).toHaveText('Still editable after parent deletion');
    await reopenedRoot.getByTestId('canvas').focus();
    await nativeKey(reopened, 'z');
    await expect(reopenedRoot.locator('[data-box-id="owner"]')).toBeVisible();
    await expect(reopenedNote).toHaveText('Still editable after parent deletion');
    await expect.poll(async () => {
      const owner = (await disk(file)).boxes.owner;
      return owner?.subboard?.boxes.note;
    }).toEqual(persistedNote('Still editable after parent deletion'));
    const milestone = await reopened.page.evaluate(async () => {
      const { token } = await window.boards.start();
      const entry = (await window.boardHistory.list(token, ['owner'])).find(entry => entry.name === 'Child milestone')!;
      const preview = await window.boardHistory.preview(token, entry.id, ['owner']);
      return { entry, preview, rootNames: (await window.boardHistory.list(token)).map(entry => entry.name) };
    });
    expect(milestone.preview.boxes.note.text).toBe('Child edited independently');
    expect(milestone.rootNames).not.toContain('Child milestone');
    await reopened.page.screenshot({ path: info.outputPath('relaunch-independent-undo.png'), scale: 'css' });
    await child(reopened).getByTestId('canvas').focus();
    await nativeKey(reopened, 'h', true);
    const versions = reopened.page.getByRole('dialog', { name: 'Version History' });
    await expect(versions).toBeVisible();
    await versions.getByRole('combobox', { name: 'Search versions' }).fill('Child milestone');
    await versions.getByRole('option', { name: /Child milestone/ }).click();
    const preview = reopened.page.getByRole('region', { name: 'Version preview' });
    await expect(preview.locator('[data-version-box="note"]')).toHaveText('Child edited independently');
    await expect(preview.locator('.version-restore-title')).toHaveText('Child milestone');
    await reopened.page.screenshot({ path: info.outputPath('child-version-history.png'), scale: 'css' });
    await preview.getByRole('button', { name: 'Restore Version' }).click();
    await expect(child(reopened).locator('[data-box-id="note"]')).toHaveText('Child edited independently');
    await expect(reopenedRoot.locator('[data-box-id="owner"]')).toBeVisible();
    await expect(reopened.page.locator('[data-box-id="leaf"]')).toHaveText('Grandchild survives both deleted ancestors');
    expect(errors).toEqual([]);
    await quit();
    expect((await disk(file)).boxes.owner.subboard?.boxes.note).toEqual(persistedNote('Child edited independently'));
  } finally {
    if (app) {
      const closed = app.waitForEvent('close', { timeout: 4000 }).catch(() => {});
      await app.evaluate(({ app }) => { setImmediate(() => app.exit()); }).catch(() => {});
      await closed;
    }
  }
});

test('an empty child retains its title and accepts edits after its access object is deleted', async ({ desk }) => {
  const file = join(desk.dir, 'Empty child.whiteboard');
  await writeFile(file, serializeBoard({ schemaVersion: 1,
    boxes: { owner: { x: 100, y: 120, text: 'Empty access point' } }, arrows: {} }));
  await desk.open(file);
  const root = desk.page.locator('[data-pane-id="main"]');
  const owner = root.locator('[data-box-id="owner"]');
  await owner.click({ modifiers: ['Meta'] });
  await expect(desk.page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  const point = await interior(root, .87, .5);
  await desk.page.mouse.click(point.x, point.y);
  const child = desk.page.locator('[data-kind="subwindow"]');
  await expect(child.getByTestId('canvas')).toBeVisible();
  await owner.click();
  await desk.page.keyboard.press('Backspace');
  await expect(owner).toHaveCount(0);
  await expect(child).toHaveAttribute('aria-label', 'Empty child/"Empty access point"');
  const writePoint = await interior(child.getByTestId('canvas'), .5, .5);
  await desk.create('First child content after deletion', writePoint.x, writePoint.y);
  await expect.poll(async () => Object.values((await disk(file)).detached?.owner.subboard?.boxes ?? {}).map(box => box.text))
    .toEqual(['First child content after deletion']);
});
