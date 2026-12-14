import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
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
