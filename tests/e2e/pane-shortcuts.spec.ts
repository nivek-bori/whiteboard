import { MAX_TEXT_LENGTH } from '../../src/renderer/editor/layout';
import { disk, expect, interior, test, type Desktop } from './desktop';
import { dropHint, holdCurrentPaneSplit } from './pane-drop-helpers';
import { nativeKey } from './settings-helpers';
import { commandClick } from './tool-helpers';

async function splitBoard(desk: Desktop, name: string, x: number, y: number) {
  const panes = desk.page.locator('[data-pane-id]');
  const count = await panes.count();
  const release = await holdCurrentPaneSplit(desk, name, desk.page.locator('[data-pane-id="main"]'), x, y);
  await expect(dropHint(desk.page)).toHaveAttribute('data-legal', 'true');
  await release();
  await expect(panes).toHaveCount(count + 1);
}

test('native Command-number follows visual columns before split tree rows', async ({ desk }) => {
  const { page } = desk;
  const name = 'Pane order.whiteboard';
  await desk.create('Original', 300, 220);
  await desk.save(name);
  const main = page.locator('[data-pane-id="main"]');
  await splitBoard(desk, name, .5, .88);
  const bottom = page.locator('[data-pane-id]:not([data-pane-id="main"])');
  const bottomId = await bottom.getAttribute('data-pane-id');
  await splitBoard(desk, name, .65, .5);
  const lower = page.locator(`[data-pane-id="${bottomId}"]`);
  const right = page.locator(`[data-pane-id]:not([data-pane-id="main"]):not([data-pane-id="${bottomId}"])`);
  const [mainBounds, lowerBounds, rightBounds] = await Promise.all([main.boundingBox(), lower.boundingBox(), right.boundingBox()]);
  expect(lowerBounds!.x).toBe(mainBounds!.x);
  expect(lowerBounds!.y).toBeGreaterThan(mainBounds!.y);
  expect(rightBounds!.x).toBeGreaterThan(mainBounds!.x);
  expect(rightBounds!.y).toBe(mainBounds!.y);

  for (const [digit, pane] of [['1', main], ['2', lower], ['3', right]] as const) {
    await nativeKey(desk, digit);
    await expect(pane).toHaveAttribute('data-active', 'true');
    await expect(pane.getByTestId('canvas')).toBeFocused();
  }
});

test('holding Command past the hint delay shows no badge in a single pane', async ({ desk }) => {
  const { page } = desk;
  await expect(page.locator('[data-pane-id]')).toHaveCount(1);
  await expect(page.locator('[data-pane-stage]')).toHaveJSProperty('inert', false);
  await page.clock.install();
  await page.keyboard.down('Meta');
  await page.clock.runFor(550);
  await expect(page.locator('.pane-shortcut-badge')).toHaveCount(0);
  await page.keyboard.up('Meta');
});

test('Command held alone reveals compact centered badges after 500 ms and release or native zoom dismisses them', async ({ desk }, info) => {
  const { page } = desk;
  const name = 'Pane hints.whiteboard';
  await desk.create('Original', 300, 220);
  await desk.save(name);
  await desk.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(580, 480));
  await splitBoard(desk, name, .82, .5);
  const hints = page.locator('.pane-shortcut-badge');
  const start = await page.evaluate(() => performance.now());
  await page.keyboard.down('Meta');
  await expect(hints).toHaveCount(0);
  await expect(hints).toHaveText(['⌘1', '⌘2']);
  expect(await page.evaluate(() => performance.now()) - start).toBeGreaterThanOrEqual(490);
  await expect(hints.first()).toHaveCSS('opacity', '1');
  const badges = await hints.evaluateAll(elements => elements.map(element => {
    const badge = element.getBoundingClientRect();
    const pane = element.closest('[data-pane-id]')!.getBoundingClientRect();
    const { fontSize, lineHeight, paddingTop, paddingLeft, borderTopLeftRadius, pointerEvents } = getComputedStyle(element);
    return {
      width: badge.width, height: badge.height, paneWidth: pane.width,
      centered: Math.abs(badge.x + badge.width / 2 - pane.x - pane.width / 2) <= 1
        && Math.abs(badge.y + badge.height / 2 - pane.y - pane.height / 2) <= 1,
      contained: badge.left >= pane.left && badge.right <= pane.right && badge.top >= pane.top && badge.bottom <= pane.bottom,
      fontSize, lineHeight, paddingTop, paddingLeft, borderTopLeftRadius, pointerEvents,
    };
  }));
  expect(Math.min(...badges.map(badge => badge.paneWidth))).toBeLessThan(300);
  for (const badge of badges) {
    expect(badge).toMatchObject({
      centered: true, contained: true, pointerEvents: 'none',
    });
    expect(parseFloat(badge.fontSize)).toBeCloseTo(35 * 2 / 3, 1);
    expect(parseFloat(badge.lineHeight)).toBeCloseTo(50 * 2 / 3, 1);
    expect(parseFloat(badge.paddingTop)).toBeCloseTo(12.5 * 2 / 3, 1);
    expect(parseFloat(badge.paddingLeft)).toBeCloseTo(22.5 * 2 / 3, 1);
    expect(parseFloat(badge.borderTopLeftRadius)).toBeCloseTo(20 * 2 / 3, 1);
    expect(badge.width).toBeGreaterThanOrEqual(70);
    expect(badge.height).toBeGreaterThanOrEqual(50);
  }
  await expect(hints.first()).toHaveCSS('background-color', 'rgb(27, 27, 30)');
  await page.screenshot({ path: info.outputPath('command-held.png') });
  await page.keyboard.up('Meta');
  await expect(hints).toHaveCount(0);

  await page.keyboard.down('Meta');
  await expect(hints).toHaveCount(2);
  const zoom = page.locator('[data-pane-id][data-active=true]').getByRole('button', { name: /^Zoom \d+%$/ });
  const zoomBefore = await zoom.getAttribute('aria-label');
  await desk.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type: 'keyDown', keyCode: '=', modifiers: ['meta'] });
  });
  // Keep both keys down so the native action itself has to dismiss the hints.
  await expect(hints).toHaveCount(0);
  await expect(zoom).not.toHaveAttribute('aria-label', zoomBefore!);
  await desk.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type: 'keyUp', keyCode: '=', modifiers: ['meta'] });
  });
  await page.keyboard.up('Meta');
});

