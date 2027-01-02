import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { colors } from '../../src/shared/board-style';
import { nativeAppearance } from './appearance-helper';
import { test, expect, disk } from './desktop';

test('styles mixed canvas selections in one undo and renders saved styles in the dark theme', async ({ desk }) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Styled graph.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: {
      source: { x: 100, y: 100, text: 'iiiiiiiiiiii', font: 'sans', color: 'red' },
      target: { x: 340, y: 380, text: 'Target' },
    },
    arrows: { next: { from: 'source', to: 'target' } },
  }));
  await desk.open(file);
  await nativeAppearance(desk.app);
  const source = page.locator('[data-box-id="source"]');
  const target = page.locator('[data-box-id="target"]');
  const arrow = page.locator('[data-arrow-id="next"]');
  const inspector = page.getByRole('complementary', { name: 'Selection style' });
  await expect(arrow).toBeVisible();
  await expect(inspector).toHaveCount(0);

  const center = await arrow.evaluate((element) => {
    const line = element as SVGPathElement;
    const [x1, y1, x2, y2] = line.getAttribute('d')!.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi)!.map(Number);
    const point = new DOMPoint((x1 + x2) / 2, (y1 + y2) / 2).matrixTransform(line.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(center.x, center.y);
  const palette = inspector.getByRole('group', { name: 'Color', exact: true });
  await expect(palette).toBeVisible();
  await expect(inspector.getByRole('group', { name: 'Font' })).toHaveCount(0);
  const swatches = await palette.getByRole('button').evaluateAll((buttons) => buttons.map((button) => ({
    color: button.getAttribute('data-board-color'),
    y: button.getBoundingClientRect().top,
    height: button.getBoundingClientRect().height,
  })));
  expect(swatches.map(({ color }) => color)).toEqual(Object.keys(colors));
  expect([...new Set(swatches.map(({ y }) => y))].map((y) => swatches.filter((swatch) => swatch.y === y).length))
    .toEqual([4, 4, 4]);
  expect(swatches.every(({ height }) => height === 36)).toBe(true);
  expect((await inspector.boundingBox())!.y).toBeGreaterThanOrEqual(54);
  await palette.getByRole('button', { name: 'Blue', exact: true }).click();
  await expect(arrow).toHaveCSS('stroke', 'rgb(79, 114, 252)');

  await source.click({ modifiers: ['Shift'] });
  await target.click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-selection="true"]')).toHaveCount(3);
  const mixedColor = inspector.getByRole('group', { name: 'Color, mixed' });
  const mixedFont = inspector.getByRole('group', { name: 'Font, mixed' });
  await expect(mixedColor.getByRole('button', { pressed: true })).toHaveCount(0);
  await expect(mixedFont.getByRole('button', { pressed: true })).toHaveCount(0);
  await mixedColor.getByRole('button', { name: 'Yellow', exact: true }).click();
  await expect(page.locator('[data-selection="true"][data-board-color="yellow"]')).toHaveCount(3);
  await page.keyboard.press('Meta+z');
  await expect(source).toHaveAttribute('data-board-color', 'red');
  await expect(target).not.toHaveAttribute('data-board-color');
  await expect(arrow).toHaveAttribute('data-board-color', 'blue');
  await page.keyboard.press('Meta+Shift+z');
  await expect(page.locator('[data-selection="true"][data-board-color="yellow"]')).toHaveCount(3);

  const sansWidth = (await source.boundingBox())!.width;
  const mono = mixedFont.getByRole('button', { name: 'Mono', exact: true });
  await mono.press('Enter');
  await expect(inspector.getByRole('button', { name: 'Mono' })).toHaveAttribute('aria-pressed', 'true');
  await expect(source).toHaveCSS('font-family', 'Menlo, monospace');
  await expect(source).toHaveCSS('font-size', '24px');
  await expect.poll(async () => (await source.boundingBox())!.width).toBeGreaterThan(sansWidth * 1.5);
  await expect(target).toHaveAttribute('data-board-font', 'mono');
  await expect(arrow).not.toHaveAttribute('data-board-font');
  await page.keyboard.press('Meta+z');
  await expect(source).toHaveAttribute('data-board-font', 'sans');
  await expect(target).not.toHaveAttribute('data-board-font');
  await page.keyboard.press('Meta+Shift+z');
  await expect(target).toHaveAttribute('data-board-font', 'mono');
  await expect.poll(async () => (await disk(file)).boxes.source.font).toBe('mono');

  await nativeAppearance(desk.app);
  await expect(source).toHaveCSS('color', 'rgb(255, 192, 52)');
  await expect(arrow).toHaveCSS('stroke', 'rgb(255, 192, 52)');
  await source.dblclick();
  await expect(inspector.getByRole('button', { name: 'Mono' })).toHaveAttribute('aria-pressed', 'true');
  await expect(desk.draft).toHaveCSS('font-family', 'Menlo, monospace');
  await expect(desk.draft).toHaveCSS('color', 'rgb(255, 192, 52)');
  await desk.draft.fill('Revised');
  await page.keyboard.press('Meta+Enter');
  await expect.poll(async () => (await disk(file)).boxes.source).toMatchObject({
    x: 100, y: 100, text: 'Revised', font: 'mono', color: 'yellow',
  });

  await page.getByRole('button', { name: 'Switch Whiteboard', exact: true }).click();
  const card = page.getByRole('option', { name: /^Styled graph, .*\/Styled graph\.whiteboard$/ });
  await expect(card).toHaveAttribute('aria-selected', 'true');
  await card.click();
  await expect(page.getByRole('dialog', { name: 'Whiteboards', exact: true })).toHaveCount(0);
  await expect(source).toHaveAttribute('data-board-color', 'yellow');
});

