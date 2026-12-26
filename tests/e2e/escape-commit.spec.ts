import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Board } from '../../src/shared/board';
import { disk, expect, interior, test, type Desktop } from './desktop';
import { setEditorRange } from './text-editor-helpers';

const initial: Board = {
  schemaVersion: 1,
  boxes: { root: { x: 0, y: 0, text: 'Original' } },
  arrows: {},
};

async function openBoard(desk: Desktop) {
  const file = path.join(desk.dir, 'Escape commit.whiteboard');
  await writeFile(file, JSON.stringify(initial));
  await desk.open(file);
  await expect(desk.box('Original')).toBeVisible();
  return file;
}

async function reopenBoard(desk: Desktop, file: string) {
  await desk.menu('New');
  await expect(desk.boxes).toHaveCount(0);
  await desk.open(file);
}

test('Escape saves existing text and each keystroke remains undoable after reopen', async ({ desk }) => {
  const file = await openBoard(desk);
  const canvas = desk.page.getByTestId('canvas');
  const label = desk.page.locator('[data-box-id="root"]');
  const savedText = async () => (await disk(file)).boxes.root.text;
  await label.dblclick();
  await expect(desk.draft).toBeFocused();
  const end = initial.boxes.root.text.length;
  await setEditorRange(desk.draft, end, end);
  await desk.tool('a');
  await expect.poll(savedText).toBe('Originala');
  await desk.tool('b');
  await expect.poll(savedText).toBe('Originalab');
  await desk.tool('Escape');
  await expect(desk.draft).toHaveCount(0);
  await expect(canvas).toBeFocused();
  await expect(label).toHaveText('Originalab');

  await reopenBoard(desk, file);
  await expect(label).toHaveText('Originalab');
  await canvas.focus();
  for (const text of ['Originala', 'Original']) {
    await desk.tool('Meta+z');
    await expect.poll(savedText).toBe(text);
  }
  for (const text of ['Originala', 'Originalab']) {
    await desk.tool('Meta+Shift+z');
    await expect.poll(savedText).toBe(text);
  }
});

for (const linked of [false, true]) {
  test(`Escape saves ${linked ? 'a linked child and its arrow' : 'a new standalone label'} through reopen and undo`, async ({ desk }) => {
    const file = await openBoard(desk);
    const canvas = desk.page.getByTestId('canvas');
    if (linked) {
      await desk.box('Original').click();
      await desk.tool('Tab');
    } else {
      const point = await interior(canvas, .23, .62);
      await desk.page.mouse.dblclick(point.x, point.y);
    }
    await expect(desk.draft).toBeFocused();
    await desk.page.keyboard.insertText('Added label');
    await desk.tool('Escape');
    await expect(desk.draft).toHaveCount(0);
    const label = desk.box('Added label');
    await expect(label).toBeVisible();
    const id = (await label.getAttribute('data-box-id'))!;
    const savedObjects = async () => {
      const board = await disk(file);
      return {
        text: board.boxes[id]?.text,
        links: Object.values(board.arrows).map(({ from, to }) => ({ from, to })),
        groups: Object.values(board.trees ?? {}).map(tree => [...tree.members].sort()),
      };
    };
    const added = {
      text: 'Added label',
      links: linked ? [{ from: 'root', to: id }] : [],
      groups: linked ? [[id, 'root'].sort()] : [],
    };
    await expect.poll(savedObjects).toEqual(added);

    await reopenBoard(desk, file);
    await expect(label).toHaveAttribute('data-box-id', id);
    await expect(desk.arrows).toHaveCount(linked ? 1 : 0);
    await canvas.focus();
    await desk.tool('Meta+z');
    await expect(label).toHaveCount(0);
    await expect.poll(savedObjects).toEqual({ text: undefined, links: [], groups: [] });
    await desk.tool('Meta+Shift+z');
    await expect.poll(savedObjects).toEqual(added);
  });
}

test('Escape keeps an invalid edit open and Cancel Edit restores the original label', async ({ desk }) => {
  const file = await openBoard(desk);
  await desk.box('Original').dblclick();
  await desk.draft.fill('Valid autosave');
  await expect.poll(async () => (await disk(file)).boxes.root.text).toBe('Valid autosave');
  await desk.draft.fill('x'.repeat(32_769));
  const cancel = desk.page.getByRole('button', { name: 'Cancel Edit' });
  await expect(cancel).toBeVisible();
  await expect(desk.draft).toBeFocused();
  await desk.tool('Escape');
  await expect(desk.draft).toBeFocused();
  await expect(cancel).toBeVisible();
  expect((await disk(file)).boxes.root.text).toBe('Valid autosave');

  await cancel.click();
  await expect(desk.draft).toHaveCount(0);
  await expect(desk.box('Original')).toBeVisible();
  await expect.poll(async () => (await disk(file)).boxes.root.text).toBe('Original');
});
