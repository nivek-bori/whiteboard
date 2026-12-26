import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Locator } from 'playwright';
import { drag, expect, interior, test, type Desktop } from './desktop';
import { configureFixtureCodex, nativeControlKey, nativeKey } from './settings-helpers';
import { setEditorRange } from './text-editor-helpers';
import { placeCurrentToolOnMainRight } from './tool-helpers';

async function openFocusBoard(desk: Desktop) {
  await desk.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1200, 800));
  await expect.poll(() => desk.page.evaluate(() => [innerWidth, innerHeight])).toEqual([1200, 800]);
  const file = join(desk.dir, 'Focus study.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: {
      owner: { x: 120, y: 90, text: 'Research notes', subboard: {
        schemaVersion: 1, boxes: { note: { x: 100, y: 80, text: 'Subwhiteboard note' } }, arrows: {},
      } },
    },
    arrows: {},
  }));
  await desk.open(file);
  const main = desk.page.locator('[data-pane-id="main"]');
  await expect(main.locator('[data-box-id="owner"]')).toBeVisible();
  return main;
}

async function openChild(desk: Desktop, owner: Locator) {
  await owner.click({ modifiers: ['Meta'] });
  await expect(desk.page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  await placeCurrentToolOnMainRight(desk);
  const child = desk.page.locator('[data-kind="subwindow"]');
  await expect(child.locator('[data-box-id="note"]')).toBeVisible();
  return child;
}

async function placeChatBelow(desk: Desktop, board: Locator, name: string) {
  await board.getByTestId('canvas').focus();
  await nativeControlKey(desk, 'c');
  await expect(desk.page.getByRole('dialog', { name: 'Place Chat' })).toBeVisible();
  const point = await interior(board, .5, .83);
  await desk.page.mouse.move(point.x, point.y);
  await expect(desk.page.locator('.pane-drop-half[data-drop-side="bottom"][data-legal="true"]')).toBeVisible();
  await desk.page.mouse.click(point.x, point.y);
  const chat = desk.page.getByRole('region', { name, exact: true });
  await expect(chat).toBeVisible();
  return chat;
}

test('chat background focuses its own composer while preserving selection and controls', async ({ desk }, info) => {
  const { page } = desk;
  const main = await openFocusBoard(desk);
  await configureFixtureCodex(desk);
  const child = await openChild(desk, main.locator('[data-box-id="owner"]'));
  const rootChat = await placeChatBelow(desk, main, 'Chat: Focus study');
  const childChat = await placeChatBelow(desk, child, 'Chat: Focus study/"Research notes"');
  const rootInput = rootChat.getByRole('textbox', { name: 'Message' });
  const childInput = childChat.getByRole('textbox', { name: 'Message' });

  await rootChat.locator('.pane-caption').click();
  await expect(rootInput).toBeFocused();
  await page.keyboard.insertText('Root question');
  const childClearance = await childChat.locator('.pane-caption').boundingBox();
  expect(childClearance).not.toBeNull();
  await page.mouse.click(childClearance!.x + childClearance!.width / 2, childClearance!.y + childClearance!.height + 5);
  await expect(childInput).toBeFocused();
  await page.keyboard.insertText('Child draft');
  await rootChat.locator('.codex-sidebar-transcript').click({ position: { x: 20, y: 24 } });
  await expect(rootInput).toBeFocused();
  await expect(rootInput).toHaveText('Root question');
  await expect(childInput).toHaveText('Child draft');

  await setEditorRange(rootInput, 4, 4);
  await rootChat.locator('.codex-sidebar-transcript').click({ position: { x: 20, y: 24 } });
  await page.keyboard.insertText(' scoped');
  await expect(rootInput).toHaveText('Root scoped question');
  await page.screenshot({ path: info.outputPath('chat-focus.png'), caret: 'initial' });

  const inputBounds = (await rootInput.boundingBox())!;
  await page.mouse.click(inputBounds.x + 1, inputBounds.y + inputBounds.height / 2);
  await page.keyboard.insertText('A ');
  await expect(rootInput).toHaveText('A Root scoped question');
  const send = rootChat.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeEnabled();
  await send.click();
  const answer = rootChat.getByRole('group', { name: 'Assistant' }).locator('p');
  await expect(answer).toContainText('A Root scoped question');

  const word = await answer.evaluate(element => {
    const range = document.createRange();
    range.setStart(element.firstChild!, 0);
    range.setEnd(element.firstChild!, 8);
    const box = range.getBoundingClientRect();
    return { x: box.x, y: box.y + box.height / 2, width: box.width };
  });
  await page.mouse.dblclick(word.x + word.width / 2, word.y);
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('Question');
  await expect(rootInput).not.toBeFocused();
  await page.mouse.click(word.x + 1, word.y);
  await drag(page, { x: word.x + 1, y: word.y }, { x: word.x + word.width - 1, y: word.y });
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('Question');
  await expect(rootInput).not.toBeFocused();
  await expect(childInput).toHaveText('Child draft');
});

test('Zen mode makes panes flush with their edges and preserves both control plates', async ({ desk }, info) => {
  const { page } = desk;
  const main = await openFocusBoard(desk);
  const workspace = page.locator('.workspace-root');
  const header = page.locator('.wb-workspace-header');
  const actions = page.getByRole('group', { name: 'Whiteboard actions' });
  const nativePlate = page.locator('.wb-workspace-native-controls');
  const windowDrag = page.locator('.wb-workspace-drag');
  const nativePosition = () => desk.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getWindowButtonPosition());
  const actionBounds = await actions.boundingBox();

  await expect(actions).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(nativePlate).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(nativePlate).toHaveCSS('pointer-events', 'none');
  await expect(nativePlate).toHaveAttribute('aria-hidden', 'true');
  expect(await nativePlate.boundingBox()).toEqual({ x: 0, y: 0, width: 82, height: 36 });
  expect(await nativePosition()).toEqual({ x: 15, y: 13 });
  await page.screenshot({ path: info.outputPath('single-normal.png') });

  await nativeKey(desk, '.');
  await expect(workspace).toHaveAttribute('data-zen', '');
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(await header.evaluate(el => getComputedStyle(el, '::after').display)).toBe('none');
  expect(await windowDrag.boundingBox()).toEqual({ x: 0, y: 0, width: 82, height: 36 });
  expect(await page.locator('.wb-workspace-filename').boundingBox()).toBeNull();
  expect(await main.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    return {
      top: el.querySelector('.pane-body')!.getBoundingClientRect().top,
      hit: !!document.elementFromPoint(bounds.width / 2, 2)?.closest('[data-testid="canvas"]'),
    };
  })).toEqual({ top: 0, hit: true });
  await page.screenshot({ path: info.outputPath('single-zen.png') });

  await actions.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  await actions.getByRole('button', { name: 'Switch Whiteboard' }).click();
  const navigator = page.getByRole('dialog', { name: 'Whiteboards' });
  await expect(navigator).toBeVisible();
  await navigator.getByRole('combobox').press('Escape');
  await expect(navigator).toBeHidden();
  expect(await actions.boundingBox()).toEqual(actionBounds);
  expect(await nativePosition()).toEqual({ x: 15, y: 13 });

  await nativeKey(desk, '.');
  await expect(workspace).not.toHaveAttribute('data-zen');
  const child = await openChild(desk, main.locator('[data-box-id="owner"]'));
  const rootChat = await placeChatBelow(desk, main, 'Chat: Focus study');
  const childChat = await placeChatBelow(desk, child, 'Chat: Focus study/"Research notes"');
  const captions = page.locator('.pane-leaf:not([hidden]) .pane-caption');
  await expect(captions).toHaveCount(4);
  for (const caption of await captions.all()) await expect(caption).toBeVisible();
  await page.screenshot({ path: info.outputPath('split-normal.png') });

  await nativeKey(desk, '.');
  await expect(workspace).toHaveAttribute('data-zen', '');
  for (const caption of await captions.all()) expect(await caption.boundingBox()).toBeNull();
  for (const pane of [main, child, rootChat, childChat]) {
    expect(await pane.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      const at = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + (bounds.top === 0 ? 2 : 6));
      return { gap: el.querySelector('.pane-body')!.getBoundingClientRect().top - bounds.top,
        top: bounds.top, hit: at?.closest('.pane-body')?.parentElement === el };
    })).toEqual({ gap: 0, top: pane === main || pane === child ? 0 : expect.any(Number), hit: true });
  }
  await expect(actions).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(nativePlate).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await page.screenshot({ path: info.outputPath('split-zen.png') });
});
