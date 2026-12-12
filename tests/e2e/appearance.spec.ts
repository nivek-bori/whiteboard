import { copyFile, mkdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, disk, drag, interior, replaceFile, templateFile, type Desktop } from './desktop';
import {
  color, expectAppearance, expectContrast, expectRendererPalette, nativeAppearance, profilePath, rgb,
  withRelaunchedProfile,
} from './appearance-helper';

const openExample = async (desk: Desktop) => {
  const file = path.join(desk.dir, 'appearance.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(2);
  await expect(desk.arrows).toHaveCount(1);
  return file;
};

const settingsPath = (desk: Desktop) => path.join(profilePath(desk), 'appearance.json');
const readSettings = async (desk: Desktop): Promise<unknown> => JSON.parse(await readFile(settingsPath(desk), 'utf8'));

test('a fresh profile follows actual macOS System, then both simulated renderer media schemes', async ({ desk }, info) => {
  const actual = await expectAppearance(desk, 'system');
  info.annotations.push({ type: 'Actual macOS System palette', description: actual });
  await expect(readFile(settingsPath(desk))).rejects.toMatchObject({ code: 'ENOENT' });
  const native = await nativeAppearance(desk.app);

  // Chromium media overrides exercise the CSS branches without changing Electron or macOS appearance.
  try {
    for (const simulated of ['light', 'dark'] as const) {
      await desk.page.emulateMedia({ colorScheme: simulated });
      await expectRendererPalette(desk, simulated);
      expect(await nativeAppearance(desk.app)).toEqual(native);
    }
  } finally {
    await desk.page.emulateMedia({ colorScheme: null });
  }
  await expectAppearance(desk, 'system', actual);
});

test('native menu choices persist across quit and relaunch in the same profile', async ({ desk }) => {
  test.setTimeout(60_000);
  await expectAppearance(desk, 'system');
  await nativeAppearance(desk.app, 'dark');
  await expectAppearance(desk, 'dark');
  expect(await readSettings(desk)).toEqual({ appearance: 'dark' });
  await desk.app.close();

  await withRelaunchedProfile(desk, async (reopened) => {
    await expectAppearance(reopened, 'dark');
    await nativeAppearance(reopened.app, 'light');
    await expectAppearance(reopened, 'light');
    expect(await readSettings(reopened)).toEqual({ appearance: 'light' });
  });

  await withRelaunchedProfile(desk, async (reopened) => {
    await expectAppearance(reopened, 'light');
    await nativeAppearance(reopened.app, 'system');
    await expectAppearance(reopened, 'system');
    expect(await readSettings(reopened)).toEqual({ appearance: 'system' });
  });
});

test('malformed settings fall back to System on launch and the native menu can replace them', async ({ desk }) => {
  await desk.app.close();
  const malformed = '{"appearance":';
  await writeFile(settingsPath(desk), malformed);
  await withRelaunchedProfile(desk, async (reopened) => {
    await expectAppearance(reopened, 'system');
    expect(await readFile(settingsPath(reopened), 'utf8')).toBe(malformed);
    await nativeAppearance(reopened.app, 'dark');
    await expectAppearance(reopened, 'dark');
    expect(await readSettings(reopened)).toEqual({ appearance: 'dark' });
  });
});

test('a failed preference write keeps the native radio choice and current palette', async ({ desk }) => {
  await nativeAppearance(desk.app, 'light');
  await expectAppearance(desk, 'light');
  const settings = settingsPath(desk);
  const original = await readFile(settings);
  const backup = path.join(desk.dir, 'saved-appearance.json');
  await rename(settings, backup);
  await mkdir(settings);
  await desk.app.evaluate(({ dialog }) => { dialog.showErrorBox = () => {}; });
  try {
    await nativeAppearance(desk.app, 'dark');
    await expectAppearance(desk, 'light');
    expect(await readFile(backup)).toEqual(original);
  } finally {
    await rmdir(settings);
    await rename(backup, settings);
  }
  expect(await readSettings(desk)).toEqual({ appearance: 'light' });
  await nativeAppearance(desk.app, 'dark');
  await expectAppearance(desk, 'dark');
  expect(await readSettings(desk)).toEqual({ appearance: 'dark' });
});

function canvasSnapshot(desk: Desktop) {
  return desk.page.locator('.wb-world').evaluate((world) => ({
    camera: getComputedStyle(world).transform,
    boxes: Array.from(world.querySelectorAll('[data-box-id]'), (box) => ({
      id: box.getAttribute('data-box-id'),
      bounds: box.getBoundingClientRect().toJSON(),
    })),
    paths: Array.from(world.parentElement!.querySelectorAll('[data-arrow-id]'), (arrow) => arrow.getAttribute('d')),
    navigationStart: performance.timeOrigin,
  }));
}

test('live appearance preserves graph geometry, camera, selected tool, focused draft and undo history', async ({ desk }) => {
  const { page } = desk;
  await nativeAppearance(desk.app, 'light');
  await expectAppearance(desk, 'light');
  const file = await openExample(desk);
  const original = await disk(file);
  const initial = await canvasSnapshot(desk);
  const canvas = page.getByTestId('canvas');
  const center = await interior(canvas, 0.5, 0.5);
  await canvas.dispatchEvent('wheel', {
    deltaY: Math.log(1.25) * 100, ctrlKey: true, clientX: center.x, clientY: center.y, bubbles: true, cancelable: true,
  });
  await canvas.dispatchEvent('wheel', { deltaX: -24, deltaY: 16, bubbles: true, cancelable: true });
  await expect.poll(async () => (await canvasSnapshot(desk)).camera).not.toBe(initial.camera);
  const move = await interior(desk.box('Two observations'));
  await drag(page, move, { x: move.x - 24, y: move.y + 18 });
  await expect.poll(async () => (await disk(file)).boxes.evidence.x).not.toBe(original.boxes.evidence.x);
  const moved = await disk(file);
  const bytes = await readFile(file);

  await desk.tool('a');
  const active = page.getByRole('button', { name: 'Arrow', exact: true });
  const zoom = page.getByRole('button', { name: /^Zoom \d+%$/ });
  const zoomLabel = await zoom.textContent();
  await zoom.click();
  await zoom.focus();
  await expect(zoom).toBeFocused();
  await expect(zoom).toHaveAttribute('aria-expanded', 'true');
  const before = await canvasSnapshot(desk);
  expect(before.paths).not.toEqual(initial.paths);
  await nativeAppearance(desk.app, 'dark');
  await expectAppearance(desk, 'dark');
  expect(await canvasSnapshot(desk)).toEqual(before);
  await expect(active).toHaveAttribute('aria-pressed', 'true');
  await expect(zoom).toHaveAccessibleName('Zoom ' + zoomLabel);
  await expect(zoom).toHaveAttribute('aria-expanded', 'true');
  await expect(zoom).toBeFocused();
  expect(await readFile(file)).toEqual(bytes);

  await desk.tool('Escape');
  await desk.tool('t');
  await desk.box('What changed?').dblclick();
  const draft = 'Uncommitted finding';
  await desk.draft.fill(draft);
  await desk.draft.evaluate((editor: HTMLTextAreaElement) => editor.setSelectionRange(2, 9, 'backward'));
  await expect(desk.draft).toBeFocused();
  const withDraft = await canvasSnapshot(desk);
  const activeText = page.getByRole('button', { name: 'Text', exact: true });
  await expect(activeText).toHaveAttribute('aria-pressed', 'true');

  for (const choice of ['light', 'dark'] as const) {
    await nativeAppearance(desk.app, choice);
    await expectAppearance(desk, choice);
    expect(await canvasSnapshot(desk)).toEqual(withDraft);
    await expect(desk.draft).toHaveValue(draft);
    await expect(desk.draft).toBeFocused();
    expect(await desk.draft.evaluate((editor: HTMLTextAreaElement) => ({
      start: editor.selectionStart, end: editor.selectionEnd, direction: editor.selectionDirection,
    }))).toEqual({ start: 2, end: 9, direction: 'backward' });
    await expect(desk.draft).toHaveCSS('color', rgb(color[choice].ink));
    await expect(desk.draft).toHaveCSS('caret-color', rgb(color[choice].ink));
    await expect(activeText).toHaveAttribute('aria-pressed', 'true');
    expect(await readFile(file)).toEqual(bytes);
  }

  await desk.tool('Meta+Enter');
  await expect(desk.box(draft)).toBeVisible();
  await desk.tool('Meta+z');
  await expect(desk.box('What changed?')).toBeVisible();
  await desk.tool('Meta+z');
  await expect.poll(() => disk(file)).toEqual(original);
  await desk.tool('Meta+Shift+z');
  await expect.poll(() => disk(file)).toEqual(moved);
});

test('both palettes render the connected board and dark controls meet contrast thresholds', async ({ desk }, info) => {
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

  for (const palette of ['light', 'dark'] as const) {
    await nativeAppearance(desk.app, palette);
    await expectAppearance(desk, palette);
    const swatches = color[palette];
    const connector = await arrow.getAttribute('d');
    await expect(arrow).toHaveCSS('stroke', rgb(swatches.ink));
    await expect(arrow).toHaveCSS('fill', 'none');
    await expect(claim).toHaveCSS('color', rgb(swatches.ink));
    await canvas.focus();
    await desk.tool('a');
    await expect(active).toHaveCSS('background-color', rgb(swatches.accent));
    await expect(active.locator('svg')).toHaveCSS('stroke', rgb(swatches.activeGlyph));

    // The existing connector runs evidence → claim. Target its reverse in both screenshots.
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
      await expect(target).toHaveCSS('fill', palette === 'dark'
        ? 'rgba(118, 175, 255, 0.18)' : 'rgba(49, 130, 237, 0.12)');
      await expect(arrow).toHaveAttribute('d', connector!);
      if (palette === 'dark') await expectContrast(target, shell, 3, 'stroke');
      await page.screenshot({ path: info.outputPath(`appearance-${palette}-target.png`) });
    } finally {
      await desk.tool('Escape');
      await page.mouse.up();
    }
    await expect(desk.arrows).toHaveCount(1);
  }

  await expectContrast(claim, shell, 4.5);
  await expectContrast(arrow, shell, 3, 'stroke');
  await desk.tool('a');
  await expectContrast(active.locator('svg'), active, 3, 'stroke');
  await expectContrast(active, toolbar, 3, 'background-color');
  await pointer.hover();
  await expect(pointer).toHaveCSS('background-color', rgb('#36363b'));
  await expectContrast(pointer.locator('svg'), pointer, 3, 'stroke');
  await canvas.focus();
  await page.keyboard.press('Tab');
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
  const changed = await disk(file);
  changed.boxes.claim.text = 'An external edit';
  const external = JSON.stringify(changed, null, 4) + '\n';
  await replaceFile(file, external);
  const conflict = page.locator('[data-file-status="conflict"]');
  const useDisk = conflict.getByRole('button', { name: 'Use Disk Version' });
  await expect(conflict).toHaveCSS('background-color', rgb(color.dark.panel));
  await expect(useDisk).toHaveCSS('background-color', rgb('#303036'));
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
  await expect(useDisk).toHaveCSS('background-color', rgb(color.dark.panel));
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
