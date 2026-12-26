import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Board } from '../../src/shared/board';
import { test, expect, disk, drag, interior, replaceFile } from './desktop';
import { nativeKey } from './settings-helpers';

const hidden = {
  schemaVersion: 1,
  boxes: {
    note: { x: 10, y: 20, text: 'Hidden inner note', formats: [{ start: 0, end: 6, bold: true }] },
    deep: { x: 200, y: 20, text: 'Deeper owner', subboard: {
      schemaVersion: 1, boxes: { leaf: { x: 0, y: 0, text: 'Nested leaf' } }, arrows: {} } },
  },
  arrows: { link: { from: 'note', to: 'deep' } },
};

const board = {
  schemaVersion: 1,
  boxes: {
    claim: { x: 80, y: 100, text: 'What changed?', subboard: hidden },
    evidence: { x: 420, y: 220, text: 'Two observations' },
  },
  arrows: { supports: { from: 'evidence', to: 'claim' } },
};

test('a subwindow stays in the file through edits, move, duplicate, delete, undo and an external rewrite', async ({ desk }) => {
  const file = path.join(desk.dir, 'Subwindow data.whiteboard');
  await writeFile(file, JSON.stringify(board, null, 2) + '\n');
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  const subboard = async () => (await disk(file)).boxes.claim?.subboard;

  await desk.box('Two observations').dblclick();
  await desk.draft.fill('Three observations');
  await desk.page.keyboard.press('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.evidence.text).toBe('Three observations');
  expect(await subboard()).toEqual(hidden);

  const claim = desk.box('What changed?');
  const start = await interior(claim);
  const before = (await disk(file)).boxes.claim.x;
  await drag(desk.page, start, { x: start.x + 90, y: start.y + 40 });
  await expect.poll(async () => (await disk(file)).boxes.claim.x).not.toBe(before);
  expect(await subboard()).toEqual(hidden);

  await claim.click();
  await nativeKey(desk, 'D');
  await expect(desk.boxes).toHaveCount(3);
  await expect.poll(async () => Object.keys((await disk(file)).boxes).length).toBe(3);
  const duplicated = await disk(file);
  const copyId = Object.keys(duplicated.boxes).find(id => !['claim', 'evidence'].includes(id))!;
  expect(duplicated.boxes[copyId].subboard).toEqual(hidden);
  expect(duplicated.boxes.claim.subboard).toEqual(hidden);
  await nativeKey(desk, 'Z');
  await expect(desk.boxes).toHaveCount(2);
  await expect.poll(async () => Object.keys((await disk(file)).boxes).length).toBe(2);
  expect(await subboard()).toEqual(hidden);

  await claim.click();
  await desk.tool('Backspace');
  await expect(desk.boxes).toHaveCount(1);
  await expect.poll(async () => (await disk(file)).boxes.claim).toBeUndefined();
  await nativeKey(desk, 'Z');
  await expect(desk.boxes).toHaveCount(2);
  await expect.poll(async () => subboard()).toEqual(hidden);

  const external = structuredClone(await disk(file)) as Board;
  external.boxes.evidence.text = 'Rewritten by an agent';
  await replaceFile(file, JSON.stringify(external));
  await expect(desk.box('Rewritten by an agent')).toHaveCount(1);
  await desk.box('Rewritten by an agent').dblclick();
  await desk.draft.fill('Edited after the reload');
  await desk.page.keyboard.press('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.evidence.text).toBe('Edited after the reload');
  expect(await subboard()).toEqual(hidden);
});
