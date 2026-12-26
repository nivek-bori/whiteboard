import type { Locator } from 'playwright';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, templateFile, test, type Desktop } from './desktop';
import { configureFixtureCodex } from './settings-helpers';
import { closeChat, openChat } from './tool-helpers';

const chip = '.codex-sidebar-context';
const contextType = 'application/x-whiteboard-chat-context';

async function openExample(desk: Desktop) {
  const file = join(desk.dir, 'Context.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.box('Two observations')).toBeVisible();
}

async function insertEvidence(desk: Desktop) {
  await desk.box('Two observations').click();
  await desk.app.evaluate(({ BrowserWindow, Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('add-chat-context');
    if (!item) throw new Error('Missing Add to Chat Context');
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  });
}

function selectChip(input: Locator, edge?: 'before' | 'after') {
  return input.evaluate((editor, { chip, edge }) => {
    const token = editor.querySelector(chip)!;
    const range = document.createRange();
    range.selectNode(token);
    if (edge) range.collapse(edge === 'before');
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  }, { chip, edge });
}

function clipboardEvent(input: Locator, kind: 'copy' | 'cut' | 'paste', payload?: { plain: string; encoded: string }) {
  return input.evaluate((editor, { kind, payload, contextType }) => {
    const clipboardData = new DataTransfer();
    if (payload) {
      clipboardData.setData('text/plain', payload.plain);
      clipboardData.setData(contextType, payload.encoded);
    }
    editor.dispatchEvent(new ClipboardEvent(kind, { clipboardData, bubbles: true, cancelable: true }));
    return { plain: clipboardData.getData('text/plain'), encoded: clipboardData.getData(contextType) };
  }, { kind, payload, contextType });
}

test('reference chips are atomic for arrows, deletion, clipboard and native undo', async ({ desk }, info) => {
  await openExample(desk);
  const chat = await openChat(desk);
  const input = chat.getByRole('textbox', { name: 'Message' });
  await input.fill('AB');
  await input.press('ArrowLeft');
  await insertEvidence(desk);
  const reference = input.locator(chip);
  await expect(reference).toHaveText('Two observ');
  await expect(reference).toHaveAttribute('title', 'Two observations');
  await expect(reference).toHaveAttribute('contenteditable', 'false');
  await expect(reference).not.toHaveAttribute('tabindex');
  await expect(input).toBeFocused();
  await expect(input).toHaveText('ATwo observB');
  await desk.page.screenshot({ path: info.outputPath('context-chip.png') });
  const identity = (await reference.getAttribute('data-token'))!;
  const undo = () => input.evaluate(editor => editor.ownerDocument.execCommand('undo'));

  await undo();
  await expect(input).toHaveText('AB');
  await input.evaluate(editor => editor.ownerDocument.execCommand('redo'));
  await expect(reference).toHaveAttribute('data-token', identity);

  await selectChip(input, 'after');
  await input.press('ArrowLeft');
  await input.pressSequentially('L');
  await input.press('ArrowRight');
  await input.pressSequentially('R');
  await expect(input).toHaveText('ALTwo observRB');
  await selectChip(input, 'after');
  await input.press('Backspace');
  await expect(input).toHaveText('ALRB');
  await undo();
  await expect(reference).toHaveAttribute('data-token', identity);
  await selectChip(input, 'before');
  await input.press('Delete');
  await expect(input).toHaveText('ALRB');
  await undo();

  await selectChip(input, 'before');
  await input.press('Shift+ArrowRight');
  const copied = await clipboardEvent(input, 'copy');
  expect(copied.plain).toBe('[Two observations]');
  expect(JSON.parse(copied.encoded).mentions[0]).toMatchObject({ at: 0, id: 'evidence', token: identity });
  const cut = await clipboardEvent(input, 'cut');
  expect(cut).toEqual(copied);
  await expect(reference).toHaveCount(0);
  await clipboardEvent(input, 'paste', copied);
  await expect(reference).toHaveAttribute('data-token', identity);

  await selectChip(input);
  const foreign = JSON.parse(copied.encoded);
  foreign.documentToken = 'different-document';
  await clipboardEvent(input, 'paste', { plain: copied.plain, encoded: JSON.stringify(foreign) });
  await expect(reference).toHaveCount(0);
  await expect(input).toHaveText('AL[Two observations]RB');
});

test('Command Control Shift C inserts the selected object into an open chat', async ({ desk }) => {
  await openExample(desk);
  const chat = await openChat(desk);
  await desk.box('Two observations').click();
  await desk.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.focus();
    const modifiers: ('meta' | 'control' | 'shift')[] = ['meta', 'control', 'shift'];
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'C', modifiers });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'C', modifiers });
  });
  const input = chat.getByRole('textbox', { name: 'Message' });
  await expect(input.locator(chip)).toHaveText('Two observ');
  await expect(input).toBeFocused();
});

