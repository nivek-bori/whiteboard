import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { disk, drag, expect, interior, templateFile, test } from './desktop';
import { configureFixtureCodex, nativeKey } from './settings-helpers';

test('a board selection opens its own conversation, stages a draft, and restores the transcript', async ({ desk }) => {
  const { page } = desk;
  const file = join(desk.dir, 'regional.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  const claim = page.locator('[data-box-id="claim"]');
  const evidence = page.locator('[data-box-id="evidence"]');
  await expect(claim).toBeVisible();
  await configureFixtureCodex(desk);
  await claim.click();
  await nativeKey(desk, 'I');
  const popup = page.getByRole('dialog', { name: 'Selection chat' });
  const input = popup.getByRole('textbox', { name: 'Selection message' });
  const send = popup.getByRole('button', { name: 'Send message' });
  const accent = popup.locator('.region-chat-dot');
  await expect(input).toBeFocused();
  const firstColor = await accent.evaluate(el => getComputedStyle(el).backgroundColor);
  expect(firstColor).not.toBe('rgba(0, 0, 0, 0)');
  await input.fill('Summarize the selection.');
  await nativeKey(desk,'/');
  const models=page.getByRole('dialog',{name:'Choose model'});
  await expect(models).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(input).toHaveValue('Summarize the selection.');
  await expect(send).toBeEnabled();
  await input.press('Enter');
  await expect(popup.getByRole('group', { name: 'Assistant' })).toContainText('Summarize the selection.');
  const before = await readFile(file, 'utf8');
  await input.fill('Rename claim to Draft title');
  await send.click();
  const apply = popup.getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toBeVisible();
  expect(await readFile(file, 'utf8')).toBe(before);
  await apply.click();
  await expect.poll(async () => (await disk(file)).boxes.claim.text).toBe('Draft title');
  await evidence.click();
  await expect(popup).toHaveCount(0);
  await nativeKey(desk, 'I');
  await expect(input).toBeFocused();
  await expect(popup.getByRole('group', { name: 'Assistant' })).toHaveCount(0);
  const secondColor = await accent.evaluate(el => getComputedStyle(el).backgroundColor);
  expect(secondColor).not.toBe(firstColor);
  await claim.click();
  await expect(popup.getByRole('group', { name: 'Assistant' })).toContainText('Summarize the selection.');
  await evidence.click();
  await expect(accent).toHaveCSS('background-color', secondColor);
  await input.press('Escape');
  await desk.menu('New');
  await expect(claim).toHaveCount(0);
  await desk.open(file);
  await claim.click();
  await expect(popup.getByRole('group', { name: 'Assistant' })).toContainText('Summarize the selection.');
  expect(await accent.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(firstColor);
  const tint = page.locator('rect[data-thread-border="claim"]');
  await expect(tint).toBeVisible();
  await expect(tint).not.toHaveAttribute('fill', 'none');
  await expect(tint).toHaveAttribute('fill-opacity', '.13');
  await popup.getByRole('button', {name:'Close selection chat'}).click();
  await expect(popup).toHaveCount(0);
  await claim.click();
  await expect(popup).toHaveCount(0);
  await nativeKey(desk, 'I');
  await expect(input).toBeFocused();
  await expect(popup.getByRole('group', {name:'Assistant'})).toHaveCount(0);
});

test('only a released Select click reopens an object chat and keeps an active composer intact', async ({ desk }) => {
  const { page } = desk;
  const file = join(desk.dir, 'click.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  const claim = page.locator('[data-box-id="claim"]');
  const evidence = page.locator('[data-box-id="evidence"]');
  const popup = page.getByRole('dialog', { name: 'Selection chat' });
  const input = popup.getByRole('textbox', { name: 'Selection message' });

  await claim.click();
  await nativeKey(desk, 'I');
  await expect(input).toBeFocused();
  await input.fill('Unsent message');
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));
  await claim.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('Unsent message');
  expect(await input.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([2, 5]);

  await evidence.click();
  await expect(popup).toHaveCount(0);
  await claim.click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Canvas actions' })).toBeVisible();
  await expect(popup).toHaveCount(0);
  await page.keyboard.press('Escape');
  for (const modifier of ['Shift', 'Meta', 'Alt'] as const) {
    await claim.click({ modifiers: [modifier] });
    await expect(popup).toHaveCount(0);
  }

  const start = await interior(claim);
  await drag(page, start, { x: start.x + 32, y: start.y - 24 });
  await expect(popup).toHaveCount(0);
  const moved = await interior(claim);
  await page.mouse.move(moved.x, moved.y);
  await page.mouse.down();
  await expect(popup).toHaveCount(0);
  await page.mouse.up();
  await expect(input).toBeFocused();

  await page.mouse.click(90, 90);
  await expect(popup).toHaveCount(0);
  const arrow = await page.locator('[data-arrow-id="supports"]').evaluate((el: SVGPathElement) => {
    const point = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(arrow.x, arrow.y);
  await nativeKey(desk, 'I');
  await expect(input).toBeFocused();
  await page.mouse.click(90, 90);
  await expect(popup).toHaveCount(0);
  await drag(page, arrow, { x: arrow.x + 30, y: arrow.y - 18 });
  await expect(popup).toHaveCount(0);
  await page.mouse.click(arrow.x, arrow.y);
  await expect(input).toBeFocused();
});

test('highlight clicks choose the passage and host clicks use the current or most recently opened chat', async ({ desk }) => {
  const { page } = desk;
  const file = join(desk.dir, 'passages.whiteboard');
  const fixture = await disk(templateFile);
  fixture.trees = { connected: { x: 160, y: 140, members: ['claim', 'evidence'] } };
  await writeFile(file, JSON.stringify(fixture));
  await desk.open(file);
  const claim = page.locator('[data-box-id="claim"]');
  const evidence = page.locator('[data-box-id="evidence"]');
  const popup = page.getByRole('dialog', { name: 'Selection chat' });
  const title = popup.locator('.region-chat-title');
  const plainText = { position: { x: 3, y: 10 } };

  for (const [start, end, quote] of [[2, 4, 'at'], [5, 12, 'changed']] as const) {
    await claim.dblclick();
    await desk.draft.evaluate((el: HTMLTextAreaElement, [a, b]) => el.setSelectionRange(a, b), [start, end]);
    await nativeKey(desk, 'I');
    await expect(title).toHaveText(quote);
    await evidence.click();
    await expect(popup).toHaveCount(0);
  }

  await claim.click(plainText);
  await expect(title).toHaveText('changed');
  await claim.locator('[data-text-highlight]').filter({ hasText: /^at$/ }).click();
  await expect(title).toHaveText('at');
  await evidence.click();
  await expect(popup).toHaveCount(0);
  await desk.menu('New');
  await expect(claim).toHaveCount(0);
  await desk.open(file);
  await claim.click(plainText);
  await expect(title).toHaveText('at');

  await evidence.click();
  await nativeKey(desk, 'L');
  const pane = page.getByRole('complementary', { name: 'Local graph' });
  await pane.locator('[data-local-node="claim"]').click();
  await expect(title).toHaveText('at');
});
