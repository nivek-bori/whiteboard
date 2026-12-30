import { test as base, expect } from '@playwright/test';
import { _electron as electron, type ElectronApplication, type Locator, type Page } from 'playwright';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseBoardFile, type Board } from '../../src/shared/board';

export const appBundle = path.resolve('out', 'Whiteboard-darwin-' + process.arch, 'Whiteboard.app');
export const binary = path.join(appBundle, 'Contents/MacOS/Whiteboard');
export const templateFile = path.resolve('examples/two-boxes.whiteboard');
export async function disk(file: string): Promise<Board> {
  return parseBoardFile(await readFile(file, 'utf8')).board;
}
export async function replaceFile(file: string, contents: string) {
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  await writeFile(tmp, contents);
  await rename(tmp, file);
}
export async function interior(locator: Locator, x = 0.4, y = 0.55) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('Visible bounds required for ' + locator);
  return { x: b.x + b.width * x, y: b.y + b.height * y };
}
export async function drag(page: Page, a: {x:number;y:number}, b: {x:number;y:number}) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

export class Desktop {
  constructor(readonly app: ElectronApplication, readonly page: Page, readonly dir: string) {}
  get draft() { return this.page.getByRole('textbox', { name: 'Edit text' }); }
  get boxes() { return this.page.locator('[data-box-id]'); }
  get arrows() { return this.page.locator('[data-arrow-id]'); }
  box(text: string) { return this.boxes.filter({ hasText: text }); }
  async tool(key: string) { await this.page.keyboard.press(key); }
  async create(text: string, x: number, y: number) {
    await this.page.mouse.dblclick(x,y);
    await this.draft.fill(text);
    await this.page.keyboard.press('Meta+Enter');
    await expect(this.draft).toHaveCount(0);
  }
  async menu(label: string) {
    await this.app.evaluate(({Menu, BrowserWindow}, label) => {
      const file = Menu.getApplicationMenu()?.items.find(m => m.label === 'File');
      const item = file?.submenu?.items.find(m => m.label.replace(/[&.…]/g, '').trim().toLowerCase() === label.toLowerCase());
      if (!item) throw Error('Missing File > ' + label + ' in ' + file?.submenu?.items.map(i=>i.label).join(', '));
      item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
    }, label);
  }
  async chooseSave(file: string) {
    await this.app.evaluate(({dialog}, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, file);
  }
  async save(name = 'session.whiteboard') {
    const file = path.join(this.dir, name);
    await this.chooseSave(file);
    await this.menu('Save');
    await expect.poll(async () => { try { return (await disk(file)).schemaVersion; } catch { return undefined; } }).toBe(1);
    return file;
  }
  async open(file: string) {
    file = await realpath(file);
    await this.app.evaluate(({dialog}, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, path.dirname(file));
    await this.menu('Add Folder');
    await expect.poll(async () => (await this.page.evaluate(() => window.boardLibrary.list())).entries.some(entry => entry.path === file)).toBe(true);
    await this.page.evaluate(file => window.boardLibrary.open(file), file);
  }
}

export const test = base.extend<{ desk: Desktop }>({
  desk: async ({}, use, info) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'whiteboard-e2e-'));
    let app: ElectronApplication | undefined;
    const errors: string[] = [];
    try {
      app = await electron.launch({
        // Let Electron supply the actual native appearance during desktop tests.
        colorScheme: null,
        executablePath: binary, args: ['--user-data-dir=' + path.join(dir, 'profile'), '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
      });
      const page = await app.firstWindow();
      page.on('pageerror', error => errors.push(error.stack ?? error.message));
      await page.context().setOffline(true);
      await page.getByTestId('canvas').waitFor();
      await page.evaluate(async () => { await document.fonts.load('24px "Shantell Sans"'); });
      await use(new Desktop(app, page, dir));
      expect(errors).toEqual([]);
    } finally {
      if (app && info.status !== info.expectedStatus) {
        if (errors.length) console.error(errors.join('\n'));
        const page = app.windows()[0];
        if (page) {
          await mkdir(info.outputDir, {recursive:true});
          await page.screenshot({path: info.outputPath('failure.png'),timeout:2000}).catch(()=>{});
          await writeFile(info.outputPath('window.txt'), await page.locator('body').innerText({timeout:1500}).catch(()=>'(unavailable)'));
        }
      }
      if (app) {
        const closed = app.waitForEvent('close', {timeout: 4000}).catch(()=>{});
        await app.evaluate(({app}) => { setImmediate(() => app.exit(0)); }).catch(()=>{});
        await closed;
      }
      await rm(dir, {recursive:true,force:true});
    }
  },
});
export { expect };
