import { copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { disk, expect, templateFile, test, type Desktop } from './desktop';
import { configureFixtureCodex, nativeKey } from './settings-helpers';

async function openBoard(desk: Desktop) {
  const file = join(desk.dir, 'Field study.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(1);
  await configureFixtureCodex(desk);
  return file;
}

async function ask(desk: Desktop, text: string) {
  await desk.page.getByRole('textbox', {name:'Message'}).fill(text);
  await desk.page.getByRole('button', {name:'Send', exact:true}).click();
}

test('Cmd-I stages removal of a selected node and its dangling connector in Board chat', async ({desk}, info) => {
  const {page} = desk;
  const file = await openBoard(desk);
  const original = await readFile(file,'utf8');
  await desk.box('What changed?').click();
  await nativeKey(desk,'I');
  const chat = page.getByRole('complementary',{name:'Chat'});
  await expect(chat.getByRole('textbox',{name:'Message'})).toBeFocused();
  await expect(chat.getByRole('combobox',{name:'Scope'})).toHaveValue('selection');
  await expect(page.locator('[data-thread-border], .region-chat, .thread-markers')).toHaveCount(0);
  await ask(desk,'Delete my selection');
  await expect(page.locator('[data-draft-box-outline="claim"] .is-removed').first()).toBeAttached();
  await expect(page.locator('[data-draft-arrow-id="supports"] .is-removed').first()).toBeAttached();
  expect(await readFile(file,'utf8')).toEqual(original);
  await page.screenshot({path:info.outputPath('selected-delete.png'),scale:'css'});
  await chat.getByRole('button',{name:'Apply to board'}).click();
  await expect.poll(async () => Object.keys((await disk(file)).boxes)).toEqual(['evidence']);
  expect((await disk(file)).arrows).toEqual({});
  await expect(chat.getByRole('status')).toContainText('Selection changed');
  await expect(chat.getByRole('combobox',{name:'Scope'})).toHaveValue('selection');
  await chat.getByRole('button',{name:'Undo', exact:true}).click();
  await expect.poll(() => disk(file)).toEqual(JSON.parse(original));
  await chat.getByRole('button',{name:'Close Chat'}).click();
  await desk.box('What changed?').click();
  await expect(chat).toHaveCount(0);
});

test('a text selection can be deleted without losing the rest of the label', async ({desk}) => {
  const file = await openBoard(desk);
  await desk.box('What changed?').dblclick();
  await desk.draft.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0,5));
  await nativeKey(desk,'I');
  await expect(desk.page.locator('[data-text-highlight]')).toHaveCount(0);
  await ask(desk,'Delete my selection');
  await expect(desk.page.locator('[data-draft-box-id="claim"]')).toHaveText('changed?');
  await desk.page.getByRole('button',{name:'Apply to board'}).click();
  await expect.poll(async () => (await disk(file)).boxes.claim.text).toBe('changed?');
  await expect(desk.arrows).toHaveCount(1);
});

test('Transcript first forks model context and retains the original branch', async ({desk},info) => {
  const {page} = desk;
  await openBoard(desk);
  await page.getByRole('button',{name:'Show Chat Sidebar'}).click();
  const chat = page.getByRole('complementary',{name:'Chat'});
  const replies = chat.getByRole('group',{name:'Assistant'});
  await ask(desk,'First question');
  await expect(replies).toHaveCount(1);
  await ask(desk,'Original follow-up');
  await expect(replies).toHaveCount(2);
  await chat.getByRole('button',{name:'Branch from here'}).first().click();
  const branches = chat.getByRole('combobox',{name:'Conversation branch'});
  await expect(branches).toHaveValue('1');
  await ask(desk,'Alternative follow-up');
  await expect(replies.last()).toContainText('Previous: First question');
  await expect(replies.last()).not.toContainText('Original follow-up');
  await branches.selectOption('0');
  await expect(replies.last()).toContainText('Original follow-up');
  await expect(replies.last()).not.toContainText('Alternative follow-up');
  await page.screenshot({path:info.outputPath('conversation.png'), scale:'css'});
});

test('selecting an arrow through the scope control deletes only the connector', async ({desk}) => {
  const {page} = desk;
  const file = await openBoard(desk);
  const initial = await disk(file);
  const middle = await desk.arrows.evaluate((el: SVGPathElement) => {
    const p = el.getPointAtLength(el.getTotalLength() * .4).matrixTransform(el.getScreenCTM()!);
    return { x:p.x, y:p.y };
  });
  await page.mouse.click(middle.x,middle.y);
  await expect(desk.arrows).toHaveAttribute('data-selection','true');
  await page.getByRole('button',{name:'Show Chat Sidebar'}).click();
  await page.getByRole('combobox',{name:'Scope'}).selectOption('selection');
  await ask(desk,'Delete my selection');
  await page.getByRole('button',{name:'Apply to board'}).click();
  await expect.poll(() => disk(file)).toEqual({...initial,arrows:{}});
});
