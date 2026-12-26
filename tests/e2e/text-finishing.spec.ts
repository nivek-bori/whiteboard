import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Board } from '../../src/shared/board';
import { disk, expect, interior, test, type Desktop } from './desktop';

async function openBoard(desk: Desktop, board: Board) {
  const file = path.join(desk.dir, 'Text finishing.whiteboard');
  await writeFile(file, JSON.stringify(board));
  await desk.open(file);
  return file;
}

async function clickBlank(desk: Desktop) {
  const point = await desk.page.getByTestId('canvas').evaluate(canvas => {
    const b = canvas.getBoundingClientRect();
    for (const y of [.18, .35, .55, .8]) for (const x of [.08, .25, .75, .92]) {
      const point = { x: b.x + b.width * x, y: b.y + b.height * y };
      const hit = document.elementFromPoint(point.x, point.y);
      if (hit?.closest('[data-testid="canvas"]') === canvas &&
          !hit.closest('.wb-editor,[data-box-id],[data-arrow-id],button,[data-workspace-controls]')) return point;
    }
    throw new Error('Expected visible blank canvas outside the text editor');
  });
  await desk.page.mouse.click(point.x, point.y);
  await expect(desk.draft).toHaveCount(0);
}

for (const rich of [false, true]) {
  test(`terminal line breaks save exactly once in ${rich ? 'formatted fixed-width' : 'plain flexible-width'} text`, async ({ desk }) => {
    const text = 'First line';
    const formats = rich ? [{ start: 0, end: text.length, bold: true as const }] : undefined;
    const file = await openBoard(desk, { schemaVersion: 1, boxes: {
      label: { x: 0, y: 0, text, formats, width: rich ? 240 : undefined },
    }, arrows: {} });
    const label = desk.page.locator('[data-box-id="label"]');
    await label.click();
    await desk.tool('Enter');
    await expect(desk.draft).toBeFocused();
    await desk.page.keyboard.insertText(' edited');
    const edited = text + ' edited';
    await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(edited);
    await clickBlank(desk);
    await label.click();
    await desk.tool('Enter');
    await expect(desk.draft).toBeFocused();
    await desk.draft.press('Shift+Enter');
    await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(edited + '\n');
    await desk.draft.press('Meta+z');
    await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(edited);
    await desk.draft.press('Meta+Shift+z');
    await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(edited + '\n');
    await desk.draft.press('Enter');
    await clickBlank(desk);
    await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(edited + '\n\n');

    await label.click();
    await desk.tool('Enter');
    await expect(desk.draft).toBeFocused();
    await desk.draft.press('Enter');
    await desk.page.keyboard.insertText('Tail');
    await clickBlank(desk);
    await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(edited + '\n\n\nTail');
    const box = (await disk(file)).boxes.label;
    if (rich) expect(box.formats?.[0]).toMatchObject({ start: 0, bold: true });
  });
}

test('native Enter, typing and undo redo preserve intentional final newlines', async ({ desk }) => {
  const file = await openBoard(desk, { schemaVersion: 1, boxes: {
    label: { x: 0, y: 0, text: 'Before\n' },
  }, arrows: {} });
  await desk.box('Before').click();
  await desk.tool('Enter');
  await expect(desk.draft).toBeFocused();
  await desk.draft.press('Enter');
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('Before\n\n');
  await desk.page.keyboard.insertText('After');
  await desk.draft.press('Shift+Enter');
  const stages = ['Before\n', 'Before\n\n', 'Before\n\nAfter', 'Before\n\nAfter\n'];
  const currentText = async () => (await disk(file)).boxes.label.text;
  await expect.poll(currentText).toBe(stages[3]);
  // Chromium may group adjacent inserts. Check that each resulting stage is exact.
  let step = 3;
  while (step > 0) {
    await desk.draft.press('Meta+z');
    await expect.poll(currentText).not.toBe(stages[step]);
    const next = stages.indexOf(await currentText());
    expect(next).toBeGreaterThanOrEqual(0);
    expect(next).toBeLessThan(step);
    step = next;
  }
  while (step < 3) {
    await desk.draft.press('Meta+Shift+z');
    await expect.poll(currentText).not.toBe(stages[step]);
    const next = stages.indexOf(await currentText());
    expect(next).toBeGreaterThan(step);
    step = next;
  }
  await clickBlank(desk);
  await expect.poll(currentText).toBe(stages[3]);
});

