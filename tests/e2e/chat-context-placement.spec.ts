import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Locator } from 'playwright';
import type { Board } from '../../src/shared/board';
import { expect, interior, test, type Desktop } from './desktop';
import { dropHint, holdDrag } from './pane-drop-helpers';
import { chatPane, closeChat, openChat, placeCurrentToolOnMainRight } from './tool-helpers';

const mixedBoard: Board = {
  schemaVersion: 1,
  boxes: {
    first: { x: 55, y: 85, text: 'First source' },
    middle: { x: 280, y: 85, text: 'Middle box' },
    final: { x: 165, y: 245, text: 'Final box' },
  },
  arrows: {
    step: { from: 'first', to: 'middle' },
    result: { from: 'middle', to: 'final' },
  },
};
const mixedReferences = [
  ['first', 'First source'],
  ['middle', 'Middle box'],
  ['final', 'Final box'],
  ['step', 'First source → Middle box'],
  ['result', 'Middle box → Final box'],
];

async function openBoard(desk: Desktop, name: string, board: Board) {
  const file = join(desk.dir, `${name}.whiteboard`);
  await writeFile(file, JSON.stringify(board));
  await desk.open(file);
  await expect(desk.box(Object.values(board.boxes)[0].text)).toBeVisible();
}

async function selectMixed(desk: Desktop) {
  await desk.box('First source').click();
  await desk.box('Middle box').click({ modifiers: ['Shift'] });
  await desk.box('Final box').click({ modifiers: ['Shift'] });
  await desk.page.keyboard.down('Shift');
  for (const id of ['step', 'result']) {
    const arrow = desk.page.locator(`[data-arrow-id="${id}"]`);
    const midpoint = await arrow.evaluate(element => {
      const path = element as SVGPathElement;
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
      return { x: point.x, y: point.y };
    });
    await desk.page.mouse.click(midpoint.x, midpoint.y);
  }
  await desk.page.keyboard.up('Shift');
  await expect(desk.page.locator('[data-box-id][data-selection="true"]')).toHaveCount(3);
  await expect(desk.page.locator('[data-arrow-id][data-selection="true"]')).toHaveCount(2);
}

async function addToContext(desk: Desktop) {
  await desk.app.evaluate(({ BrowserWindow, Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('add-chat-context');
    if (!item) throw new Error('Missing Add to Chat Context');
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  });
}

const composer = (chat: Locator) => chat.getByRole('textbox', { name: 'Message' });
const references = (input: Locator) => input.locator('.codex-sidebar-context');

async function expectReferences(input: Locator, expected: string[][]) {
  await expect.poll(() => references(input).evaluateAll(chips =>
    chips.map(chip => [chip.getAttribute('data-id'), chip.getAttribute('title')]),
  )).toEqual(expected);
}

async function placeChatBelow(desk: Desktop, pane: Locator) {
  const { page } = desk;
  await expect(page.getByRole('dialog', { name: 'Place Chat' })).toBeVisible();
  const { x, y } = await interior(pane, .5, .87);
  await page.keyboard.down('Shift');
  await page.mouse.move(x, y);
  await expect(dropHint(page)).toHaveAttribute('data-drop-side', 'bottom');
  await page.mouse.click(x, y);
  await page.keyboard.up('Shift');
}

test('open Chat immediately receives one reference per selected box and arrow', async ({ desk }) => {
  await openBoard(desk, 'Mixed', mixedBoard);
  const input = composer(await openChat(desk));
  await selectMixed(desk);
  await addToContext(desk);
  await expectReferences(input, mixedReferences);
  await expect(input).toBeFocused();
  await expect(desk.page.getByRole('dialog', { name: 'Place Chat' })).toHaveCount(0);
});

test('closed Chat inserts only after placement and Escape drops the cancelled reference', async ({ desk }) => {
  await openBoard(desk, 'Mixed', mixedBoard);
  const placement = desk.page.getByRole('dialog', { name: 'Place Chat' });
  await desk.box('Final box').click();
  await addToContext(desk);
  await expect(placement).toBeFocused();
  await expect(chatPane(desk)).toHaveCount(0);
  await desk.page.keyboard.press('Escape');
  await expect(placement).toHaveCount(0);
  await expect(references(composer(await openChat(desk)))).toHaveCount(0);
  await closeChat(desk);

  await selectMixed(desk);
  await addToContext(desk);
  await expect(placement).toBeFocused();
  await expect(chatPane(desk)).toHaveCount(0);
  await placeCurrentToolOnMainRight(desk);
  await expect(placement).toHaveCount(0);
  const input = composer(chatPane(desk));
  await expectReferences(input, mixedReferences);
  await expect(input).toBeFocused();
});

test('placement and pane focus changes keep references with the originating whiteboard', async ({ desk }) => {
  const { page } = desk;
  await openBoard(desk, 'Beta', {
    ...mixedBoard,
    boxes: { first: { x: 80, y: 100, text: 'Beta source' } },
    arrows: {},
  });
  await openBoard(desk, 'Alpha', mixedBoard);
  const alpha = page.locator('[data-pane-id="main"]');
  await page.getByRole('button', { name: 'Switch Whiteboard' }).click();
  const row = page.getByRole('option').filter({ hasText: 'Beta.whiteboard' }).first();
  const release = await holdDrag(page, await interior(row.locator('.air-navigator-name')), await interior(alpha, .87, .52), true);
  await expect(dropHint(page)).toHaveAttribute('data-drop-side', 'right');
  await release();
  const beta = page.locator('[data-kind="board"][aria-label="Beta"]');
  const alphaChat = chatPane(desk).and(page.locator('[aria-label="Chat: Alpha"]'));
  const betaChat = chatPane(desk).and(page.locator('[aria-label="Chat: Beta"]'));

  await beta.locator('[data-box-id="first"]').click();
  await addToContext(desk);
  await placeChatBelow(desk, alpha);
  await expectReferences(composer(betaChat), [['first', 'Beta source']]);

  await alpha.locator('[data-box-id="first"]').click();
  await addToContext(desk);
  await expect(page.getByRole('dialog', { name: 'Place Chat' })).toBeFocused();
  // Placement blocks pointer focus, so deliver a pane focus event while the overlay is active.
  await beta.dispatchEvent('focusin');
  await expect(beta).toHaveAttribute('data-active', 'true');
  await placeChatBelow(desk, beta);
  await expectReferences(composer(alphaChat), [['first', 'First source']]);
  await expectReferences(composer(betaChat), [['first', 'Beta source']]);
});
