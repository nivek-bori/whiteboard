import { chmod, copyFile, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Board } from '../../src/shared/board';
import { expect, interior, test } from './desktop';
import { nativeControlKey, openSettings } from './settings-helpers';
import { placeCurrentToolOnMainRight } from './tool-helpers';

test('Accept preserves a protected arrow at the open subwhiteboard’s zoom', async ({ desk }) => {
  const board: Board = {
    schemaVersion: 1,
    boxes: {
      owner: { x: 80, y: 100, text: 'Routing notes', subboard: {
        schemaVersion: 1,
        boxes: {
          source: { x: 0, y: 0, width: 80, text: 'Source' },
          target: { x: 400, y: 0, width: 80, text: 'Target' },
        },
        arrows: { edge: { from: 'source', to: 'target', aiProtected: true } },
      } },
    },
    arrows: {},
  };
  const file = path.join(desk.dir, 'Protected subwhiteboard.whiteboard');
  const original = JSON.stringify(board);
  await writeFile(file, original);
  const originalMtime = (await stat(file)).mtimeMs;
  await desk.open(file);
  const main = desk.page.locator('[data-pane-id="main"]');
  const owner = main.locator('[data-box-id="owner"]');
  await expect(owner).toHaveText('Routing notes');

  const binary = path.join(desk.dir, 'codex-chat-subboard-protection.cjs');
  await copyFile(path.resolve('tests/fixtures/codex-chat-subboard-protection-fake.cjs'), binary);
  await chmod(binary, 0o700);
  const settings = await openSettings(desk, 'Codex connection');
  await desk.app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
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
  const arrow = subwindow.locator('[data-arrow-id="edge"]');
  await expect(arrow).toBeVisible();

  const canvas = subwindow.getByTestId('canvas');
  await canvas.focus();
  await nativeControlKey(desk, 'c');
  await expect(desk.page.getByRole('dialog', { name: 'Place Chat' })).toBeVisible();
  const point = await interior(subwindow, .5, .82);
  await desk.page.mouse.click(point.x, point.y);
  const chat = desk.page.getByRole('complementary', { name: 'Chat' });
  const center = await interior(canvas, 0.5, 0.5);
  const scale = await canvas.locator('.wb-world').evaluate(world => new DOMMatrixReadOnly(getComputedStyle(world).transform).a);
  await canvas.dispatchEvent('wheel', {
    ctrlKey: true, deltaY: Math.log(scale / 0.2) * 100 / 1.15,
    clientX: center.x, clientY: center.y, bubbles: true, cancelable: true,
  });
  const zoom = subwindow.getByRole('button', { name: 'Zoom 20%', exact: true });
  await expect(zoom).toBeVisible();
  const originalRoute = await arrow.getAttribute('d');
  if (!originalRoute) throw new Error('The protected arrow has no rendered path.');

  await chat.getByRole('textbox', { name: 'Message' }).fill('Add a box inside Routing notes.');
  const send = chat.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeEnabled();
  await send.click();
  const drafts = chat.getByRole('region', { name: 'Drafts' });
  const accept = drafts.getByRole('button', { name: 'Accept', exact: true });
  await expect(accept).toBeEnabled();
  await expect(subwindow.locator('[data-draft-box-id="obstacle"]')).toHaveText('Box');
  await expect(subwindow.locator('[data-box-id="obstacle"]')).toHaveCount(0);
  await expect(zoom).toBeVisible();

  await accept.click();
  await expect(subwindow.getByRole('alert')).toContainText('AI cannot modify protected object “edge”');
  await expect(chat.getByRole('status')).toContainText('couldn’t apply the draft');
  await expect(accept).toBeEnabled();
  await expect(zoom).toBeVisible();
  await expect(subwindow.locator('[data-draft-arrow-id="edge"]')).toBeVisible();
  await drafts.getByRole('button', { name: 'Hide changes', exact: true }).click();
  await expect(arrow).toHaveAttribute('d', originalRoute);
  await expect(subwindow.locator('[data-draft-box-id="obstacle"]')).toBeHidden();
  await expect(subwindow.locator('[data-box-id="obstacle"]')).toHaveCount(0);
  expect(await readFile(file, 'utf8')).toBe(original);
  expect((await stat(file)).mtimeMs).toBe(originalMtime);
});
