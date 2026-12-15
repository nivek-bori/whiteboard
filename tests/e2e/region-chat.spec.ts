import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { disk, expect, templateFile, test, type Desktop } from './desktop';
import { configureFixtureCodex, nativeKey } from './settings-helpers';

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

test('Cmd-I no longer opens selection chat; normal chat is whole-board and drafts remain undoable', async ({ desk }) => {
  const { page } = desk;
  const file = await openBoard(desk);
  const original = await disk(file);

  await desk.box('What changed?').click();
  await nativeKey(desk, 'I');
  await expect(page.getByRole('complementary', { name: 'Chat' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show Chat Sidebar' }).click();
  const chat = page.getByRole('complementary', { name: 'Chat' });
  await expect(chat.getByRole('combobox', { name: 'Scope' })).toHaveCount(0);
  await expect(chat.getByRole('textbox', { name: 'Message' })).toHaveAttribute('placeholder', 'Ask about this board…');

  await ask(desk, 'What changed?');
  await expect(chat.getByRole('group', { name: 'Assistant' })).toContainText('Question: What changed?');
  await expect(chat.getByRole('group', { name: 'You' })).toContainText('What changed?');

  await ask(desk, 'Add a box named Added by Codex and connect it to an existing box.');
  await expect(page.locator('[data-draft-box-id="codex-added"]')).toBeVisible();
  expect(await disk(file)).toEqual(original);
  await chat.getByRole('button', { name: 'Apply to board' }).click();
  await expect.poll(async () => Boolean((await disk(file)).boxes['codex-added'])).toBe(true);
  await chat.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => disk(file)).toEqual(original);
});

test('transcript branches preserve the original conversation', async ({ desk }) => {
  const { page } = desk;
  await openBoard(desk);
  await page.getByRole('button', { name: 'Show Chat Sidebar' }).click();
  const chat = page.getByRole('complementary', { name: 'Chat' });
  const replies = chat.getByRole('group', { name: 'Assistant' });
  await ask(desk, 'First question');
  await expect(replies).toHaveCount(1);
  await ask(desk, 'Original follow-up');
  await expect(replies).toHaveCount(2);
  await chat.getByRole('button', { name: 'Branch from here' }).first().click();
  const branches = chat.getByRole('combobox', { name: 'Conversation branch' });
  await expect(branches).toHaveValue('1');
  await ask(desk, 'Alternative follow-up');
  await expect(replies.last()).toContainText('Previous: First question');
  await expect(replies.last()).not.toContainText('Original follow-up');
  await branches.selectOption('0');
  await expect(replies.last()).toContainText('Original follow-up');
  await expect(replies.last()).not.toContainText('Alternative follow-up');
});
