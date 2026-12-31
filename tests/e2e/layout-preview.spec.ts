import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { _electron as electron, type ElectronApplication } from 'playwright';
import { Desktop, drag, interior } from './desktop';

const executablePath = process.env.WHITEBOARD_PREVIEW_BINARY;
test.skip(!executablePath, 'Requires the exported layout preview');

async function close(app: ElectronApplication) {
  const closed = app.waitForEvent('close');
  await app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
  await closed;
}

test('ordinary preview launch uses its dedicated persistent profile and enables managed boards', async () => {
  const app = await electron.launch({ executablePath, args: [] });
  try {
    const page = await app.firstWindow();
    await page.getByTestId('canvas').waitFor();
    const paths = await app.evaluate(({ app }) => ({
      appData: app.getPath('appData'), userData: app.getPath('userData'), sessionData: app.getPath('sessionData'),
    }));
    expect(paths.userData).toBe(join(paths.appData, 'Whiteboard Layout Preview'));
    expect(paths.sessionData).toBe(paths.userData);
    const state = await page.evaluate(() => window.boards.start());
    expect(state.board.schemaVersion).toBe(2);
    expect(state.managedLayout).toBe(true);
  } finally { await close(app); }
});

test('preview creates an arrow-connected group and cycles its mode without feature flags', async ({}, info) => {
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-preview-ui-'));
  const profile = join(dir, 'profile');
  await mkdir(profile);
  const app = await electron.launch({ executablePath, args: ['--user-data-dir=' + profile] });
  try {
    const page = await app.firstWindow();
    const desk = new Desktop(app, page, dir);
    await page.getByTestId('canvas').waitFor();
    await page.evaluate(async () => { await document.fonts.ready; });
    await desk.create('Parent', 180, 160);
    await desk.create('Child', 400, 280);
    await page.keyboard.press('a');
    await drag(page, await interior(desk.box('Parent')), await interior(desk.box('Child')));
    await page.keyboard.press('v');
    await desk.box('Parent').click();
    await desk.box('Child').click({ modifiers: ['Shift'] });
    const mode = page.getByRole('button', { name: 'Cycle layout mode' });
    await expect(mode).toHaveText('Graph');
    await page.keyboard.press('g');
    await expect(mode).toHaveText('Tree');
    await page.keyboard.press('g');
    await expect(mode).toHaveText('None');
    await desk.box('Parent').click({ button: 'right' });
    await expect(page.getByRole('menuitemradio', { name: 'None', exact: true })).toHaveAttribute('aria-checked', 'true');
    await page.screenshot({ path: info.outputPath('preview-controls.png') });
    await page.keyboard.press('Escape');
  } finally {
    await close(app);
    await rm(dir, { recursive: true, force: true });
  }
});

test('preview marker cannot activate a supplied non-temporary profile', async () => {
  const dir = await mkdtemp(join(process.cwd(), '.preview-profile-check-'));
  const app = await electron.launch({ executablePath, args: ['--user-data-dir=' + dir] });
  try {
    const page = await app.firstWindow();
    await page.getByTestId('canvas').waitFor();
    const state = await page.evaluate(() => window.boards.start());
    expect(state.board.schemaVersion).toBe(1);
    expect(state.managedLayout).not.toBe(true);
  } finally {
    await close(app);
    await rm(dir, { recursive: true, force: true });
  }
});