test('badges disappear when an open subwhiteboard pane closes while Command stays held', async ({ desk }) => {
  const { page } = desk;
  const panes = page.locator('[data-pane-id]');
  const main = page.locator('[data-pane-id="main"]');
  const hints = page.locator('.pane-shortcut-badge');
  await desk.create('Subwindow owner', 300, 220);
  await desk.save('Pane count.whiteboard');
  await commandClick(main.locator('[data-box-id]'));
  await expect(page.getByRole('dialog', { name: 'Place Subwindow' })).toBeVisible();
  const split = await interior(main, .86, .5);
  await page.mouse.click(split.x, split.y);
  await page.keyboard.up('Meta');
  await expect(panes).toHaveCount(2);
  await expect(page.locator('[data-pane-id][data-kind="subwindow"]')).toHaveCount(1);
  const child = page.locator('[data-pane-id][data-kind="subwindow"]');
  await child.getByTestId('canvas').focus();
  await expect(child).toHaveAttribute('data-active', 'true');

  await page.keyboard.down('Meta');
  await expect(hints).toHaveCount(2);
  await nativeKey(desk, 'W');
  await expect(panes).toHaveCount(1);
  await expect(page.locator('[data-pane-id="main"]')).toBeVisible();
  await expect(hints).toHaveCount(0);
  await page.keyboard.up('Meta');
});

test('pane switching finishes and saves a valid edit and keeps an invalid edit focused', async ({ desk }) => {
  const { page } = desk;
  const name = 'Pane editor.whiteboard';
  await desk.create('Original', 300, 220);
  const file = await desk.save(name);
  await splitBoard(desk, name, .65, .5);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const source = page.locator('[data-pane-id="main"]');
  const target = page.locator('[data-pane-id]:not([data-pane-id="main"])');
  await nativeKey(desk, '1');
  await expect(source.getByTestId('canvas')).toBeFocused();
  await source.getByRole('button', { name: /^Zoom \d/ }).click();
  await source.getByRole('button', { name: 'Fit', exact: true }).click();
  await source.locator('[data-box-id]').dblclick();
  await expect(desk.draft).toBeFocused();

  const savedText = async () => Object.values((await disk(file)).boxes)[0]?.text;
  await desk.draft.fill('x'.repeat(MAX_TEXT_LENGTH + 1));
  await expect(page.getByText(/Shorten it to finish editing/)).toBeVisible();
  const attempted = await page.evaluateHandle(() => {
    const state = { seen: false };
    window.addEventListener('keydown', event => {
      if (event.metaKey && event.key === '2') state.seen = true;
    }, { capture: true, once: true });
    return state;
  });
  await nativeKey(desk, '2');
  await expect.poll(() => attempted.jsonValue()).toEqual({ seen: true });
  await attempted.dispose();
  await expect(source).toHaveAttribute('data-active', 'true');
  await expect(desk.draft).toBeFocused();
  expect(await savedText()).toBe('Original');

  await desk.draft.fill('Saved by pane switch');
  await nativeKey(desk, '9');
  await expect(desk.draft).toBeFocused();
  await nativeKey(desk, '2');
  await expect(target.getByTestId('canvas')).toBeFocused();
  await expect(desk.draft).toHaveCount(0);
  await expect.poll(savedText).toBe('Saved by pane switch');
});
