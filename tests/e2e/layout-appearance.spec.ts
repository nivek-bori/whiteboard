import { copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './desktop';
import { openSettings } from './settings-helpers';
import { nativeAppearance, withRelaunchedProfile } from './appearance-helper';

test('layout choices reposition the open diagram, persist on launch, and preserve file bytes', async ({ desk }) => {
  const file = path.join(desk.dir, 'Branches.whiteboard');
  await copyFile(path.resolve('examples/field-study.whiteboard'), file);
  const original = await readFile(file, 'utf8');
  await desk.open(file);
  await expect(desk.arrows.first()).toBeVisible();
  const positions = () => desk.boxes.evaluateAll(boxes => boxes.map(box => {
    const style = (box as HTMLElement).style;
    return [style.left, style.top];
  }));
  const initialSettings = await openSettings(desk);
  const distance = initialSettings.getByRole('group', { name: 'Node spacing' });
  await expect(distance.getByText('−', { exact: true })).toBeVisible();
  await expect(distance.getByText('+', { exact: true })).toBeVisible();
  await expect(distance.getByRole('slider')).toHaveValue('1');
  await distance.getByRole('slider').press('End');
  await expect(distance.getByRole('slider')).toHaveValue('1.5');
  await expect(initialSettings.getByRole('slider', { name: 'Tree layout blend' })).toHaveValue('100');
  await initialSettings.getByRole('button', { name: 'Done' }).click();
  const samples = new Set<string>();
  let previous = await positions();
  for (const percent of [0, 100, 65]) {
    const settings = await openSettings(desk);
    const slider = settings.getByRole('slider', { name: 'Tree layout blend' });
    if (percent === 0) await slider.press('Home');
    else if (percent === 100) await slider.press('End');
    else await slider.fill(String(percent));
    await expect(slider).toHaveValue(String(percent));
    await expect(settings.getByRole('group', { name: 'Tree layout' })).toHaveAttribute('aria-busy', 'false');
    await settings.getByRole('button', { name: 'Done' }).click();
    await expect.poll(positions).not.toEqual(previous);
    previous = await positions();
    samples.add(JSON.stringify(previous));
  }
  expect(samples.size).toBe(3);
  expect(await readFile(file, 'utf8')).toBe(original);
  await withRelaunchedProfile(desk, async (other) => {
    const settings = await openSettings(other);
    await expect(settings.getByRole('slider', { name: 'Tree layout blend' })).toHaveValue('65');
    await expect(settings.getByRole('slider', { name: 'Node spacing' })).toHaveValue('1.5');
  });
});

test('overview connectors render with a full screen-pixel stroke and visible arrowheads', async ({ desk }, info) => {
  await desk.open(path.resolve('examples/two-boxes.whiteboard'));
  const { page } = desk;
  const viewport = page.getByTestId('canvas');
  const arrow = desk.arrows.first();
  await expect(arrow).toBeVisible();
  await viewport.dispatchEvent('wheel', { ctrlKey: true, deltaY: 500, clientX: 510, clientY: 350, bubbles: true, cancelable: true });
  await expect(page.getByRole('button', { name: 'Zoom 10%' })).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await nativeAppearance(desk.app, theme);
    await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(theme === 'dark');
    const { width, arm, inViewportSvg } = await arrow.evaluate(el => {
      const path = el as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const scale = Math.hypot(matrix.a, matrix.b);
      const [,,,, lx, ly, ex, ey] = path.getAttribute('d')!.match(/[-+\d.e]+/gi)!.map(Number);
      return { width: parseFloat(getComputedStyle(el).strokeWidth) * scale,
        arm: Math.hypot(lx - ex, ly - ey) * scale,
        inViewportSvg: path.ownerSVGElement?.parentElement?.getAttribute('data-testid') === 'canvas' };
    });
    expect(inViewportSvg).toBe(true);
    expect(width).toBeGreaterThanOrEqual(0.99);
    expect(arm).toBeGreaterThanOrEqual(2.9);
    await page.screenshot({ path: info.outputPath('overview-' + theme + '.png') });
  }
});

test('chat composer uses a neutral focus cue in both appearances', async ({ desk }) => {
  const { page } = desk;
  await page.getByRole('button', { name: 'Show Chat Sidebar' }).click();
  const sidebar = page.getByRole('complementary', { name: 'Chat' });
  const input = sidebar.getByRole('textbox', { name: 'Message' });
  for (const theme of ['light', 'dark'] as const) {
    await nativeAppearance(desk.app, theme);
    await expect(sidebar).toHaveCSS('background-color', theme === 'dark' ? 'rgb(28, 29, 32)' : 'rgb(241, 242, 243)');
    await input.click();
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS('outline-style', 'none');
    await expect(input).toHaveCSS('border-color', theme === 'dark' ? 'rgb(154, 156, 162)' : 'rgb(118, 121, 128)');
  }
});
