import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron, type ElectronApplication } from 'playwright';
import { test, expect } from '@playwright/test';
import { binary, disk } from './desktop';

test('undo and redo survive separate app launches without touching another profile', async()=>{
  const dir=await mkdtemp(join(tmpdir(),'whiteboard-history-launch-'));
  const file=join(dir,'Journal.whiteboard');
  let app:ElectronApplication|undefined;
  const open=async()=>{
    app=await electron.launch({executablePath:binary,args:['--user-data-dir='+join(dir,'profile'),file]});
    const page=await app.firstWindow();
    await page.locator('[data-box-id="label"]').waitFor();
    return page;
  };
  const close=async()=>{
    if(!app)return;
    const closing=app.waitForEvent('close');
    await app.evaluate(({app})=>{setImmediate(()=>app.quit());});
    await closing; app=undefined;
  };
  try {
    await writeFile(file,JSON.stringify({schemaVersion:1,boxes:{label:{text:'First',x:80,y:60}},arrows:{}}));
    let page=await open();
    await page.locator('[data-box-id="label"]').dblclick();
    const editor=page.getByRole('textbox',{name:'Edit text'});
    await editor.fill('Second'); await editor.press('Meta+Enter');
    await expect.poll(async()=>(await disk(file)).boxes.label.text).toBe('Second');
    await close(); page=await open();
    await page.getByTestId('canvas').focus(); await page.keyboard.press('Meta+z');
    await expect.poll(async()=>(await disk(file)).boxes.label.text).toBe('First');
    await close(); page=await open();
    await page.getByTestId('canvas').focus(); await page.keyboard.press('Meta+Shift+z');
    await expect.poll(async()=>(await disk(file)).boxes.label.text).toBe('Second');
  } finally {
    if(app) { await app.evaluate(({app})=>{setImmediate(()=>app.exit());}).catch(()=>{}); await app.close().catch(()=>{}); }
    await rm(dir,{recursive:true,force:true});
  }
});

test('automatically checkpoints once on overdue opening and once after a later edit and resume', async () => {
  test.setTimeout(60_000);
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-checkpoint-launch-'));
  const profile = join(dir, 'profile');
  const file = join(dir, 'Checkpoint.whiteboard');
  let app: ElectronApplication | undefined;
  async function open() {
    app = await electron.launch({ executablePath: binary, args: ['--user-data-dir=' + profile, file] });
    const page = await app.firstWindow();
    await page.locator('[data-box-id="label"]').waitFor();
    return page;
  }
  async function quit() {
    const closing = app!.waitForEvent('close');
    await app!.evaluate(({ app }) => { setImmediate(() => app.quit()); });
    await closing;
    app = undefined;
  }
  const versions = async (page: Awaited<ReturnType<typeof open>>) => page.evaluate(async () => {
    const { token } = await window.boards.start();
    const list = await window.boardHistory.list(token);
    return Promise.all(list.map(async ({ kind, id }) => ({ kind, text: (await window.boardHistory.preview(token, id)).boxes.label.text })));
  });
  const edit = async (page: Awaited<ReturnType<typeof open>>, text: string) => {
    await page.locator('[data-box-id="label"]').dblclick();
    const editor = page.getByRole('textbox', { name: 'Edit text' });
    await editor.fill(text);
    await editor.press('Meta+Enter');
    await expect.poll(async () => (await disk(file)).boxes.label.text).toBe(text);
  };
  try {
    await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes: { label: { text: 'Initial', x: 80, y: 60 } }, arrows: {} }));
    let page = await open();
    await edit(page, 'Edited before quit');
    expect(await versions(page)).toEqual([{ kind: 'initial', text: 'Initial' }]);
    await quit();

    const journal = new DatabaseSync(join(profile, 'history', 'board-history.sqlite'));
    try { journal.prepare('UPDATE track SET time=? WHERE path IS NOT NULL').run(Date.now() - 5 * 3_600_000); }
    finally { journal.close(); }
    page = await open();
    const caughtUp = [{ kind: 'automatic', text: 'Edited before quit' }, { kind: 'initial', text: 'Initial' }];
    expect(await versions(page)).toEqual(caughtUp);
    await edit(page, 'Edited before sleep');
    expect(await versions(page)).toEqual(caughtUp);

    await app!.evaluate(({ powerMonitor }) => {
      const now = Date.now;
      Date.now = () => now() + 5 * 3_600_000;
      try {
        powerMonitor.emit('resume');
        powerMonitor.emit('resume');
      } finally { Date.now = now; }
    });
    expect(await versions(page)).toEqual([{ kind: 'automatic', text: 'Edited before sleep' }, ...caughtUp]);
    await quit();
  } finally {
    if (app) {
      const closing = app.waitForEvent('close', { timeout: 4000 }).catch(() => {});
      await app.evaluate(({ app }) => { setImmediate(() => app.exit()); }).catch(() => {});
      await closing;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
