import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, disk } from './desktop';
import { readEditorSelection, setEditorRange } from './text-editor-helpers';

test('native spelling contexts learn the clicked or selected word without changing the editor', async ({ desk }) => {
  const { page } = desk;
  const file = join(desk.dir, 'spelling.whiteboard');
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: { label: { text: 'seed', x: 320, y: 280 } }, arrows: {} }));
  await desk.open(file);
  await desk.app.evaluate(({ BrowserWindow }) => {
    const session = BrowserWindow.getAllWindows()[0].webContents.session;
    const state = { words: [] as string[], succeed: true };
    Reflect.set(session, 'testSpelling', state);
    session.addWordToSpellCheckerDictionary = (word: string) => {
      state.words.push(word);
      return state.succeed;
    };
  });
  await desk.box('seed').dblclick();
  await desk.draft.fill('');
  await desk.draft.pressSequentially('mispeling alpha ');
  await expect(desk.draft).toContainText('mispeling alpha');
  const before = await disk(file);
  const menu = page.getByRole('menu', { name: 'Canvas actions' });
  const action = menu.getByRole('menuitem', { name: 'Add to Dictionary' });
  const at = await desk.draft.evaluate((editor) => {
    const range = document.createRange();
    range.setStart(editor.firstChild!, 2);
    range.setEnd(editor.firstChild!, 5);
    const rect = range.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });

  await setEditorRange(desk.draft, 11, 16);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(action).toBeVisible();
  await action.click();
  await expect(desk.draft).toBeFocused();
  expect(await desk.app.evaluate(({ BrowserWindow }) =>
    Reflect.get(BrowserWindow.getAllWindows()[0].webContents.session, 'testSpelling').words)).toEqual(['mispeling']);
  await expect.poll(() => disk(file)).toEqual(before);

  await setEditorRange(desk.draft, 0, 9);
  await desk.draft.press('Shift+F10');
  await expect(action).toBeVisible();
  await action.click();
  await expect(desk.draft).toBeFocused();
  expect(await readEditorSelection(desk.draft)).toMatchObject({ start: 0, end: 9 });
  expect(await desk.app.evaluate(({ BrowserWindow }) =>
    Reflect.get(BrowserWindow.getAllWindows()[0].webContents.session, 'testSpelling').words)).toEqual(['mispeling', 'mispeling']);
  await expect.poll(() => disk(file)).toEqual(before);

  await desk.app.evaluate(({ BrowserWindow }) => {
    Reflect.get(BrowserWindow.getAllWindows()[0].webContents.session, 'testSpelling').succeed = false;
  });
  await setEditorRange(desk.draft, 0, 9);
  await desk.draft.press('Shift+F10');
  await expect(action).toBeVisible();
  await action.click();
  await expect(page.getByRole('alert')).toContainText('Could not add the word');
  await expect(desk.draft).toBeFocused();
  expect(await readEditorSelection(desk.draft)).toMatchObject({ start: 0, end: 9 });
  await expect.poll(() => disk(file)).toEqual(before);

  const correct = await desk.draft.evaluate((editor) => {
    const range = document.createRange();
    range.setStart(editor.firstChild!, 11);
    range.setEnd(editor.firstChild!, 14);
    const rect = range.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  await page.mouse.click(correct.x, correct.y, { button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  await expect(action).toHaveCount(0);
  await page.keyboard.press('Escape');
  await desk.draft.press('Meta+Enter');
  await desk.box('mispeling alpha').click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  await expect(action).toHaveCount(0);
});
