import { copyFile, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, disk, replaceFile, templateFile, interior } from './desktop';
import { editorText, setEditorRange } from './text-editor-helpers';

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

test('stale unmarked text edits preserve both versions in the active editor', async ({ desk }) => {
  const file = path.join(desk.dir, 'original.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  const stale = await disk(file);
  await desk.box('What changed?').dblclick();
  await desk.draft.fill('My uncommitted draft');
  await expect.poll(async () => (await disk(file)).boxes.claim.text).toBe('My uncommitted draft');
  stale.boxes.claim.text = 'External agent version';
  await replaceFile(file, JSON.stringify(stale));
  const combined = 'My uncommitted draft\nExternal agent version';
  await expect.poll(() => editorText(desk.draft)).toBe(combined);
  await expect.poll(async () => (await disk(file)).boxes.claim.text).toBe(combined);
  await expect(desk.draft).toBeFocused();
  await expect(desk.page.locator('[data-file-status]')).toHaveCount(0);
});

test('an outside deletion cannot close the active editor before the first character', async ({ desk }) => {
  const file = path.join(desk.dir, 'editing.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await desk.box('What changed?').dblclick();
  const graph = await disk(file);
  delete graph.boxes.claim;
  graph.arrows = {};
  graph.boxes.evidence.text = 'Outside edit';
  await replaceFile(file, JSON.stringify(graph));
  await expect(desk.box('Outside edit')).toBeVisible();
  await expect(desk.draft).toBeFocused();
  await setEditorRange(desk.draft, 13, 13);
  await desk.page.keyboard.insertText(' More');
  await expect.poll(async () => (await disk(file)).boxes.claim?.text).toBe('What changed? More');
  await expect(desk.page.locator('[data-file-status]')).toHaveCount(0);
});
