import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { disk, expect, test, type Desktop } from './desktop';
import { nativeKey } from './settings-helpers';

const nav = (d: Desktop) => d.page.locator('.air-navigator');
const selected = (d: Desktop) => nav(d).locator('.air-navigator-result[aria-selected=true]');
const position = async (d: Desktop) => Number((await nav(d).locator('.air-navigator-count').innerText()).split(' ')[0]);

async function library(d: Desktop, count: number) {
  for (let index = 0; index < count; index++) {
    await writeFile(join(d.dir, `b${String(index).padStart(3, '0')}.whiteboard`),
      JSON.stringify({ schemaVersion: 1, boxes: { a: { x: 10, y: 10, text: `Board ${index}` } }, arrows: {} }));
  }
  await d.open(join(d.dir, 'b000.whiteboard'));
  await expect(d.boxes).toHaveText('Board 0');
}

async function openSwitcher(d: Desktop, count: number) {
  await nativeKey(d, 'K');
  await expect(nav(d).locator('.air-navigator-count')).toHaveText(`1 of ${count}`);
  await expect(nav(d).getByRole('combobox')).toBeFocused();
}

async function arrow(d: Desktop, type: 'keyDown' | 'keyUp', keyCode: 'Up' | 'Down', repeat = false) {
  await d.app.evaluate(({ BrowserWindow }, event) => {
    BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({
      type: event.type, keyCode: event.keyCode, modifiers: event.repeat ? ['isautorepeat'] : [],
    });
  }, { type, keyCode, repeat });
}

async function startSpin(d: Desktop, keyCode: 'Up' | 'Down') {
  await arrow(d, 'keyDown', keyCode);
  await d.page.waitForTimeout(225);
  await arrow(d, 'keyDown', keyCode, true);
}

async function expectStoppedOnRow(d: Desktop) {
  await expect(nav(d)).toHaveAttribute('data-air-moving', 'false', { timeout: 150 });
  const stopped = await position(d);
  await d.page.waitForTimeout(300);
  expect(await position(d)).toBe(stopped);
  await expect(selected(d)).toHaveAttribute('aria-posinset', String(stopped));
  expect(await selected(d).evaluate(row => row.style.getPropertyValue('--air-emphasis'))).toBe('1');
  return stopped;
}

test('a tap moves one row and a held arrow spins until release, blur, close or a list end', async ({ desk: d }) => {
  await library(d, 120);
  await openSwitcher(d, 120);

  await arrow(d, 'keyDown', 'Down');
  await arrow(d, 'keyUp', 'Down');
  await expect(nav(d)).toHaveAttribute('data-air-moving', 'false');
  expect(await position(d)).toBe(2);

  await startSpin(d, 'Down');
  await d.page.waitForTimeout(1500);
  expect(await position(d)).toBeGreaterThan(28);
  await arrow(d, 'keyUp', 'Down');
  const released = await expectStoppedOnRow(d);
  expect(released).toBeLessThan(60);

  await startSpin(d, 'Up');
  await d.page.waitForTimeout(400);
  await d.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect(await expectStoppedOnRow(d)).toBeLessThan(released);

  await startSpin(d, 'Up');
  await expect.poll(() => position(d), { timeout: 10000 }).toBe(1);
  await arrow(d, 'keyUp', 'Up');
  await expectStoppedOnRow(d);

  await startSpin(d, 'Down');
  await expect.poll(() => position(d), { timeout: 10000 }).toBe(120);
  await arrow(d, 'keyUp', 'Down');
  await expectStoppedOnRow(d);

  await startSpin(d, 'Up');
  await d.page.keyboard.press('Escape');
  await expect(nav(d)).toHaveCount(0);
  await arrow(d, 'keyUp', 'Up');
  await openSwitcher(d, 120);
  await expect(nav(d)).toHaveAttribute('data-air-moving', 'false');
});

test('clicking away dismisses without opening while a clicked row opens', async ({ desk: d }) => {
  await library(d, 5);
  const file = join(d.dir, 'b000.whiteboard');
  const original = await disk(file);
  const row = (label: string) => nav(d).getByRole('option', { name: new RegExp(label) });

  for (const spot of ['right', 'left', 'footer'] as const) {
    await openSwitcher(d, 5);
    await arrow(d, 'keyDown', 'Down');
    await arrow(d, 'keyUp', 'Down');
    await expect(selected(d)).toHaveAttribute('aria-posinset', '2');
    const box = (await nav(d).boundingBox())!;
    const point = spot === 'right' ? { x: box.x + box.width * .9, y: box.y + box.height * .5 }
      : spot === 'left' ? { x: box.x + 5, y: box.y + box.height * .3 }
      : { x: box.x + box.width * .5, y: box.y + box.height - 8 };
    await d.page.mouse.click(point.x, point.y);
    await expect(nav(d)).toHaveCount(0);
    await expect(d.boxes).toHaveText('Board 0');
  }
  expect(await disk(file)).toEqual(original);

  await openSwitcher(d, 5);
  await row('b002').click();
  await expect(selected(d)).toHaveAttribute('aria-posinset', '3');
  await expect(nav(d)).toHaveAttribute('data-air-moving', 'false');
  await nav(d).getByRole('combobox').click();
  await nav(d).getByRole('button', { name: 'Version History' }).click();
  await expect(nav(d)).toHaveAccessibleName('Version History');
  await nav(d).getByRole('button', { name: 'Whiteboards' }).click();
  await row('b002').click();
  await expect(nav(d)).toHaveCount(0);
  await expect(d.boxes).toHaveText('Board 2');

  await d.create('Added', 180, 200);
  await expect(d.boxes).toHaveCount(2);
  await nativeKey(d, 'H', true);
  await expect(nav(d)).toHaveAccessibleName('Version History');
  await expect(nav(d).getByRole('option').first()).toBeVisible();
  const box = (await nav(d).boundingBox())!;
  await arrow(d, 'keyDown', 'Down');
  await arrow(d, 'keyUp', 'Down');
  await d.page.mouse.click(box.x + box.width * .9, box.y + box.height * .5);
  await expect(nav(d)).toHaveCount(0);
  await expect(d.boxes).toHaveCount(2);

  await nativeKey(d, 'K');
  await expect(nav(d)).toBeVisible();
  await nav(d).getByRole('button', { name: 'Whiteboards' }).click();
  await nav(d).getByRole('combobox').fill('b003');
  await nav(d).getByRole('combobox').press('Enter');
  await expect(d.boxes).toHaveCount(1);
  await expect(d.boxes).toHaveText('Board 3');
});