test('a queued reference survives Stop and chat remount and can send on its own', async ({ desk }) => {
  await openExample(desk);
  await configureFixtureCodex(desk);
  let chat = await openChat(desk);
  let input = chat.getByRole('textbox', { name: 'Message' });
  await input.fill('Wait');
  await input.press('Enter');
  const stop = chat.getByRole('button', { name: 'Stop' });
  await expect(stop).toBeVisible();
  await insertEvidence(desk);
  const token = (await input.locator(chip).getAttribute('data-token'))!;
  await input.press('Enter');
  await expect(chat.getByRole('list', { name: 'Queued prompts' }).locator(chip)).toHaveText('Two observ');
  await stop.click();
  await expect(input.locator(chip)).toHaveAttribute('data-token', token);

  // Remove the stopped prose and keep the queued reference.
  await input.evaluate((editor, chip) => {
    const selection = document.getSelection()!;
    const range = document.createRange();
    range.setStart(editor, 0);
    range.setEndBefore(editor.querySelector(chip)!);
    selection.removeAllRanges();
    selection.addRange(range);
  }, chip);
  await input.press('Backspace');
  await closeChat(desk);
  chat = await openChat(desk);
  input = chat.getByRole('textbox', { name: 'Message' });
  await expect(input.locator(chip)).toHaveAttribute('data-token', token);
  await input.press('Enter');
  await expect(chat.getByRole('group', { name: 'You' }).locator(chip)).toHaveText('Two observ');
  await expect(chat.getByRole('group', { name: 'Assistant' })).toContainText('Pay special attention to the referenced objects.');
  await expect(chat.getByRole('group', { name: 'Assistant' })).toContainText('"id":"evidence"');
  await expect(input.locator(chip)).toHaveCount(0);
});

test('sending a deleted board reference reports the invalid object and restores the same chip', async ({ desk }) => {
  await openExample(desk);
  await configureFixtureCodex(desk);
  const chat = await openChat(desk);
  const input = chat.getByRole('textbox', { name: 'Message' });
  await insertEvidence(desk);
  const reference = input.locator(chip);
  const identity = (await reference.getAttribute('data-token'))!;
  await desk.box('Two observations').click();
  // The preceding insertion also clicked this label; leave a possible native double-click edit.
  if (await desk.draft.count()) await desk.draft.press('Escape');
  await desk.tool('Backspace');
  await expect(desk.page.locator('[data-box-id="evidence"]')).toHaveCount(0);
  await input.press('Enter');
  await expect(chat.getByRole('status')).toContainText('“evidence” is missing');
  await expect(reference).toHaveAttribute('data-token', identity);
  await expect(reference).toHaveText('Two observ');
});

test('queued missing-reference errors stay visible after the next reply', async ({ desk }) => {
  await openExample(desk);
  await configureFixtureCodex(desk);
  const chat = await openChat(desk);
  const input = chat.getByRole('textbox', { name: 'Message' });
  await input.fill('Wait');
  await input.press('Enter');
  await expect(chat.getByRole('button', { name: 'Stop' })).toBeVisible();
  await insertEvidence(desk);
  await expect(input.locator(chip)).toHaveText('Two observ');
  await input.press('Enter');
  await expect(chat.getByRole('list', { name: 'Queued prompts' }).locator(chip)).toHaveText('Two observ');
  await input.fill('Summary');
  await input.press('Enter');
  await expect(chat.getByRole('list', { name: 'Queued prompts' }).getByRole('listitem')).toHaveCount(2);
  await desk.box('Two observations').click();
  if (await desk.draft.count()) await desk.draft.press('Escape');
  await desk.tool('Backspace');
  await expect(desk.page.locator('[data-box-id="evidence"]')).toHaveCount(0);
  await expect(chat.getByRole('group', { name: 'Assistant' })).toContainText('Summary', { timeout: 18000 });
  await expect(chat.getByRole('status')).toContainText('“evidence” is missing');
  await expect(input.locator(chip)).toHaveText('Two observ');
});

test('over-limit same-document paste preserves the composer instead of flattening references', async ({ desk }) => {
  await openExample(desk);
  const input = (await openChat(desk)).getByRole('textbox', { name: 'Message' });
  await insertEvidence(desk);
  await expect(input.locator(chip)).toHaveText('Two observ');
  await selectChip(input);
  const copied = await clipboardEvent(input, 'copy');
  const payload = JSON.parse(copied.encoded);
  const original = payload.mentions[0];
  payload.text = '\uFFFC'.repeat(101);
  payload.mentions = Array.from({ length: 101 }, (_, at) => ({ ...original, at, token: `occurrence-${at}` }));
  const plain = '[Two observations]'.repeat(101);
  await input.fill('Keep this text');
  await input.press('Meta+a');
  await clipboardEvent(input, 'paste', { plain, encoded: JSON.stringify(payload) });
  await expect(input).toHaveText('Keep this text');
  await expect(input.locator(chip)).toHaveCount(0);
  await expect(desk.page.getByRole('status')).toContainText('up to 100 object references');
});
