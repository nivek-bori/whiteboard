import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { disk, expect, templateFile, test, type Desktop } from './desktop';
import { configureFixtureCodex, nativeKey } from './settings-helpers';
import { chatPane, openChat } from './tool-helpers';

async function openBoard(desk: Desktop) {
  const file = join(desk.dir, 'Field study.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(1);
  await configureFixtureCodex(desk);
  return file;
}

async function ask(desk: Desktop, text: string) {
  await desk.page.getByRole('textbox', { name: 'Message' }).fill(text);
  await desk.page.getByRole('button', { name: 'Send', exact: true }).click();
}

test('Cmd-I styles selected objects; normal chat is whole-board and drafts remain undoable', async ({ desk }) => {
  const { page } = desk;
  const file = await openBoard(desk);
  await desk.box('What changed?').click();
  await nativeKey(desk, 'I');
  await expect(chatPane(desk)).toHaveCount(0);
  await expect.poll(async () => (await disk(file)).boxes.claim.formats).toEqual([{ start: 0, end: 13, italic: true }]);
  const original = await disk(file);
  const chat = await openChat(desk);
  await expect(chat.getByRole('combobox', { name: 'Scope' })).toHaveCount(0);
  await expect(chat.getByRole('textbox', { name: 'Message' })).toHaveAttribute('aria-placeholder', 'Ask about this board…');

  await ask(desk, 'What changed?');
  await expect(chat.getByRole('group', { name: 'Assistant' })).toContainText('Question: What changed?');
  await expect(chat.getByRole('group', { name: 'You' })).toContainText('What changed?');

  await ask(desk, 'Add a box named Added by Codex and connect it to an existing box.');
  const preview = page.locator('[data-draft-box-id="codex-added"]');
  await expect(preview).toBeVisible();
  expect(await disk(file)).toEqual(original);
  const drafts = chat.getByRole('region', { name: 'Drafts' });
  const row = drafts.getByRole('listitem');
  await expect(drafts.getByRole('heading', { name: 'Drafts:' })).toBeVisible();
  await expect(row).toHaveCount(1);
  await expect(row.locator('.codex-sidebar-draft-count')).toHaveText(/^\d+ changes?$/);
  await expect(row.getByRole('button')).toHaveText(['Hide changes', 'Discard', 'Accept']);
  await expect(chat.getByRole('log').getByRole('region')).toHaveCount(0);
  await expect(chat.getByRole('button', { name: 'Apply to board' })).toHaveCount(0);
  await expect(chat.getByRole('button', { name: 'Show draft layer' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Hide changes' }).click();
  await expect(preview).toBeHidden();
  await row.getByRole('button', { name: 'View changes' }).click();
  await expect(preview).toBeVisible();
  await expect(row.getByRole('button', { name: 'Hide changes' })).toBeVisible();
  await row.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(drafts).toHaveCount(0);
  await expect(chat.getByText('Applied', { exact: true })).toBeVisible();
  await expect.poll(async () => Boolean((await disk(file)).boxes['codex-added'])).toBe(true);
  await expect(chat.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  await page.getByTestId('canvas').focus();
  await nativeKey(desk, 'Z');
  await expect.poll(() => disk(file)).toEqual(original);
});

test('follow-ups keep earlier turns in the same conversation', async ({ desk }) => {
  await openBoard(desk);
  const chat = await openChat(desk);
  const replies = chat.getByRole('group', { name: 'Assistant' });
  await ask(desk, 'First question');
  await expect(replies).toHaveCount(1);
  await ask(desk, 'First follow-up');
  await expect(replies).toHaveCount(2);
  await expect(replies.last()).toContainText('Previous: First question');
  await ask(desk, 'Second follow-up');
  await expect(replies).toHaveCount(3);
  await expect(replies.last()).toContainText('Previous: First question, First follow-up');
  await expect(chat.getByRole('combobox', { name: 'Conversation branch' })).toHaveCount(0);
});
