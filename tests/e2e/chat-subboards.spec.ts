import { chmod, copyFile, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from 'playwright';
import type { Board } from '../../src/shared/board';
import { disk, expect, interior, test, type Desktop } from './desktop';
import { nativeControlKey, nativeKey, openSettings } from './settings-helpers';
import { closeChat, openChat, placeCurrentToolOnMainRight } from './tool-helpers';

function fixtureBoard(): Board {
  return {
    schemaVersion: 1,
    boxes: {
      owner: { x: 80, y: 100, text: 'Research notes', subboard: {
        schemaVersion: 1,
        boxes: {
          note: { x: 60, y: 70, text: 'Original inner note' },
          peer: { x: 60, y: 250, text: 'Unrelated inner note' },
          details: { x: 60, y: 150, text: 'Follow-up details', subboard: {
            schemaVersion: 1,
            boxes: { leaf: { x: 50, y: 70, text: 'Original deep note' } },
            arrows: {},
          } },
        },
        arrows: {},
      } },
    },
    arrows: {},
  };
}

async function openNestedFixture(desk: Desktop) {
  const board = fixtureBoard();
  const original = JSON.stringify(board);
  const file = path.join(desk.dir, 'Nested draft.whiteboard');
  await writeFile(file, original);
  const originalMtime = (await stat(file)).mtimeMs;
  await desk.open(file);
  const main = desk.page.locator('[data-pane-id="main"]');
  const owner = main.locator('[data-box-id="owner"]');
  await expect(owner).toHaveText('Research notes');

  const binary = path.join(desk.dir, 'codex-chat-subboards.cjs');
  await copyFile(path.resolve('tests/fixtures/codex-chat-subboards-fake.cjs'), binary);
  await chmod(binary, 0o700);
  const settings = await openSettings(desk, 'Codex connection');
  await desk.app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, binary);
  await settings.getByRole('button', { name: /Choose Codex/ }).click();
  await expect.poll(async () => {
    const preference = await readFile(path.join(desk.dir, 'profile', 'codex-chat.json'), 'utf8').catch(() => '{}');
    return JSON.parse(preference).binary;
  }).toBe(binary);
  await settings.getByRole('button', { name: 'Done' }).click();

  await owner.click({ modifiers: ['Meta'] });
  await expect(desk.page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  await placeCurrentToolOnMainRight(desk);
  const subwindow = desk.page.locator('[data-kind="subwindow"]');
  const innerNote = subwindow.locator('[data-box-id="note"]');
  await expect(innerNote).toHaveText('Original inner note');
  async function expectOriginalFile() {
    expect(await readFile(file, 'utf8')).toBe(original);
    expect((await stat(file)).mtimeMs).toBe(originalMtime);
  }
  return { board, file, main, owner, subwindow, innerNote, expectOriginalFile };
}

async function sendMessage(chat: Locator, text: string) {
  await chat.getByRole('textbox', { name: 'Message' }).fill(text);
  const send = chat.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeEnabled();
  await send.click();
}

test('a child-scoped draft survives its source pane closing and applies only within its board', async ({ desk }) => {
  const { board, file, main, owner, subwindow, innerNote, expectOriginalFile } = await openNestedFixture(desk);
  await subwindow.getByTestId('canvas').focus();
  await nativeControlKey(desk, 'c');
  await expect(desk.page.getByRole('dialog', { name: 'Place Chat' })).toBeVisible();
  const point = await interior(subwindow, .5, .82);
  await desk.page.mouse.click(point.x, point.y);
  const pane = desk.page.locator('[data-kind="chat"][data-pane-id]');
  await expect(pane).toHaveAccessibleName('Chat: Nested draft/"Research notes"');
  const chat = pane.getByRole('complementary', { name: 'Chat' });
  await sendMessage(chat, 'Rename the inner note.');
  const drafts = chat.getByRole('region', { name: 'Drafts' });
  const accept = drafts.getByRole('button', { name: 'Accept', exact: true });
  await expect(accept).toBeEnabled();
  await expect(subwindow.locator('[data-draft-box-id="note"]')).toHaveText('Revised inner note');
  await expect(main.locator('[data-draft-box-id]')).toHaveCount(0);
  await expectOriginalFile();

  await subwindow.locator('[data-box-id="peer"]').dblclick();
  await desk.draft.fill('My concurrent note');
  await desk.draft.press('Meta+Enter');
  await subwindow.getByTestId('canvas').focus();
  await nativeKey(desk, 'W');
  await expect(subwindow).toHaveCount(0);
  await expect(pane).toHaveAccessibleName('Chat: Nested draft/"Research notes"');
  await accept.click();
  await expect(drafts).toHaveCount(0);
  await expect(owner).toHaveText('Research notes');
  const before = structuredClone(board);
  before.boxes.owner.subboard!.boxes.peer.text = 'My concurrent note';
  const accepted = structuredClone(before);
  accepted.boxes.owner.subboard!.boxes.note.text = 'Revised inner note';
  await expect.poll(() => disk(file)).toEqual(accepted);

  await closeChat(desk);
  await owner.click({ modifiers: ['Meta'] });
  await placeCurrentToolOnMainRight(desk);
  await expect(innerNote).toHaveText('Revised inner note');
  await subwindow.getByTestId('canvas').focus();
  await nativeKey(desk, 'Z');
  await expect(innerNote).toHaveText('Original inner note');
  await expect.poll(() => disk(file)).toEqual(before);
  await nativeKey(desk, 'Z', true);
  await expect(innerNote).toHaveText('Revised inner note');
  await expect.poll(() => disk(file)).toEqual(accepted);
});

test('root chat rejects a returned nested operation without exposing descendant text', async ({ desk }) => {
  const { main, owner, innerNote, expectOriginalFile } = await openNestedFixture(desk);
  await main.getByTestId('canvas').focus();
  const chat = await openChat(desk);
  await sendMessage(chat, 'Attempt an out-of-scope write.');
  await expect(chat.getByRole('status')).toContainText('only make edits on its assigned whiteboard');
  await expect(chat.getByRole('region', { name: 'Drafts' })).toHaveCount(0);
  await expect(owner).toHaveText('Research notes');
  await expect(innerNote).toHaveText('Original inner note');
  await expectOriginalFile();
});
