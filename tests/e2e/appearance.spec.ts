import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from 'playwright';
import { paneMinWidth } from '../../src/shared/pane-layout';
import { test, expect, disk, drag, interior, replaceFile, templateFile, type Desktop } from './desktop';
import {
  color, expectAppearance, expectContrast, profilePath, rgb,
  withRelaunchedProfile,
} from './appearance-helper';
import { setEditorRange } from './text-editor-helpers';
import { nativeKey } from './settings-helpers';
import { openChat } from './tool-helpers';

const openExample = async (desk: Desktop) => {
  const file = path.join(desk.dir, 'appearance.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  await expect(desk.arrows).toHaveCount(1);
  return file;
};

const settingsPath = (desk: Desktop) => path.join(profilePath(desk), 'appearance.json');
test('starts dark and ignores a saved legacy light preference', async ({ desk }) => {
  await expectAppearance(desk);
  await desk.app.close();
  const legacy = JSON.stringify({ appearance: 'light' });
  await writeFile(settingsPath(desk), legacy);
  await withRelaunchedProfile(desk, async reopened => {
    await expectAppearance(reopened);
    expect(await readFile(settingsPath(reopened), 'utf8')).toBe(legacy);
    await reopened.page.emulateMedia({ colorScheme: 'light' });
    await expectAppearance(reopened);
  });
});

test('renders the connected board and controls in dark mode at readable contrast', async ({ desk }, info) => {
  const { page } = desk;
  const file = await openExample(desk);
  const canvas = page.getByTestId('canvas');
  const shell = page.locator('.wb-canvas-shell');
  const toolbar = page.getByRole('group', { name: 'Canvas tools' });
  const active = page.getByRole('button', { name: 'Arrow', exact: true });
  const pointer = page.getByRole('button', { name: 'Select', exact: true });
  const claim = desk.box('What changed?');
  const evidence = desk.box('Two observations');
  const arrow = desk.arrows.first();
  await mkdir(info.outputDir, { recursive: true });

  await expectAppearance(desk);
  const swatches = color.dark;
  const connector = await arrow.getAttribute('d');
  await expect(arrow).toHaveCSS('stroke', rgb(swatches.ink));
  await expect(arrow).toHaveCSS('fill', 'none');
  await expect(claim).toHaveCSS('color', rgb(swatches.ink));
  await canvas.focus();
  await desk.tool('a');
  await expect(active).toHaveCSS('background-color', rgb(swatches.accent));
  await expect(active.locator('svg')).toHaveCSS('stroke', rgb(swatches.activeGlyph));

  const from = await interior(claim);
  const to = await interior(evidence);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    await page.mouse.move(to.x, to.y, { steps: 8 });
    const target = page.locator('.wb-target');
    const preview = page.locator('.wb-preview');
    await expect(target).toBeVisible();
    await expect(preview).toBeVisible();
    await expect(target).toHaveCSS('stroke', rgb(swatches.accent));
    await expect(target).toHaveCSS('fill', 'rgba(118, 175, 255, 0.18)');
    await expect(arrow).toHaveAttribute('d', connector!);
    await expectContrast(target, shell, 3, 'stroke');
    await page.screenshot({ path: info.outputPath(`appearance-dark-target.png`) });
  } finally {
    await desk.tool('Escape');
    await page.mouse.up();
  }
  await expect(desk.arrows).toHaveCount(1);

  await expectContrast(claim, shell, 4.5);
  await expectContrast(arrow, shell, 3, 'stroke');
  await desk.tool('a');
  await expectContrast(active.locator('svg'), active, 3, 'stroke');
  await expectContrast(active, toolbar, 3, 'background-color');
  await pointer.hover();
  await expect(pointer).toHaveCSS('background-color', rgb('#36363b'));
  await expectContrast(pointer.locator('svg'), pointer, 3, 'stroke');
  await canvas.focus();
  for (let index = 0; index < 20; index++) {
    await page.keyboard.press('Tab');
    if (await pointer.evaluate(element => document.activeElement === element)) break;
  }
  await expect(pointer).toBeFocused();
  await expect(pointer).toHaveCSS('outline-style', 'solid');
  await expectContrast(pointer, toolbar, 3, 'outline-color');

  await canvas.focus();
  await desk.tool('v');
  const selected = await interior(claim);
  await page.mouse.click(selected.x, selected.y);
  const handle = page.locator('[data-resize-handle="right"]');
  await expect(handle).toHaveCSS('background-color', rgb(color.dark.panel));
  await expectContrast(handle, shell, 3, 'border-top-color');
  const zoom = page.getByRole('button', { name: /^Zoom \d+%$/ });
  await zoom.click();
  const zoomActions = page.getByRole('group', { name: 'Zoom actions' });
  await expect(zoomActions).toHaveCSS('background-color', rgb(color.dark.panel));
  await expectContrast(zoomActions.getByRole('button', { name: 'Fit' }), zoomActions, 4.5);
  await page.mouse.move(selected.x, selected.y);
  await page.screenshot({ path: info.outputPath('appearance-dark-zoom.png') });
  await desk.tool('Escape');

  await claim.dblclick();
  await desk.draft.fill('My draft about the evidence');
  await expectContrast(desk.draft, shell, 4.5);
  await expect.poll(async () => (await disk(file)).boxes.claim.text).toBe('My draft about the evidence');
  const changed = await disk(file);
  changed.boxes.claim.text = 'An external edit';
  const external = JSON.stringify(changed, null, 4) + '\n';
  await replaceFile(file, external);
  const conflict = page.locator('[data-file-status="conflict"]');
  const useDisk = conflict.getByRole('button', { name: 'Use Disk Version' });
  await expect(conflict).toHaveCSS('background-color', rgb(color.dark.panel));
  await expect(useDisk).toHaveCSS('background-color', rgb(color.dark.panel));
  await expectContrast(conflict.getByRole('alert'), conflict, 4.5);
  await expectContrast(useDisk, useDisk, 4.5);
  await expect(desk.draft).toBeFocused();
  await page.screenshot({ path: info.outputPath('appearance-dark-conflict.png') });

  await desk.app.evaluate(({ dialog }) => {
    const mock = dialog as typeof dialog & { cancelAppearanceTestDialog?: () => void };
    dialog.showMessageBox = () => new Promise((resolve) => {
      mock.cancelAppearanceTestDialog = () => resolve({ response: 1, checkboxChecked: false });
    });
  });
  await useDisk.click();
  await expect(useDisk).toBeDisabled();
  await expect(useDisk).toHaveCSS('background-color', rgb('#252528'));
  await expect(useDisk).not.toHaveCSS('color', rgb(color.dark.ink));
  await expect.poll(() => desk.app.evaluate(({ dialog }) =>
    'cancelAppearanceTestDialog' in dialog)).toBe(true);
  await desk.app.evaluate(({ dialog }) => {
    (dialog as typeof dialog & { cancelAppearanceTestDialog: () => void }).cancelAppearanceTestDialog();
  });
  await expect(useDisk).toBeEnabled();

  await desk.draft.fill('x'.repeat(32_769));
  const warning = page.locator('.wb-text-warning');
  await expect(warning.getByRole('alert')).toBeVisible();
  await expect(warning).toHaveCSS('background-color', rgb('#38261f'));
  await expect(warning.getByRole('alert')).toHaveCSS('color', rgb('#ffd5bf'));
  await expect(warning).toHaveCSS('border-top-color', rgb('#99674f'));
  await expectContrast(warning.getByRole('alert'), warning, 4.5);
  const cancel = warning.getByRole('button', { name: 'Cancel Edit' });
  await expectContrast(cancel, cancel, 4.5);
  expect(await readFile(file, 'utf8')).toBe(external);
});

