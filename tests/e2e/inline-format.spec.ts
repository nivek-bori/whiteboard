import { disk, expect, test } from './desktop';

test('formats a substring, retains mixed marks during editing, and saves it as one undoable change', async ({ desk }) => {
  const { page } = desk;
  await desk.create('one two three', 230, 200);
  const file = await desk.save();
  const label = desk.box('one two three');
  await label.dblclick();
  await desk.draft.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 7));
  const toolbar = page.getByRole('group', { name: 'Text formatting' });
  for (const name of ['Bold', 'Italic', 'Underline']) await toolbar.getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Meta+Enter');
  const marked = label.locator('span').filter({ hasText: 'two' });
  await expect(marked).toHaveCSS('font-weight', '700');
  await expect(marked).toHaveCSS('font-style', 'italic');
  await expect(marked).toHaveCSS('text-decoration-line', 'underline');
  await expect.poll(async () => Object.values((await disk(file)).boxes)[0].formats).toEqual([
    { start: 4, end: 7, bold: true, italic: true, underline: true },
  ]);
  await page.keyboard.press('Meta+z');
  await expect(marked).toHaveCount(0);
  await page.keyboard.press('Meta+Shift+z');
  await expect(marked).toHaveCount(1);
  await label.dblclick();
  await expect(desk.draft).toHaveAttribute('contenteditable', 'true');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('four');
  await page.keyboard.press('Meta+Enter');
  await expect.poll(async () => Object.values((await disk(file)).boxes)[0].text).toBe('one two three\nfour');
});
