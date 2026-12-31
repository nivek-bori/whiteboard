import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Locator } from 'playwright';
import { disk, expect, interior, test, type Desktop } from './desktop';
import { nativeControlKey, nativeKey } from './settings-helpers';
import { dropHint, holdDrag } from './pane-drop-helpers';
import { commandClick } from './tool-helpers';

const fixture = {
  schemaVersion: 1,
  boxes: { owner: { x: 80, y: 100, text: 'Owner\nSecond line' }, other: { x: 390, y: 260, text: 'Other box' } },
  arrows: {},
};
const main = (desk: Desktop) => desk.page.locator('[data-pane-id="main"]');
const subwindow = (desk: Desktop) => desk.page.locator('[data-kind="subwindow"]');
const owner = (desk: Desktop) => main(desk).locator('[data-box-id="owner"]');
const innerBoxes = (desk: Desktop) => subwindow(desk).locator('[data-box-id]');

async function openBoard(desk: Desktop) {
  const file = join(desk.dir, 'Owned.whiteboard');
  await writeFile(file, JSON.stringify(fixture));
  await desk.open(file);
  await expect(owner(desk)).toBeVisible();
  return file;
}

async function place(desk: Desktop, target = main(desk), split = false) {
  await commandClick(owner(desk));
  await finishPlacement(desk, target, split);
}

