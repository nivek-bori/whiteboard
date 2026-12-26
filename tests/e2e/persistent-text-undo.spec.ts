import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication } from 'playwright';
import { binary, Desktop, disk, expect, test } from './desktop';
import { setEditorRange } from './text-editor-helpers';

test('individual typed characters survive a quit and remain undoable and redoable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-persistent-text-'));
  const file = join(dir, 'Typing.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1,
    boxes: { label: { x: 150, y: 160, text: 'Initial' } }, arrows: {} }));
  let app: ElectronApplication | undefined;
  async function launch() {
    app = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + join(dir, 'profile')] });
    const page = await app.firstWindow();
    await page.context().setOffline(true);
    await page.getByTestId('canvas').waitFor();
    return new Desktop(app, page, dir);
  }
  async function quit() {
    const closed = app!.waitForEvent('close');
    await app!.evaluate(({ app }) => { setImmediate(() => app.quit()); });
    await closed;
    app = undefined;
  }
  try {
    let desk = await launch();
    await desk.open(file);
    await desk.box('Initial').dblclick();
    await setEditorRange(desk.draft, 7, 7);
    for (const [index, char] of [...'abc'].entries()) {
      await desk.draft.press(char);
      await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Initial' + 'abc'.slice(0, index + 1));
    }
    // Quit with the editor still open; close must finish without adding a duplicate frame.
    await quit();
    desk = await launch();
    await expect(desk.box('Initialabc')).toBeVisible();
    await desk.page.getByTestId('canvas').focus();
    for (const text of ['Initialab', 'Initiala', 'Initial']) {
      await desk.tool('Meta+z');
      await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(text);
    }
    await quit();
    desk = await launch();
    await expect(desk.box('Initial')).toBeVisible();
    await desk.page.getByTestId('canvas').focus();
    for (const text of ['Initiala', 'Initialab', 'Initialabc']) {
      await desk.tool('Meta+Shift+z');
      await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(text);
    }
    await quit();
  } finally {
    if (app) {
      const closed = app.waitForEvent('close', { timeout: 4000 }).catch(() => {});
      await app.evaluate(({ app }) => { setImmediate(() => app.exit()); }).catch(() => {});
      await closed;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