test('blanking an existing tree member and deselecting removes its incident arrows in one undo step', async ({ desk }) => {
  const file = await openBoard(desk, { schemaVersion: 1, boxes: {
    root: { x: 0, y: 0, text: 'Root' },
    bridge: { x: 0, y: 80, text: 'Bridge', formats: [{ start: 0, end: 6, italic: true }] },
    leaf: { x: 0, y: 160, text: 'Leaf' },
  }, arrows: { first: { from: 'root', to: 'bridge' }, second: { from: 'bridge', to: 'leaf' } },
  trees: { tree: { x: 60, y: 100, members: ['root', 'bridge', 'leaf'] } } });
  await expect.poll(() => desk.boxes.evaluateAll(async nodes => {
    const pose = () => nodes.map(node => (node as HTMLElement).style.cssText).join('|');
    const before = pose();
    for (let i = 0; i < 18; i++) await new Promise(requestAnimationFrame);
    return before === pose();
  })).toBe(true);
  await desk.page.getByRole('button', { name: /^Zoom \d+%$/ }).click();
  await desk.page.getByRole('button', { name: 'Fit', exact: true }).click();
  await desk.box('Bridge').dblclick();
  await desk.draft.fill('Autosaved transient');
  await expect.poll(async () => (await disk(file)).boxes.bridge.text).toBe('Autosaved transient');
  await desk.draft.fill(' \n  ');
  await clickBlank(desk);
  await expect.poll(async () => {
    const board = await disk(file);
    return { labels: Object.keys(board.boxes).sort(), arrows: Object.keys(board.arrows), trees: Object.keys(board.trees ?? {}) };
  }).toEqual({ labels: ['leaf', 'root'], arrows: [], trees: [] });

  await desk.tool('Meta+z');
  await expect.poll(async () => {
    const board = await disk(file);
    return { text: board.boxes.bridge?.text, formats: board.boxes.bridge?.formats,
      arrows: Object.keys(board.arrows).sort(), members: board.trees?.tree?.members };
  }).toEqual({ text: 'Autosaved transient', formats: [{ start: 0, end: 19, italic: true }],
    arrows: ['first', 'second'], members: ['root', 'bridge', 'leaf'] });
  await desk.tool('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.bridge.text).toBe('Bridge');
});

test('Escape deletes a blanked existing label and keeps prior text undoable', async ({ desk }) => {
  const file = await openBoard(desk, { schemaVersion: 1, boxes: {
    root: { x: 0, y: 0, text: 'Original' },
  }, arrows: {} });
  await desk.box('Original').dblclick();
  await desk.draft.fill('Autosaved');
  await expect.poll(async () => (await disk(file)).boxes.root.text).toBe('Autosaved');
  await desk.draft.fill('');
  await expect(desk.draft).toBeFocused();
  await desk.tool('Escape');
  await expect(desk.draft).toHaveCount(0);
  await expect(desk.boxes).toHaveCount(0);
  await expect.poll(async () => (await disk(file)).boxes).toEqual({});
  await desk.tool('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.root?.text).toBe('Autosaved');
  await desk.tool('Meta+z');
  await expect.poll(async () => (await disk(file)).boxes.root.text).toBe('Original');
});

test('Escape removes blank new and linked drafts after they autosaved text', async ({ desk }) => {
  const file = await openBoard(desk, { schemaVersion: 1, boxes: {
    root: { x: 0, y: 0, text: 'Original' },
  }, arrows: {} });
  await expect(desk.box('Original')).toBeVisible();

  const canvas = desk.page.getByTestId('canvas');
  const start = await interior(canvas, .23, .62);
  await desk.page.mouse.dblclick(start.x, start.y);
  await desk.draft.fill('Temporary note');
  await expect.poll(async () => Object.values((await disk(file)).boxes).map(box => box.text).sort())
    .toEqual(['Original', 'Temporary note']);
  await desk.draft.fill('  ');
  await expect(desk.draft).toBeFocused();
  await desk.tool('Escape');
  await expect(desk.draft).toHaveCount(0);
  await expect.poll(async () => Object.keys((await disk(file)).boxes)).toEqual(['root']);

  await desk.box('Original').click();
  await desk.tool('Tab');
  await expect(desk.draft).toBeFocused();
  await desk.draft.fill('Temporary child');
  await expect.poll(async () => Object.keys((await disk(file)).arrows)).toHaveLength(1);
  await desk.draft.fill('  ');
  await expect(desk.draft).toBeFocused();
  await desk.tool('Escape');
  await expect(desk.draft).toHaveCount(0);
  await expect.poll(async () => {
    const board = await disk(file);
    return { boxes: Object.keys(board.boxes), arrows: Object.keys(board.arrows), trees: Object.keys(board.trees ?? {}) };
  }).toEqual({ boxes: ['root'], arrows: [], trees: [] });
  await expect.poll(() => desk.page.evaluate(async () => (await window.boards.start()).canUndo)).toBe(true);
});
