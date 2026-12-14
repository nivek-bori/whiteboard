import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { _electron as electron } from 'playwright';
import { binary } from './desktop';

test('Command-/ chooses a CLI model and effort in two steps and Escape cancels both', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wb-model-picker-'));
  const profile = join(dir, 'profile'), cli = join(dir, 'cli');
  await mkdir(cli);
  await writeFile(join(cli, 'models_cache.json'), JSON.stringify({ models: [{
    slug: 'atlas', display_name: 'Atlas', visibility: 'list', default_reasoning_level: 'low',
    supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }],
  }] }));
  const instance = await electron.launch({
    executablePath: binary, env: { ...process.env, CODEX_HOME: cli }, args: ['--user-data-dir=' + profile],
  });
  try {
    const page = await instance.firstWindow();
    await page.getByTestId('canvas').waitFor();
    const open = () => instance.evaluate(({BrowserWindow}) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.focus();
      win.webContents.sendInputEvent({type:'keyDown', keyCode:'/', modifiers:['meta']});
      win.webContents.sendInputEvent({type:'keyUp', keyCode:'/', modifiers:['meta']});
    });
    const active = () => page.getByRole('option', { selected: true });
    const prefs = join(profile, 'chat-model.json');
    await open();
    await expect(active()).toHaveText('CLI default');
    await page.keyboard.press('ArrowDown');
    await expect(active()).toHaveText('Atlas');
    await page.keyboard.press('Enter');
    await expect(active()).toHaveText('Low');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(readFile(prefs)).rejects.toMatchObject({ code: 'ENOENT' });
    await open();
    await page.getByRole('option', { name: 'Atlas' }).click();
    await page.keyboard.press('ArrowDown');
    await expect(active()).toHaveText('High');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(JSON.parse(await readFile(prefs, 'utf8'))).toEqual({ model: 'atlas', effort: 'high' });
    await open();
    await expect(active()).toHaveText('Atlas');
    await page.keyboard.press('Enter');
    await expect(active()).toHaveText('High');
  } finally {
    await instance.evaluate(({ app }) => { setImmediate(() => app.exit()); }).catch(() => {});
    await instance.close().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});
