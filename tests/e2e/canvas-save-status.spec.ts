import { ipc, type WindowState } from '../../src/shared/ipc';
import { expect, test } from './desktop';

test('saving and unsaved feedback appears beside the zoom chip and clears when idle', async ({ desk }, info) => {
  const { page } = desk;
  const controls = page.locator('[data-canvas-zoom]');
  const zoom = controls.getByRole('button', { name: /^Zoom \d+%$/ });
  const status = controls.getByRole('status');
  await expect(status).toHaveCount(0);
  const idleZoom = (await zoom.boundingBox())!;
  const fileState = await page.evaluate(() => window.boards.start());

  // Deliver file-state updates at the IPC boundary so fast disk writes cannot race the assertions.
  let sequence = fileState.sequence;
  const publish = (changes: Pick<WindowState, 'dirty' | 'saving' | 'saveError'>) => desk.app.evaluate(
    ({ BrowserWindow }, { channel, state }) => BrowserWindow.getAllWindows()[0].webContents.send(channel, state),
    { channel: ipc.state, state: { ...fileState, ...changes, sequence: ++sequence } },
  );
  for (const { label, saving, saveError } of [
    { label: 'Saving…', saving: true, saveError: null },
    { label: 'Unsaved changes', saving: false, saveError: 'Could not write whiteboard.' },
  ]) {
    await publish({ dirty: true, saving, saveError });
    await expect(status).toBeVisible();
    await expect(status).toHaveAccessibleName(label);
    await expect(status).toHaveAttribute('title', label);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme);
      await expect(status).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(status).toHaveCSS('width', '4px');
      await expect(status).toHaveCSS('height', '4px');
      const dot = (await status.boundingBox())!;
      expect(await zoom.boundingBox()).toEqual(idleZoom);
      expect(dot.x).toBeGreaterThan(idleZoom.x + idleZoom.width);
      expect(dot.y + dot.height).toBeCloseTo(idleZoom.y + idleZoom.height, 1);
      if (saving) await page.screenshot({ path: info.outputPath(`save-dot-${colorScheme}.png`) });
    }
  }

  await publish({ dirty: false, saving: false, saveError: null });
  await expect(status).toHaveCount(0);
  expect(await zoom.boundingBox()).toEqual(idleZoom);
});
