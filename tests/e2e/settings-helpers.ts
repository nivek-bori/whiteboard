import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { type Desktop, expect } from './desktop';

export async function nativeKey(desk: Desktop, keyCode: string, shift = false) {
  await desk.app.evaluate(({BrowserWindow}, {keyCode, shift}) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.focus();
    const modifiers: ('meta' | 'shift')[] = shift ? ['meta', 'shift'] : ['meta'];
    window.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers});
    window.webContents.sendInputEvent({type:'keyUp',keyCode,modifiers});
  }, {keyCode,shift});
}

export async function openSettings(desk: Desktop) {
  await nativeKey(desk, ',');
  const settings = desk.page.getByRole('dialog',{name:'Settings',exact:true});
  await expect(settings).toBeVisible();
  return settings;
}

export async function configureFixtureCodex(desk: Desktop) {
  const settings = await openSettings(desk);
  const fake = path.resolve('tests/fixtures/codex-chat-fake.cjs');
  await desk.app.evaluate(({dialog}, file) => {
    dialog.showOpenDialog = async () => ({canceled:false,filePaths:[file]});
  }, fake);
  await settings.getByRole('button',{name:/Choose Codex/}).click();
  await expect.poll(async()=>{
    try { return JSON.parse(await readFile(path.join(desk.dir,'profile','codex-chat.json'),'utf8')).binary; }
    catch { return null; }
  }).toBe(fake);
  await settings.getByRole('button',{name:'Done'}).click();
}