async function expectTitleFade(bar: Locator, fill = 'rgb(15, 15, 17)') {
  await expect(bar).toHaveCSS('background-color', fill);
  expect(await bar.evaluate((element) => {
    const fade = getComputedStyle(element, '::after');
    return [fade.height, fade.pointerEvents, fade.backgroundImage.includes(getComputedStyle(element).backgroundColor)];
  })).toEqual(['12px', 'none', true]);
}

test('application and pane title fades track the hover fill with and without motion', async ({ desk }) => {
  const { page } = desk;
  await openExample(desk);
  const idleFill = 'rgb(15, 15, 17)';
  const hoverFill = 'rgb(24, 24, 26)';

  async function checkHoverFade(bar: Locator, hoverTarget: Locator) {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.mouse.move(160, 100);
    await expectTitleFade(bar, idleFill);
    await expect(bar).toHaveCSS('transition-duration', '0.08s');
    await bar.evaluate(element => {
      function pauseAtMidpoint(event: Event) {
        if (event.target !== element || !(event instanceof TransitionEvent) || event.propertyName !== '--wb-title-fill') return;
        element.removeEventListener('transitionrun', pauseAtMidpoint);
        const transition = element.getAnimations().find(animation =>
          animation instanceof CSSTransition && animation.transitionProperty === '--wb-title-fill');
        if (transition) {
          transition.pause();
          transition.currentTime = 40;
        }
      }
      element.addEventListener('transitionrun', pauseAtMidpoint);
    });
    await hoverTarget.hover();
    await expect.poll(() => bar.evaluate((element, endpoints) => {
      const fill = getComputedStyle(element).backgroundColor;
      const gradient = getComputedStyle(element, '::after').backgroundImage;
      return {
        atMidpoint: element.getAnimations().some(animation => animation.playState === 'paused' && animation.currentTime === 40),
        intermediateFill: !endpoints.includes(fill),
        gradientMatches: gradient.startsWith(`linear-gradient(${fill},`),
      };
    }, [idleFill, hoverFill])).toEqual({ atMidpoint: true, intermediateFill: true, gradientMatches: true });
    await bar.evaluate(element => element.getAnimations().forEach(animation => animation.finish()));
    await expectTitleFade(bar, hoverFill);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.mouse.move(160, 100);
    await expectTitleFade(bar, idleFill);
    await expect(bar).toHaveCSS('transition-duration', '0s');
    await hoverTarget.hover();
    expect(await bar.evaluate(element => element.getAnimations().length)).toBe(0);
    await expectTitleFade(bar, hoverFill);
  }

  const header = page.locator('.wb-workspace-header');
  await checkHoverFade(header, header.getByRole('button', { name: 'Settings' }));
  await openChat(desk);
  const caption = page.locator('[data-pane-id="main"] .pane-caption');
  await checkHoverFade(caption, caption);
  await expect(page.locator('[data-kind="chat"][data-pane-id] .pane-body')).toHaveCSS('margin-top', '16px');
});

