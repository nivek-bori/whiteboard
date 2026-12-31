import { copyFile, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, disk, replaceFile, templateFile, interior } from './desktop';
import { editorText } from './text-editor-helpers';

test('external agent replacements update the open graph twice, preserving its camera and valid file', async({desk}) => {
  const file=path.join(desk.dir,'review.whiteboard');
  await copyFile(templateFile,file); await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  const original=await disk(file);
  const board=structuredClone(original);
  board.boxes.claim.text='Why did it change?'; board.boxes.evidence.x=560;
  board.boxes.next={x:720,y:100,text:'What changed?'};
  board.arrows.followup={from:'claim',to:'next'};
  const zoom=await desk.page.getByRole('button',{name:/^Zoom \d+%$/}).textContent();
  await replaceFile(file,JSON.stringify(board));
  await expect(desk.boxes).toHaveCount(3); await expect(desk.arrows).toHaveCount(2);
  await expect(desk.box('Why did it change?')).toHaveCount(1);
  board.boxes.next.text=board.boxes.evidence.text;
  const bytes=JSON.stringify(board,null,4)+'\n';
  await replaceFile(file,bytes);
  await expect(desk.box('Two observations')).toHaveCount(2);
  expect(await desk.page.getByRole('button',{name:/^Zoom \d+%$/}).textContent()).toBe(zoom);
  expect(await readFile(file,'utf8')).toBe(bytes);
  expect((await disk(file)).arrows.supports).toEqual(original.arrows.supports);
  await desk.menu('New'); await expect(desk.boxes).toHaveCount(0);
  await desk.open(file); await expect(desk.boxes).toHaveCount(3);
  expect(await disk(file)).toEqual(board);
});

test('malformed, unsupported, dangling, duplicate and missing files leave the last good canvas recoverable', async({desk})=>{
  const file=path.join(desk.dir,'repaired.whiteboard');
  await copyFile(templateFile,file); await desk.open(file);
  const original=await disk(file);
  await expect(desk.boxes).toHaveCount(2);
  const invalid=[
    '{"schemaVersion":',
    JSON.stringify({...original,schemaVersion:2}),
    JSON.stringify({...original,arrows:{edge:{from:'absent',to:'claim'}}}),
    JSON.stringify(original).replace('"schemaVersion":1','"schemaVersion":1,"schemaVersion":1'),
  ];
  for(const bytes of invalid) {
    await replaceFile(file,bytes);
    await expect(desk.page.getByRole('button',{name:/retry/i})).toBeVisible();
    expect(await readFile(file,'utf8')).toBe(bytes);
    await expect(desk.arrows).toHaveCount(1);
    await replaceFile(file,JSON.stringify(original));
    await expect(desk.page.getByRole('button',{name:/retry/i})).toHaveCount(0);
  }
  await unlink(file);
  await expect(desk.page.getByRole('button',{name:/retry/i})).toBeVisible();
  expect(Object.keys(original.boxes)).toHaveLength(2);
  original.boxes.claim.text='Repaired after removal';
  await replaceFile(file,JSON.stringify(original));
  await expect(desk.box('Repaired after removal')).toHaveCount(1);
});

test('live external change during typing keeps draft text in a copy and preserves agent bytes', async({desk})=>{
  const file=path.join(desk.dir,'original.whiteboard');
  const copy=path.join(desk.dir,'my-copy.whiteboard');
  await copyFile(templateFile,file); await desk.open(file); await expect(desk.boxes).toHaveCount(2);
  const p=await interior(desk.box('What changed?'));
  await desk.page.mouse.dblclick(p.x,p.y);
  await desk.draft.fill('My uncommitted draft');
  await expect.poll(async()=>{
    const state=await desk.page.evaluate(()=>window.boards.start());
    return state.dirty || state.saving;
  }).toBe(false);
  expect((await disk(file)).boxes.claim.text).toBe('My uncommitted draft');
  const graph=await disk(file); graph.boxes.claim.text='External agent version';
  const bytes=JSON.stringify(graph);
  await replaceFile(file,bytes);
  const saveCopy=desk.page.getByRole('button',{name:/save (my |a )?copy/i});
  await expect(saveCopy).toBeVisible();
  await expect.poll(() => editorText(desk.draft)).toBe('My uncommitted draft');
  await desk.chooseSave(copy); await saveCopy.click();
  await expect.poll(async()=>{try{return (await disk(copy)).boxes.claim.text;} catch{return null;}}).toBe('My uncommitted draft');
  expect(await readFile(file,'utf8')).toBe(bytes);
  await expect(desk.box('My uncommitted draft')).toHaveCount(1);
});

test('Use Disk Version honors cancel and then opens the confirmed external version',async({desk})=>{
  const file=path.join(desk.dir,'choose.whiteboard');
  await copyFile(templateFile,file); await desk.open(file); await expect(desk.boxes).toHaveCount(2);
  const p=await interior(desk.box('What changed?')); await desk.page.mouse.dblclick(p.x,p.y);
  await desk.draft.fill('Keep until confirmed');
  await expect.poll(async()=>{
    const state=await desk.page.evaluate(()=>window.boards.start());
    return state.dirty || state.saving;
  }).toBe(false);
  expect((await disk(file)).boxes.claim.text).toBe('Keep until confirmed');
  const graph=await disk(file); graph.boxes.claim.text='From disk';
  await replaceFile(file,JSON.stringify(graph));
  const useDisk=desk.page.getByRole('button',{name:/use disk version/i});
  await expect(useDisk).toBeVisible();
  for(const choice of [1,0]) {
    await desk.app.evaluate(({dialog},response)=>{
      dialog.showMessageBox=async()=>({response,checkboxChecked:false});
    },choice);
    await useDisk.click();
    if(choice===1) { await expect.poll(() => editorText(desk.draft)).toBe('Keep until confirmed'); await expect(useDisk).toBeVisible(); }
  }
  await expect(desk.box('From disk')).toHaveCount(1); await expect(desk.draft).toHaveCount(0);
  expect(await disk(file)).toEqual(graph);
});