test('renders the compact swatch grid and Aa font row in the dark theme', async ({ desk }, info) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Picker.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: { text: { x: 100, y: 100, text: 'Picker', font: 'serif' } },
    arrows: {},
  }));
  await desk.open(file);
  await nativeAppearance(desk.app);
  await desk.box('Picker').click();

  const inspector = page.getByRole('complementary', { name: 'Selection style' });
  const palette = inspector.getByRole('group', { name: 'Color', exact: true });
  const fontRow = inspector.getByRole('group', { name: 'Font', exact: true });
  const black = palette.getByRole('button', { name: 'Black' });
  const red = palette.getByRole('button', { name: 'Red', exact: true }).locator('circle');
  const salmon = palette.getByRole('button', { name: 'Light red', exact: true }).locator('circle');
  const serif = fontRow.getByRole('button', { name: 'Serif' });
  const times = fontRow.getByRole('button', { name: 'Times New Roman' });
  await expect(inspector.getByRole('button')).toHaveCount(17);
  expect((await inspector.boundingBox())!.width).toBeCloseTo(148 * .98, 1);
  await expect(inspector).toHaveCSS('height', '153px');
  await expect(fontRow).toHaveCSS('border-top-width', '1px');
  await expect(black).toHaveAttribute('title', 'Color — Black');
  await expect(black).toHaveAttribute('aria-pressed', 'true');
  await expect(black.locator('svg')).toHaveCSS('width', '18px');
  await expect(black.locator('circle')).toHaveAttribute('r', '13');
  await expect(black.locator('circle')).toHaveCSS('fill', 'rgb(242, 242, 242)');
  await expect(red).toHaveCSS('fill', 'rgb(255, 77, 77)');
  await expect(salmon).toHaveCSS('fill', 'rgb(255, 154, 128)');
  await expect(serif).toHaveAttribute('title', 'Font — Serif');
  await expect(serif).toHaveAttribute('aria-pressed', 'true');
  await expect(serif.locator('text')).toHaveCSS('fill', 'rgb(217, 217, 217)');

  await page.mouse.move(75, 110);
  const row = await fontRow.getByRole('button').evaluateAll((buttons) => buttons.map((button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x, y, width, height, font: button.getAttribute('data-board-font') };
  }));
  expect(row.map(({ font }) => font)).toEqual(['times', 'draw', 'sans', 'serif', 'mono']);
  const columnWidth = (148 * .98 - 4) / 5;
  row.forEach(({ x, y, width, height }, i) => {
    expect(x - row[0].x).toBeCloseTo(columnWidth * i, 1);
    expect(y).toBe(row[0].y);
    expect(width).toBeCloseTo(columnWidth, 1);
    expect(height).toBe(36);
  });
  await expect(fontRow.locator('svg[aria-hidden="true"] path')).toHaveCount(3);
  await expect(times).toHaveAttribute('title', 'Font — Times New Roman');
  await expect(times.locator('svg text')).toHaveCSS('font-family', '"Times New Roman", "Whiteboard Serif", serif');
  await expect(serif.locator('svg text')).toHaveCSS('font-family', '"Whiteboard Serif", serif');

  await nativeAppearance(desk.app);
  await expect(inspector).toHaveCSS('background-color', 'rgb(32, 33, 36)');
  await expect(black.locator('circle')).toHaveCSS('fill', 'rgb(242, 242, 242)');
  await expect(red).toHaveCSS('fill', 'rgb(255, 77, 77)');
  await expect(salmon).toHaveCSS('fill', 'rgb(255, 154, 128)');
  await expect(serif.locator('text')).toHaveCSS('fill', 'rgb(217, 217, 217)');
  expect(await black.evaluate((button) => getComputedStyle(button, '::before').backgroundColor)).toBe('rgb(48, 49, 51)');
  await inspector.screenshot({ path: info.outputPath('picker-dark.png') });
  await serif.hover();
  await expect(serif).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(await serif.evaluate((button) => getComputedStyle(button, '::before').backgroundColor))
    .toBe('rgb(48, 49, 51)');

  await palette.getByRole('button', { name: 'Red', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(times).toBeFocused();
  await expect(times).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Space');
  await expect(times).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await disk(file)).boxes.text.font).toBe('times');
});

