import { copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from '@playwright/test';
import type { Board } from '../../src/shared/board';
import { withRelaunchedProfile } from './appearance-helper';
import { disk, drag, expect, interior, templateFile, test, type Desktop } from './desktop';
import { configureFixtureCodex } from './settings-helpers';
import { openChat } from './tool-helpers';

async function editMenu(desk: Desktop, id: string) {
  await desk.app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!item) throw new Error(`Missing menu item ${id}`);
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
  }, id);
}

async function acceptDraft(desk: Desktop, request: string, previewId: string) {
  const chat = await openChat(desk);
  const preview = desk.page.locator(`[data-draft-box-id="${previewId}"]`);
  await chat.getByRole('textbox', { name: 'Message' }).fill(request);
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(preview).toBeVisible();
  await expect(preview).toHaveCSS('pointer-events', 'none');
  const accept = chat.getByRole('button', { name: 'Accept', exact: true });
  await accept.click();
  await expect(accept).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await expect(desk.page.locator(`[data-box-id="${previewId}"]`)).toBeVisible();
}

async function arrowPoint(arrow: Locator) {
  return arrow.evaluate(element => {
    const shaft = element as SVGPathElement;
    const middle = shaft.getPointAtLength(shaft.getTotalLength() * .4).matrixTransform(shaft.getScreenCTM()!);
    return { x: middle.x, y: middle.y };
  });
}

async function fitBoard(desk: Desktop) {
  await desk.page.getByRole('button', { name: /^Zoom \d+%$/ }).click();
  await desk.page.getByRole('button', { name: 'Fit', exact: true }).click();
}

function boardContent({ boxes, ...board }: Board) {
  return { ...board, boxes: Object.fromEntries(Object.entries(boxes).map(([id, { x, y, ...box }]) => [id, box])) };
}

function historyFrame(desk: Desktop) {
  return desk.page.evaluate(() => window.boards.start().then(state => state.historyFrame));
}

async function savedPose(desk: Desktop, file: string): Promise<Board> {
  let saved: Board | undefined;
  await expect.poll(async () => {
    const positions = await desk.boxes.evaluateAll(async nodes => {
      const sample = () => nodes.map(node => ({
        id: node.dataset.boxId!, x: parseFloat(node.style.left), y: parseFloat(node.style.top),
      }));
      const first = sample();
      for (let frame = 0; frame < 10; frame++) {
        await new Promise(requestAnimationFrame);
        if (sample().some(({ x, y }, index) => x !== first[index].x || y !== first[index].y)) return null;
      }
      return first;
    });
    if (!positions) return false;
    const board = await disk(file);
    if (positions.length !== Object.keys(board.boxes).length || !positions.every(({ id, x, y }) => {
      const box = board.boxes[id];
      return box && Math.abs(box.x - x) < 0.05 && Math.abs(box.y - y) < 0.05;
    })) return false;
    saved = board;
    return true;
  }, { timeout: 15_000 }).toBe(true);
  return saved!;
}

function expectPosition(actual: { x: number; y: number }, expected: { x: number; y: number }) {
  expect(actual.x).toBeCloseTo(expected.x, 1);
  expect(actual.y).toBeCloseTo(expected.y, 1);
}