async function finishPlacement(desk: Desktop, target: Locator, split = false) {
  const count = await subwindow(desk).count();
  await expect(desk.page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  const splitting = split || await target.getAttribute('data-pane-id') === 'main';
  const point = await interior(target, splitting ? .86 : .5, .5);
  await desk.page.mouse.move(point.x, point.y);
  await expect(desk.page.locator('.pane-drop-half')).toHaveAttribute('data-drop-side', splitting ? 'right' : 'replace');
  await desk.page.mouse.click(point.x, point.y);
  await desk.page.keyboard.up('Meta');
  await expect(subwindow(desk)).toHaveCount(count + 1);
}

async function editMenu(desk: Desktop, label: string) {
  await desk.app.evaluate(({ Menu, BrowserWindow }, label) => {
    const item = Menu.getApplicationMenu()?.items.find(entry => entry.label === 'Edit')?.submenu?.items
      .find(entry => entry.label === label);
    if (!item) throw new Error('Missing Edit > ' + label);
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  }, label);
}

test('a board and its subwindow each have a caption when split', async ({ desk }) => {
  const { page } = desk;
  await openBoard(desk);
  await place(desk);
  const pane = subwindow(desk);
  await expect(page.locator('.wb-workspace-filename')).toHaveCount(0);
  await expect(main(desk).locator('.pane-caption .wb-board-title-text')).toHaveText('Owned');
  await expect(pane.locator('.pane-caption .wb-board-title-text')).toHaveText('Owned/"Owner"');
});

test('a subwindow keeps its board through parent selection, opens a child and uses its own history', async ({ desk }) => {
  const { page } = desk;
  const file = await openBoard(desk);
  await place(desk);
  await expect(subwindow(desk)).toHaveAttribute('aria-label', 'Owned/"Owner"');
  await expect(innerBoxes(desk)).toHaveCount(0);
  await expect(owner(desk)).not.toHaveClass(/wb-subwindow-owner/);

  const point = await interior(subwindow(desk).getByTestId('canvas'), .45, .45);
  await desk.create('Inner text', point.x, point.y);
  await expect(innerBoxes(desk)).toHaveText('Inner text');
  await expect(owner(desk)).toHaveClass(/wb-subwindow-owner/);
  await expect(main(desk).locator('[data-box-id]')).toHaveCount(2);

  await commandClick(innerBoxes(desk));
  const parentSubwindow = subwindow(desk).filter({ has: desk.page.locator('.pane-caption').getByText('Owned/"Owner"', { exact: true }) });
  await finishPlacement(desk, parentSubwindow, true);
  await expect(subwindow(desk)).toHaveCount(2);
  await expect(subwindow(desk).filter({ has: desk.page.locator('.pane-caption').getByText('Owned/"Owner"/"Inner text"', { exact: true }) })).toBeVisible();

  await parentSubwindow.getByTestId('canvas').focus();
  await editMenu(desk, 'Undo');
  await expect(innerBoxes(desk)).toHaveCount(0);
  await expect(subwindow(desk)).toHaveCount(2);
  await editMenu(desk, 'Redo');
  await expect(innerBoxes(desk)).toHaveText('Inner text');

  await subwindow(desk).filter({ has: desk.page.locator('.pane-caption').getByText('Owned/"Owner"', { exact: true }) })
    .locator('[data-box-id]').dblclick();
  await desk.draft.fill('Finished before switching');
  await commandClick(main(desk).locator('[data-box-id="other"]'));
  await expect(page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.up('Meta');
  await expect(subwindow(desk)).toHaveCount(2);
  await expect(subwindow(desk).filter({ has: desk.page.locator('.pane-caption').getByText('Owned/"Owner"', { exact: true }) }))
    .toContainText('Finished before switching');
  await owner(desk).click();
  await desk.menu('Save');
  await expect.poll(async () => Object.values((await disk(file)).boxes.owner.subboard?.boxes ?? {}).map(box => box.text))
    .toEqual(['Finished before switching']);

});

test('native edit commands target the subwindow and copying an owner preserves its subboard on reopen', async ({ desk }) => {
  const file = await openBoard(desk);
  await desk.app.evaluate(({ clipboard }) => {
    let stored: Electron.ClipboardItem[] = [];
    clipboard.write = async items => { stored = items; };
    clipboard.read = async () => stored;
  });
  await place(desk);
  const point = await interior(subwindow(desk).getByTestId('canvas'), .35, .38);
  await desk.create('Copied from inside', point.x, point.y);
  await innerBoxes(desk).click();
  await editMenu(desk, 'Copy');
  await editMenu(desk, 'Paste');
  await expect(innerBoxes(desk)).toHaveCount(2);
  await editMenu(desk, 'Duplicate');
  await expect(innerBoxes(desk)).toHaveCount(3);
  await nativeKey(desk, 'T');
  await expect(subwindow(desk).getByTestId('canvas')).not.toHaveAttribute('data-has-trees', 'true');
  await expect(main(desk).locator('[data-box-id]')).toHaveCount(2);

  await owner(desk).click();
  await editMenu(desk, 'Copy');
  const pastePoint = await interior(main(desk).getByTestId('canvas'), .15, .82);
  await desk.page.mouse.click(pastePoint.x, pastePoint.y);
  await editMenu(desk, 'Paste');
  await expect(main(desk).locator('[data-box-id]')).toHaveCount(3);
  await expect(innerBoxes(desk)).toHaveCount(3);
  await desk.menu('Save');
  await expect.poll(async () => Object.values((await disk(file)).boxes).filter(box => box.subboard).length).toBe(2);
  const saved = await disk(file);
  const copyId = Object.keys(saved.boxes).find(id => id !== 'owner' && saved.boxes[id].subboard)!;
  expect(saved.boxes[copyId].subboard).toEqual(saved.boxes.owner.subboard);

  const reopenedFile = join(desk.dir, 'Reopened.whiteboard');
  await writeFile(reopenedFile, JSON.stringify(saved));
  await desk.open(reopenedFile);
  await expect(subwindow(desk)).toHaveCount(1);
  await expect(innerBoxes(desk)).toHaveCount(3);
  await place(desk);
  await expect(subwindow(desk)).toHaveCount(2);
  await expect(innerBoxes(desk)).toHaveCount(6);
  await owner(desk).click();
  await desk.tool('Backspace');
  await expect(subwindow(desk)).toHaveCount(2);
  await expect(owner(desk)).toHaveCount(0);
});

test('placing a subwindow replaces another pane at the center and splits at the side', async ({ desk }) => {
  await openBoard(desk);
  await nativeControlKey(desk, 'c');
  const point = await interior(main(desk), .86, .5);
  await desk.page.mouse.click(point.x, point.y);
  const chat = desk.page.locator('[data-kind="chat"]:visible');
  await expect(chat).toBeVisible();
  await place(desk, chat, true);
  await expect(chat).toBeVisible();
  await subwindow(desk).getByTestId('canvas').focus();
  await nativeKey(desk, 'W');
  await expect(subwindow(desk)).toHaveCount(0);
  await place(desk, chat);
  await expect(chat).toHaveCount(0);
  await expect(main(desk)).toBeVisible();
});

test('closing the source keeps its independently bound subwindow open with other panes', async ({ desk }) => {
  await openBoard(desk);
  await nativeControlKey(desk, 'c');
  const point = await interior(main(desk), .86, .5);
  await desk.page.mouse.click(point.x, point.y);
  const chat = desk.page.locator('[data-kind="chat"]:visible');
  await expect(chat).toBeVisible();
  await place(desk, chat, true);
  await main(desk).getByTestId('canvas').focus();
  await nativeKey(desk, 'W');
  await expect(main(desk)).toHaveCount(0);
  await expect(subwindow(desk)).toHaveCount(1);
  await expect(chat).toBeVisible();
});

test('splitting around an open subwindow keeps it open', async ({ desk }) => {
  const incoming = join(desk.dir, 'Incoming.whiteboard');
  await writeFile(incoming, JSON.stringify({ schemaVersion: 1, boxes: { label: { x: 40, y: 50, text: 'Incoming' } }, arrows: {} }));
  await desk.open(incoming);
  await expect(desk.boxes).toHaveText('Incoming');
  await openBoard(desk);
  await place(desk);
  await nativeKey(desk, 'K');
  const row = desk.page.getByRole('option').filter({ hasText: 'Incoming.whiteboard' }).first();
  await row.hover({ trial: true });
  const release = await holdDrag(desk.page, await interior(row.locator('.air-navigator-name')), await interior(main(desk), .35, .5));
  await expect(dropHint(desk.page)).toHaveAttribute('data-drop-side', 'left');
  const preview = (await dropHint(desk.page).boundingBox())!;
  const panesBeforeDrop = await desk.page.locator('[data-pane-id]').count();
  await release();
  await expect(subwindow(desk)).toHaveCount(1);
  await expect(desk.page.locator('[data-pane-id]')).toHaveCount(panesBeforeDrop + 1);
  await expect(subwindow(desk).getByTestId('canvas')).toBeVisible();
  await expect(desk.page.locator('[data-pane-id]').filter({ hasText: 'Incoming' })).toHaveCount(1);
  await expect.poll(() => desk.page.locator('[data-pane-id]').filter({ hasText: 'Incoming' }).boundingBox()).toEqual(preview);
});
