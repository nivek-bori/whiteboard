import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withRelaunchedProfile } from './appearance-helper';
import { disk, expect, test, type Desktop } from './desktop';
import { selectSettingsCategory } from './settings-helpers';
import { editorText, readEditorSelection, setEditorRange } from './text-editor-helpers';

const original = '• Parent\n• Child\n    • Existing nested item';
const projected = '• Parent\n• Child\n\t• Existing nested item';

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
    const childEnd = projected.indexOf('\n\t');
    await setEditorRange(reopened.draft, childEnd, childEnd);
    await reopened.draft.press('Tab');
    const nested = '• Parent\n\t• Child\n\t\t• Existing nested item';
    await expect.poll(() => editorText(reopened.draft)).toBe(nested);
    await reopened.draft.press('Meta+z');
    await expect.poll(() => editorText(reopened.draft)).toBe(projected);
    await reopened.draft.press('Meta+Shift+z');
    await expect.poll(() => editorText(reopened.draft)).toBe(nested);
    await reopened.draft.press('Shift+Tab');
    await expect.poll(() => editorText(reopened.draft)).toBe(projected);
    await reopened.draft.press('Shift+Enter');
    const continued = '• Parent\n• Child\n\t\n\t• Existing nested item';
    await expect.poll(() => editorText(reopened.draft)).toBe(continued);
  });
});

test('existing lists reflow live in an editor and a read-only label while keeping portable text', async ({ desk }, info) => {
  const file = path.join(desk.dir, 'Live.whiteboard');
  const portable = '• Parent\n\t• Nested item\n\t\t☐ Grandchild';
  const board = JSON.stringify({ schemaVersion: 1, boxes: {
    label: { x: 100, y: 80, width: 315, text: original },
    portable: { x: 460, y: 80, width: 315, text: portable },
  }, arrows: {} });
  await writeFile(file, board);
  const nextWindow = desk.app.waitForEvent('window');
  await desk.app.evaluate(({ app }, file) => app.emit('open-file', { preventDefault() {} }, file), file);
  const second = await nextWindow;
  const legacy = second.locator('[data-box-id="label"]');
  const storedTabs = second.locator('[data-box-id="portable"]');
  const editor = second.getByRole('textbox', { name: 'Edit text' });
  await legacy.dblclick();
  const at = projected.indexOf('Existing');
  await setEditorRange(editor, at, at + 8, 'backward');
  const selection = await readEditorSelection(editor);
  const tabWidth = (box: typeof editor) => box.evaluate(root => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && !node.textContent?.includes('\t')) node = walker.nextNode();
    if (!node) throw new Error('Expected an indent tab');
    const offset = node.textContent!.indexOf('\t');
    const range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    return range.getBoundingClientRect().width;
  });
  const editorFour = await tabWidth(editor);
  const labelFour = await tabWidth(storedTabs);
  expect(editorFour).toBeGreaterThan(0);
  expect(labelFour).toBeGreaterThan(0);
  const { settings, size } = await editingSettings(desk.page);
  for (const spaces of [2, 6, 8, 4]) {
    await size.selectOption(String(spaces));
    await expect(editor).toHaveCSS('tab-size', String(spaces));
    await expect(storedTabs).toHaveCSS('tab-size', String(spaces));
    expect(await tabWidth(editor)).toBeCloseTo(editorFour * spaces / 4, 1);
    expect(await tabWidth(storedTabs)).toBeCloseTo(labelFour * spaces / 4, 1);
    expect(await readEditorSelection(editor)).toEqual(selection);
    if (spaces === 2 || spaces === 8) await editor.screenshot({ path: info.outputPath(`indent-${spaces}.png`) });
  }
  await expect.poll(() => editorText(editor)).toBe(projected);
  expect(await readFile(file, 'utf8')).toBe(board);
  const sameWindow = await editingSettings(second);
  await sameWindow.size.selectOption('6');
  await sameWindow.settings.getByRole('button', { name: 'Done' }).click();
  await expect(editor).toBeFocused();
  expect(await readEditorSelection(editor)).toEqual(selection);
  await expect(editor).toHaveCSS('tab-size', '6');
  await expect(size).toHaveValue('6');
  await setEditorRange(editor, 0, projected.length);
  const clipboard = await editor.evaluate(element => {
    const transfer = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: transfer }));
    return transfer.getData('text/plain');
  });
  expect(clipboard).toBe(projected);
  const childEnd = projected.indexOf('\n\t');
  await setEditorRange(editor, childEnd, childEnd);
  await editor.press('Tab');
  const nested = '• Parent\n\t• Child\n\t\t• Existing nested item';
  await expect.poll(() => editorText(editor)).toBe(nested);
  await editor.press('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(nested);
  await legacy.dblclick();
  await expect.poll(() => editorText(editor)).toBe(nested);
  await size.selectOption('2');
  await expect(editor).toHaveCSS('tab-size', '2');
  expect(await editorText(editor)).toBe(nested);
  expect((await disk(file)).boxes.label.text).toBe(nested);
  await settings.getByRole('button', { name: 'Done' }).click();

  const closed = desk.app.waitForEvent('close');
  await desk.app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
  await closed;
  await withRelaunchedProfile(desk, async reopened => {
    await reopened.open(file);
    const reopenedLabel = reopened.page.locator('[data-box-id="label"]');
    await expect(reopenedLabel).toHaveCSS('tab-size', '2');
    expect(await tabWidth(reopenedLabel)).toBeCloseTo(editorFour / 2, 1);
    await reopenedLabel.dblclick();
    await expect.poll(() => editorText(reopened.draft)).toBe(nested);
    expect((await disk(file)).boxes.label.text).toBe(nested);
  });
});
