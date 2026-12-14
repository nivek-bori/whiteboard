import { copyFile,readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './desktop';
import { configureFixtureCodex } from './settings-helpers';

test('moving a whole tree in a draft paints exactly one instance of each label and connector',async({desk})=>{
  const {page}=desk, file=path.join(desk.dir,'Research.whiteboard');
  await copyFile(path.resolve('examples/research-tree.whiteboard'),file);
  const original=await readFile(file,'utf8'), data=JSON.parse(original);
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(Object.keys(data.boxes).length);
  await configureFixtureCodex(desk);
  await page.getByRole('button',{name:'Show Chat Sidebar'}).click();
  const chat=page.getByRole('complementary',{name:'Chat'});
  await chat.getByRole('textbox',{name:'Message'}).fill('Move the evidence tree to the right');
  await chat.getByRole('button',{name:'Send'}).click();
  await expect(chat.getByRole('button',{name:'Apply to board',exact:true})).toBeVisible();
  for(const id of Object.keys(data.boxes)) {
    await expect(page.locator(`[data-box-id="${id}"], [data-draft-box-id="${id}"]`)).toHaveCount(1);
  }
  for(const id of Object.keys(data.arrows)) {
    await expect(page.locator(`[data-arrow-id="${id}"], [data-draft-arrow-id="${id}"] path`)).toHaveCount(1);
  }
  await expect(page.locator('[data-draft-box-id="evidence"]')).toBeVisible();
  await chat.getByRole('button',{name:'Discard',exact:true}).click();
  await expect(desk.boxes).toHaveCount(Object.keys(data.boxes).length);
  expect(await readFile(file,'utf8')).toEqual(original);
});
