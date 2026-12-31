import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withRelaunchedProfile } from './appearance-helper';
import { expect, test, type Desktop } from './desktop';
import { selectSettingsCategory } from './settings-helpers';
import { editorText, setEditorRange } from './text-editor-helpers';

const original = '• Parent\n• Child\n    • Existing nested item';

async function editingSettings(page: Desktop['page']) {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await selectSettingsCategory(settings, 'Editing');
  return { settings, size: settings.getByRole('combobox', { name: 'Indent size' }) };
}

test('indent size persists across windows and restart without rewriting a board', async ({ desk }, info) => {
  const file = path.join(desk.dir, 'Indent.whiteboard');
  const board = JSON.stringify({ schemaVersion: 1, boxes: {
    label: { x: 120, y: 80, width: 360, text: original },
  }, arrows: {} });
  await writeFile(file, board);
  await desk.open(file);
  await expect(desk.box('Existing nested item')).toBeVisible();

  const secondFile = path.join(desk.dir, 'Other.whiteboard');
  await writeFile(secondFile, board);
  const nextWindow = desk.app.waitForEvent('window');
  await desk.app.evaluate(({ app }, file) => app.emit('open-file', { preventDefault() {} }, file), secondFile);
  const second = await nextWindow;
  await expect(second.locator('[data-box-id="label"]')).toBeVisible();
  const secondSettings = await editingSettings(second);
  await expect(secondSettings.size).toHaveValue('4');
  const { settings, size } = await editingSettings(desk.page);
  await expect(size.locator('option')).toHaveText(['2 spaces', '4 spaces', '6 spaces', '8 spaces']);
  await expect(size).toHaveValue('4');
  await desk.page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'whiteboard-indent-size' && value === '6') throw new DOMException('Storage full', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
  });
  await size.selectOption('6');
  await expect(settings.getByRole('alert')).toHaveText('Couldn’t save the indent size. Try again.');
  await expect(size).toHaveValue('4');
  await expect(secondSettings.size).toHaveValue('4');
  await size.selectOption('8');
  await expect(secondSettings.size).toHaveValue('8');
  await settings.screenshot({ path: info.outputPath('editing-settings.png') });
  expect(await readFile(file, 'utf8')).toBe(board);
  expect(await readFile(secondFile, 'utf8')).toBe(board);
  await settings.getByRole('button', { name: 'Done' }).click();
  await secondSettings.settings.getByRole('button', { name: 'Done' }).click();

  const closed = desk.app.waitForEvent('close');
  await desk.app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
  await closed;
  expect(await readFile(file, 'utf8')).toBe(board);
  expect(await readFile(secondFile, 'utf8')).toBe(board);
  await withRelaunchedProfile(desk, async (reopened) => {
    const { settings, size } = await editingSettings(reopened.page);
    await expect(size).toHaveValue('8');
    await settings.getByRole('button', { name: 'Done' }).click();
    await reopened.box('Existing nested item').dblclick();
    const childEnd = original.indexOf('\n    ');
    await setEditorRange(reopened.draft, childEnd, childEnd);
    await reopened.draft.press('Tab');
    const nested = '• Parent\n        • Child\n            • Existing nested item';
    await expect.poll(() => editorText(reopened.draft)).toBe(nested);
    await reopened.draft.press('Meta+z');
    await expect.poll(() => editorText(reopened.draft)).toBe(original);
    await reopened.draft.press('Meta+Shift+z');
    await expect.poll(() => editorText(reopened.draft)).toBe(nested);
    await reopened.draft.press('Shift+Tab');
    await expect.poll(() => editorText(reopened.draft)).toBe(original);
    await reopened.draft.press('Shift+Enter');
    const continued = '• Parent\n• Child\n        \n    • Existing nested item';
    await expect.poll(() => editorText(reopened.draft)).toBe(continued);
  });
});
