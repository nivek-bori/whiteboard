import { copyFile,readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './desktop';
import { configureFixtureCodex } from './settings-helpers';
import { chatPane, openChat } from './tool-helpers';

test('moving a whole tree in a draft paints exactly one instance of each label and connector',async({desk})=>{
  const {page}=desk, file=path.join(desk.dir,'Research.whiteboard');
  await copyFile(path.resolve('examples/research-tree.whiteboard'),file);
  const original=await readFile(file,'utf8'), data=JSON.parse(original);
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(Object.keys(data.boxes).length);
  await configureFixtureCodex(desk);
  const chat=await openChat(desk);
  await chat.getByRole('textbox',{name:'Message'}).fill('Move the evidence tree to the right');
  await chat.getByRole('button',{name:'Send'}).click();
  await expect(chat.getByRole('button',{name:'Accept',exact:true})).toBeVisible();
  for(const id of Object.keys(data.boxes)) {
    await expect(page.locator(`[data-box-id="${id}"], [data-draft-box-id="${id}"]`)).toHaveCount(1);
  }
  for(const id of Object.keys(data.arrows)) {
    await expect(page.locator(`[data-arrow-id="${id}"], [data-draft-arrow-id="${id}"] path`)).toHaveCount(1);
  }
  await expect(page.locator('[data-draft-box-id="evidence"]')).toBeVisible();
  const drafts = chat.getByRole('region', { name: 'Drafts' });
  const row = drafts.getByRole('listitem');
  await expect(drafts.getByRole('heading', { name: 'Drafts:' })).toBeVisible();
  await expect(chat.getByRole('region', { name: 'Proposed changes' })).toHaveCount(0);
  await expect(row).toHaveCount(1);
  await expect(row).toHaveCSS('border-top-style', 'solid');
  await row.getByRole('button', { name: 'Hide changes' }).click();
  await expect(row).toHaveCSS('border-top-style', 'dashed');
  await expect(page.locator('[data-draft-box-id="evidence"]')).toBeHidden();
  await expect(page.locator('[data-box-id="evidence"]')).toBeVisible();
  const unselectedBorder = await row.evaluate(element => getComputedStyle(element).borderTopColor);
  await row.getByRole('button', { name: 'View changes' }).click();
  await expect(row).toHaveCSS('border-top-style', 'solid');
  await expect(row).not.toHaveCSS('border-top-color', unselectedBorder);
  await expect(page.locator('[data-draft-box-id="evidence"]')).toBeVisible();
  await chat.getByRole('button',{name:'Discard',exact:true}).click();
  await expect(desk.boxes).toHaveCount(Object.keys(data.boxes).length);
  expect(await readFile(file,'utf8')).toEqual(original);
});

test('the Drafts row stays on one line in the narrowest pane and the transcript holds no draft card',async({desk})=>{
  const file=path.join(desk.dir,'Research.whiteboard');
  await copyFile(path.resolve('examples/research-tree.whiteboard'),file);
  await desk.open(file);
  await configureFixtureCodex(desk);
  const chat=await openChat(desk);
  const pane=chatPane(desk);
  const divider=desk.page.getByRole('separator',{name:'Resize left and right panes'});
  await divider.focus();
  for(let step=0;step<60&&(await pane.boundingBox())!.width>245;step++) await divider.press('Shift+ArrowRight');
  expect((await pane.boundingBox())!.width).toBeLessThanOrEqual(245);

  await chat.getByRole('textbox',{name:'Message'}).fill('Move the evidence tree to the right');
  await chat.getByRole('textbox',{name:'Message'}).press('Enter');
  const drafts=chat.getByRole('region',{name:'Drafts'});
  const row=drafts.getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row.locator('.codex-sidebar-draft-count')).toHaveText(/^\d+ changes?$/);
  await expect(row.getByRole('button')).toHaveText(['Hide changes','Discard','Accept']);
  await expect(chat.getByRole('log').getByRole('region')).toHaveCount(0);
  await expect(chat.getByRole('log').getByRole('button',{name:/Apply|Accept|Discard|View/})).toHaveCount(0);

  const bounds=(await row.boundingBox())!;
  expect(bounds.height).toBeLessThanOrEqual(40);
  for(const button of await row.getByRole('button').all()) {
    const box=(await button.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(bounds.y);
    expect(box.y+box.height).toBeLessThanOrEqual(bounds.y+bounds.height);
    expect(box.x+box.width).toBeLessThanOrEqual(bounds.x+bounds.width);
  }
  expect(await chat.evaluate(element=>element.scrollWidth-element.clientWidth)).toBeLessThanOrEqual(0);
  await expect.poll(() => chat.evaluate(element => Number.parseFloat(getComputedStyle(element).paddingBottom)))
    .toBeCloseTo(await chat.evaluate(() => Math.min(28, Math.max(10, innerHeight * .02))), 1);
  await row.getByRole('button',{name:'Discard',exact:true}).click();
  await expect(drafts).toHaveCount(0);
  await expect(chat.getByText('Discarded',{exact:true})).toBeVisible();
});
