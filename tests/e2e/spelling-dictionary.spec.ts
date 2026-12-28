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
    const web = BrowserWindow.getAllWindows()[0].webContents;
    const session = web.session;
    const copied: string[] = [];
    Reflect.set(web, 'testCopiedText', copied);
    web.copy = () => {
      void web.executeJavaScript('document.getSelection()?.toString() ?? ""').then(text => copied.push(text));
    };
    web.on('context-menu', (_event, params) => {
      Reflect.set(web, 'testSpellingContext', { word: params.misspelledWord, editable: params.isEditable,
        mainFrame: params.frame === web.mainFrame, x: params.x, y: params.y });
    });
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
  await expect.poll(async () => (await disk(file)).boxes.label.text).toBe('mispeling alpha ');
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

  await setEditorRange(desk.draft, 10, 15);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  expect(await desk.app.evaluate(({ BrowserWindow }) =>
    Reflect.get(BrowserWindow.getAllWindows()[0].webContents, 'testSpellingContext'))).toMatchObject({
    word: 'mispeling', editable: true, mainFrame: true,
  });
  await expect(action).toBeVisible();
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('mispeling');
  await menu.getByRole('menuitem', { name: 'Copy', exact: true }).click();
  await expect.poll(() => desk.app.evaluate(({ BrowserWindow }) =>
    Reflect.get(BrowserWindow.getAllWindows()[0].webContents, 'testCopiedText'))).toEqual(['mispeling']);
  await expect(desk.draft).toBeFocused();
  expect(await readEditorSelection(desk.draft)).toMatchObject({ start: 0, end: 9 });

  await setEditorRange(desk.draft, 10, 15);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(action).toBeVisible();
  await action.click();
  await expect(desk.draft).toBeFocused();
  expect(await desk.app.evaluate(({ BrowserWindow }) =>
    Reflect.get(BrowserWindow.getAllWindows()[0].webContents.session, 'testSpelling').words)).toEqual(['mispeling']);
  await expect.poll(() => disk(file)).toEqual(before);

  await setEditorRange(desk.draft, 0, 9);
  await desk.draft.press('Shift+F10');
  await expect(action).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Copy' }).click();
  await expect(desk.draft).toBeFocused();
  expect(await readEditorSelection(desk.draft)).toMatchObject({ start: 0, end: 9 });

  await desk.app.evaluate(({ BrowserWindow }) => {
    Reflect.get(BrowserWindow.getAllWindows()[0].webContents.session, 'testSpelling').succeed = false;
  });
  await setEditorRange(desk.draft, 0, 9);
  await page.mouse.click(at.x, at.y, { button: 'right' });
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