test('global title bar, canvas colors, tool tray, zoom chip and dark selection text', async ({ desk }, info) => {
  const { page } = desk;
  await openExample(desk);
  const shell = page.locator('.wb-canvas-shell').first();
  const tray = page.getByRole('group', { name: 'Canvas tools' });
  const chip = page.getByRole('button', { name: /^Zoom \d+%$/ });
  const header = page.locator('.wb-workspace-header');
  const settings = header.getByRole('button', { name: 'Settings' });
  await expectAppearance(desk);
  await page.mouse.move(160, 80);
  await expectTitleFade(header);
  await expectContrast(header.locator('.wb-workspace-filename'), header, 4.5);
  await expectContrast(settings, header, 4.5);
  await page.screenshot({ path: info.outputPath('title-full-dark.png') });
  await settings.hover();
  await expectTitleFade(header, 'rgb(24, 24, 26)');
  await expectContrast(settings, settings, 4.5);
  await expect(shell).toHaveCSS('background-color', rgb(color.dark.canvas));
  await expect(desk.box('What changed?')).toHaveCSS('color', rgb(color.dark.ink));
  await expect(tray).toHaveCSS('background-color', rgb(color.dark.tray));
  await expect(chip).toHaveCSS('backdrop-filter', /blur\(/);
  await expect(chip).toHaveCSS('background-color', 'rgba(32, 33, 36, 0.8)');
  await expect(chip).toHaveCSS('border-top-left-radius', '8px');
  await expect(chip).toHaveCSS('padding', '8px 14px');
  const gap = await tray.evaluate((element) => {
    const shellBox = element.closest('.wb-canvas-shell')!.getBoundingClientRect();
    return shellBox.bottom - element.getBoundingClientRect().bottom;
  });
  expect(gap).toBeCloseTo(await page.evaluate(() => Math.min(18, Math.max(6, innerHeight * .0125))), 1);
  const glyph = tray.getByRole('button', { name: 'Select', exact: true }).locator('svg');
  await expect(glyph).toHaveAttribute('width', '18');
  await expect(glyph).toHaveAttribute('height', '18');

  await desk.box('What changed?').dblclick();
  await expect(desk.draft).toBeVisible();
  await setEditorRange(desk.draft, 0, 4);
  expect(await desk.draft.evaluate((editor) => {
    const { color: text, backgroundColor } = getComputedStyle(editor, '::selection');
    return { text, backgroundColor };
  })).toEqual({ text: 'rgb(242, 242, 242)', backgroundColor: 'rgb(30, 105, 210)' });
});

test('split title fades preserve pane hitboxes and room for controls at minimum width', async ({ desk }, info) => {
  const { page } = desk;
  await openExample(desk);
  await openChat(desk);
  await expect(page.getByRole('dialog', { name: 'Place Chat' })).toHaveCount(0);
  const board = page.locator('[data-pane-id="main"]');
  const caption = board.locator('.pane-caption');
  const captions = page.locator('.pane-leaf:not([hidden]) .pane-caption');
  const divider = page.getByRole('separator', { name: 'Resize left and right panes' });
  await divider.hover();
  const start = await interior(divider, .5, .5);
  const bounds = (await board.boundingBox())!;
  await drag(page, start, { x: bounds.x + paneMinWidth - 16, y: start.y });
  await expect.poll(async () => (await board.boundingBox())?.width).toBe(paneMinWidth);

  const tray = board.getByRole('group', { name: 'Canvas tools' });
  const chip = board.getByRole('button', { name: /^Zoom \d+%$/ });
  const trayBounds = (await tray.boundingBox())!;
  const chipBounds = (await chip.boundingBox())!;
  expect(chipBounds.x + chipBounds.width).toBeLessThan(trayBounds.x);
  expect(trayBounds.x + trayBounds.width).toBeLessThanOrEqual(bounds.x + paneMinWidth);
  expect(chipBounds.x - bounds.x).toBeCloseTo(bounds.y + bounds.height - chipBounds.y - chipBounds.height, 1);
  await expect.poll(() => tray.evaluate(element => Number.parseFloat(getComputedStyle(element).bottom)))
    .toBeCloseTo(await page.evaluate(() => Math.min(18, Math.max(6, innerHeight * .0125))), 1);
  await expect(chip).toHaveCSS('padding', '8px 14px');

  const captionBounds = (await caption.boundingBox())!;
  await page.mouse.move(start.x, start.y);
  for (const bar of await captions.all()) await expectTitleFade(bar);
  await caption.hover({ position: { x: 100, y: 16 } });
  await expectTitleFade(caption, 'rgb(24, 24, 26)');
  expect(await caption.boundingBox()).toEqual(captionBounds);
  await expectContrast(caption.locator('.wb-board-title-text'), caption, 4.5);
  await page.screenshot({ path: info.outputPath('title-narrow-dark.png') });

  const point = { x: captionBounds.x + 100, y: captionBounds.y + captionBounds.height + 2 };
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid="canvas"]'), point)).toBe(true);
  await page.mouse.move(point.x, point.y);
  await nativeKey(desk, '.');
  await expect(caption).toBeHidden();
  expect(await caption.boundingBox()).toBeNull();
  expect(await page.evaluate(({ x, y }) =>
    !!document.elementFromPoint(x, y)?.closest('[data-testid="canvas"]'),
  { x: point.x, y: captionBounds.y + 2 })).toBe(true);
  await page.screenshot({ path: info.outputPath('title-narrow-zen.png') });
});