test('Delete and Backspace remove an accepted arrow and label with chat open', async ({ desk }) => {
  const file = path.join(desk.dir, 'Accepted.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(1);
  await configureFixtureCodex(desk);
  await acceptDraft(desk, 'Add a box named Added by Codex and connect it to an existing box.', 'codex-added');

  const { page } = desk;
  const canvas = page.getByTestId('canvas');
  const arrow = page.locator('[data-arrow-id="codex-edge"]');
  const label = page.locator('[data-box-id="codex-added"]');
  await expect.poll(async () => (await disk(file)).arrows['codex-edge']).toEqual({ from: 'claim', to: 'codex-added' });
  const accepted = await disk(file);

  const point = await arrowPoint(arrow);
  await page.mouse.click(point.x, point.y);
  await expect(arrow).toHaveAttribute('data-selected', 'true');
  await expect(canvas).toBeFocused();
  await desk.tool('Delete');
  await expect(arrow).toHaveCount(0);
  await expect.poll(async () => (await disk(file)).arrows['codex-edge']).toBeUndefined();
  await expect(label).toBeVisible();
  await desk.tool('Meta+z');
  await expect.poll(() => disk(file)).toEqual(accepted);

  await label.click();
  await expect(label).toHaveAttribute('data-selection', 'true');
  await expect(canvas).toBeFocused();
  await desk.tool('Backspace');
  await expect(label).toHaveCount(0);
  await expect(arrow).toHaveCount(0);
  await expect.poll(async () => (await disk(file)).boxes['codex-added']).toBeUndefined();
  const deleted = await disk(file);
  expect(deleted.arrows['codex-edge']).toBeUndefined();
  await desk.tool('Meta+z');
  await expect.poll(() => disk(file)).toEqual(accepted);
  await desk.tool('Meta+Shift+z');
  await expect.poll(() => disk(file)).toEqual(deleted);
});

test('Delete dissolves the remaining singleton of an accepted tree with Typewriter and AI protection enabled', async ({ desk }) => {
  test.slow();
  const file = path.join(desk.dir, 'Accepted tree.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1,
    boxes: { ordinary: { x: 60, y: 100, text: 'Ordinary' } }, arrows: {},
  }));
  await desk.open(file);
  await expect(desk.box('Ordinary')).toBeVisible();
  await configureFixtureCodex(desk);
  await acceptDraft(desk, 'Add a three-label tree', 'codex-branch');

  const { page } = desk;
  const canvas = page.getByTestId('canvas');
  const branch = page.locator('[data-box-id="codex-branch"]');
  const leaf = page.locator('[data-box-id="codex-leaf"]');
  const root = page.locator('[data-box-id="codex-root"]');
  const incoming = page.locator('[data-arrow-id="codex-root-edge"]');
  const outgoing = page.locator('[data-arrow-id="codex-leaf-edge"]');
  await expect.poll(async () => (await disk(file)).trees?.['codex-tree']?.members)
    .toEqual(['codex-root', 'codex-branch', 'codex-leaf']);
  const accepted = await savedPose(desk, file);
  await fitBoard(desk);
  await expect(root).toBeInViewport();
  await expect(branch).toBeInViewport();
  await expect(leaf).toBeInViewport();
  await expect(branch).toHaveClass(/wb-tree-member/);
  const acceptedFrame = await historyFrame(desk);

  await branch.click();
  await expect(branch).toHaveAttribute('data-selection', 'true');
  await expect(canvas).toBeFocused();
  await desk.tool('Backspace');
  await expect(branch).toHaveCount(0);
  await expect(root).not.toHaveClass(/wb-tree-member/);
  await expect(leaf).not.toHaveClass(/wb-tree-member/);
  await expect.poll(async () => (await disk(file)).trees?.['codex-tree']).toBeUndefined();
  const split = await disk(file);
  expect(split.arrows).toEqual({});
  expectPosition(split.boxes['codex-root'], accepted.boxes['codex-root']);
  expectPosition(split.boxes['codex-leaf'], accepted.boxes['codex-leaf']);
  await desk.tool('Meta+z');
  await expect.poll(() => historyFrame(desk)).toBe(acceptedFrame);
  expect(boardContent(await savedPose(desk, file))).toEqual(boardContent(accepted));

  for (const member of [root, branch]) {
    const frame = await historyFrame(desk);
    const start = await interior(member);
    await drag(page, start, { x: start.x + 48, y: start.y + 16 });
    await expect.poll(() => historyFrame(desk)).not.toBe(frame);
    const moved = await savedPose(desk, file);
    expect(moved.trees?.['codex-tree']).toEqual(accepted.trees?.['codex-tree']);
    expect(moved.trees?.['codex-tree']?.offsets).toBeUndefined();
  }

  const point = await arrowPoint(incoming);
  await page.mouse.click(point.x, point.y);
  await expect(incoming).toHaveAttribute('data-selected', 'true');
  await branch.click({ modifiers: ['Shift'] });
  await expect(branch).toHaveAttribute('data-selection', 'true');
  await editMenu(desk, 'prohibit-ai');
  await expect.poll(async () => (await disk(file)).arrows['codex-root-edge']?.aiProtected).toBe(true);
  await expect.poll(async () => (await disk(file)).boxes['codex-branch']?.aiProtected).toBe(true);
  await editMenu(desk, 'typewriter');
  await expect(page.locator('.wb-canvas-shell')).toHaveAttribute('data-typewriter', 'true');

  await leaf.click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-selection="true"]')).toHaveCount(3);
  await expect(desk.draft).toHaveCount(0);
  await expect(canvas).toBeFocused();
  const beforeDelete = await savedPose(desk, file);
  const beforeDeleteFrame = await historyFrame(desk);
  await desk.tool('Delete');
  await expect(branch).toHaveCount(0);
  await expect(leaf).toHaveCount(0);
  await expect(incoming).toHaveCount(0);
  await expect(outgoing).toHaveCount(0);
  await expect(root).toBeVisible();
  await expect(root).not.toHaveClass(/wb-tree-member/);
  await expect(desk.box('Ordinary')).toBeVisible();
  await expect.poll(async () => (await disk(file)).trees?.['codex-tree']).toBeUndefined();
  const deleted = await disk(file);
  expectPosition(deleted.boxes['codex-root'], beforeDelete.boxes['codex-root']);
  expect(deleted.boxes.ordinary).toEqual(beforeDelete.boxes.ordinary);
  expect(deleted.arrows).toEqual({});
  await desk.tool('Meta+z');
  await expect.poll(() => historyFrame(desk)).toBe(beforeDeleteFrame);
  const restored = await savedPose(desk, file);
  expect(boardContent(restored)).toEqual(boardContent(beforeDelete));
  expect(restored.boxes['codex-branch'].aiProtected).toBe(true);
  expect(restored.arrows['codex-root-edge'].aiProtected).toBe(true);
  await desk.tool('Meta+Shift+z');
  await expect.poll(() => disk(file)).toEqual(deleted);
});

