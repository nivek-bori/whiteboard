import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { disk, expect, test } from './desktop';
import { configureFixtureCodex } from './settings-helpers';
import { openChat } from './tool-helpers';

test('a board-relevant question proposes an addition while Chat-only keeps the board unchanged', async ({ desk }) => {
  const file = join(desk.dir, 'Water cycle.whiteboard');
  const board = { schemaVersion: 1, boxes: { a: { x: 160, y: 180, text: 'Water cycle' } }, arrows: {} };
  await writeFile(file, JSON.stringify(board));
  await desk.open(file);
  await configureFixtureCodex(desk);
  const chat = await openChat(desk);
  const input = chat.getByRole('textbox', { name: 'Message' });
  async function ask(question: string) {
    await input.fill(question + ' ');
    await input.press('End');
    await desk.page.locator('[data-box-id="a"]').click();
    if (await desk.draft.count()) await desk.draft.press('Escape');
    await desk.app.evaluate(({ BrowserWindow, Menu }) => {
      Menu.getApplicationMenu()!.getMenuItemById('add-chat-context')!.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
    });
    await expect(input.locator('.codex-sidebar-context')).toHaveCount(1);
    await input.press('Enter');
  }
  await ask('Why does evaporation happen?');
  const accept = chat.getByRole('button', { name: 'Accept', exact: true });
  await expect(accept).toBeVisible();
  expect((await disk(file)).boxes).not.toHaveProperty('codex-evaporation');
  await accept.click();
  await expect.poll(async () => (await disk(file)).boxes['codex-evaporation']?.text).toContain('kinetic energy');
  const accepted = await disk(file);
  await ask('Why does evaporation happen? Answer in Chat only.');
  await expect(chat.getByRole('group', { name: 'Assistant' })).toHaveCount(2);
  await expect(accept).toHaveCount(0);
  expect(await disk(file)).toEqual(accepted);
});