test('renders unset and times labels in Times New Roman and keeps explicit Serif distinct', async ({ desk }) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Saved fonts.whiteboard');
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: {
      legacy: { x: 100, y: 100, text: 'Legacy', font: 'times' },
      named: { x: 100, y: 200, text: 'Named', font: 'serif' },
      plain: { x: 100, y: 300, text: 'Plain' },
    },
    arrows: {},
  }));
  const original = await readFile(file, 'utf8');
  await desk.open(file);
  await expect(desk.box('Plain')).toBeVisible();
  expect(await page.evaluate(() => [...document.fonts]
    .filter(face => face.family.replace(/["']/g, '') === 'Whiteboard Serif' && face.status === 'loaded')
    .map(face => `${face.style} ${face.weight}`).sort()))
    .toEqual(['italic 400', 'italic 700', 'normal 400', 'normal 700']);
  const inspector = page.getByRole('complementary', { name: 'Selection style' });
  const fontRow = inspector.getByRole('group', { name: 'Font', exact: true });
  for (const id of ['legacy', 'named', 'plain']) {
    const label = page.locator('[data-box-id="' + id + '"]');
    const isSerif = id === 'named';
    await expect(label).toHaveCSS('font-family', isSerif ? '"Whiteboard Serif", serif' : '"Times New Roman", "Whiteboard Serif", serif');
    await expect(label).toHaveCSS('font-weight', '400');
    await expect(label).toHaveCSS('line-height', '32.4px');
    await label.click();
    expect(await fontRow.getByRole('button').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))))
      .toEqual(['Times New Roman', 'Draw', 'Sans', 'Serif', 'Mono']);
    await expect(fontRow.getByRole('button', { pressed: true })).toHaveCount(1);
    await expect(fontRow.getByRole('button', { name: isSerif ? 'Serif' : 'Times New Roman', exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  expect(await readFile(file, 'utf8')).toBe(original);
  await page.locator('[data-box-id="legacy"]').click();
  await fontRow.getByRole('button', { name: 'Sans', exact: true }).click();
  await expect.poll(async () => (await disk(file)).boxes.legacy.font).toBe('sans');
  await fontRow.getByRole('button', { name: 'Serif', exact: true }).click();
  await expect.poll(async () => (await disk(file)).boxes.legacy.font).toBe('serif');
  await expect(page.locator('[data-box-id="legacy"]')).toHaveCSS('font-family', '"Whiteboard Serif", serif');
});