test('Delete removes a mixed selection while Shift is still held after accepting an AI label', async ({ desk }) => {
  const file = path.join(desk.dir, 'Shift selection.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(1);
  await configureFixtureCodex(desk);
  await acceptDraft(desk, 'Add a box named Added by Codex and connect it to an existing box.', 'codex-added');

  const { page } = desk;
  const ordinary = page.locator('[data-box-id="evidence"]');
  const accepted = page.locator('[data-box-id="codex-added"]');
  await ordinary.click();
  await page.keyboard.down('Shift');
  try {
    await accepted.click();
    await expect(ordinary).toHaveAttribute('data-selection', 'true');
    await expect(accepted).toHaveAttribute('data-selection', 'true');
    await expect(page.getByTestId('canvas')).toBeFocused();
    await desk.tool('Delete');
  } finally {
    await page.keyboard.up('Shift');
  }
  await expect(accepted).toHaveCount(0);
  await expect(ordinary).toHaveCount(0);
  await expect.poll(async () => Object.keys((await disk(file)).boxes)).toEqual(['claim']);
});

test('native Backspace removes an accepted research node after reopening the recent workspace', async ({ desk }) => {
  test.slow();
  const file = path.join(desk.dir, 'Expanded research.whiteboard');
  await copyFile(path.resolve('examples/research-tree.whiteboard'), file);
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(8);
  await configureFixtureCodex(desk);
  await acceptDraft(desk, 'Expand the research tree with an experimental plan', 'sampling_method');
  await expect.poll(async () => (await disk(file)).trees?.research?.members.length).toBe(20);
  const accepted = await savedPose(desk, file);
  await fitBoard(desk);
  await expect(desk.box('Sampling Method')).toBeInViewport();
  const closed = desk.app.waitForEvent('close');
  await desk.app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
  await closed;

  await withRelaunchedProfile(desk, async reopened => {
    const { page } = reopened;
    await expect(page.getByRole('complementary', { name: 'Chat' })).toBeVisible();
    const canvas = page.getByTestId('canvas');
    const node = page.locator('[data-box-id="sampling_method"]');
    await expect(node).toBeInViewport();
    expect(boardContent(await savedPose(reopened, file))).toEqual(boardContent(accepted));
    const acceptedFrame = await historyFrame(reopened);
    const point = await interior(node, .5, .5);
    await page.mouse.click(point.x, point.y);
    await expect(node).toHaveAttribute('data-selection', 'true');
    await expect(page.locator('[data-selection="true"]')).toHaveCount(1);
    await expect(canvas).toBeFocused();
    await reopened.app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
    });
    await expect(node).toHaveCount(0);
    await expect.poll(async () => (await disk(file)).boxes.sampling_method).toBeUndefined();
    const deleted = await disk(file);
    const removed = 'sampling_method';
    const descendants = ['control_group', 'protocol_review', 'data_collection', 'outcomes', 'follow_up', 'validation_checks'];
    const remaining = accepted.trees!.research.members.filter(id => id !== removed && !descendants.includes(id));
    expect(deleted.trees?.research?.members).toEqual(remaining);
    expect(Object.values(deleted.trees ?? {}).map(({ members }) => members)).toEqual(expect.arrayContaining([
      ['control_group', 'protocol_review', 'data_collection'], ['outcomes', 'follow_up', 'validation_checks'],
    ]));
    expect(Object.values(deleted.trees ?? {})).toHaveLength(3);
    expect(Object.keys(deleted.boxes)).toEqual(Object.keys(accepted.boxes).filter(id => id !== removed));
    expect(deleted.arrows).toEqual(Object.fromEntries(
      Object.entries(accepted.arrows).filter(([, arrow]) => arrow.from !== removed && arrow.to !== removed),
    ));
    await reopened.tool('Meta+z');
    await expect.poll(() => historyFrame(reopened)).toBe(acceptedFrame);
    expect(boardContent(await savedPose(reopened, file))).toEqual(boardContent(accepted));
  });
});
