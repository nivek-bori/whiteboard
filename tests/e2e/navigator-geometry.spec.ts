import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeAppearance } from './appearance-helper';
import { expect, test, type Desktop } from './desktop';

async function addBoards(desk: Desktop, labels: string[]) {
  await Promise.all(labels.map(label => writeFile(join(desk.dir, label + '.whiteboard'), JSON.stringify({
    schemaVersion: 1, boxes: { item: { x: 14, y: 14, text: label } }, arrows: {},
  }))));
  await desk.open(join(desk.dir, labels[0] + '.whiteboard'));
  await expect(desk.boxes).toHaveText(labels[0]);
  await desk.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, desk.dir);
  await desk.menu('Add Folder');
}

async function resize(desk: Desktop, width: number, height: number) {
  await desk.app.evaluate(({ BrowserWindow }, { width, height }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(width, height);
  }, { width, height });
  await expect.poll(() => desk.page.evaluate(() => innerWidth)).toBe(width);
}

test('modifier-scroll including horizontal Shift-wheel moves the file wheel', async ({ desk }) => {
  const { page } = desk;
  await addBoards(desk, ['Alpha', 'Beta', 'Gamma']);
  await page.getByRole('button', { name: 'Switch Whiteboard', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  const search = menu.getByRole('combobox');
  const mode = menu.getByRole('button', { name: 'Whiteboards', exact: true });
  await expect(menu.getByRole('option', { selected: true })).toHaveAccessibleName(/Alpha\.whiteboard/);
  await page.clock.install();
  for (const wheel of [{ deltaY: 100, shiftKey: true }, { deltaX: 100, deltaY: 0, shiftKey: true },
    { deltaY: 100, ctrlKey: true }, { deltaY: 100, metaKey: true }, { deltaY: 100, altKey: true }]) {
    await mode.press('Home');
    await page.clock.runFor(2500);
    await expect(menu.getByRole('option', { selected: true })).toHaveAccessibleName(/Alpha\.whiteboard/);
    await menu.dispatchEvent('wheel', { ...wheel, bubbles: true, cancelable: true });
    await page.clock.runFor(1000);
    await expect(menu.getByRole('option', { selected: true })).toHaveAccessibleName(/Beta\.whiteboard/);
    await expect(search).toHaveAttribute('aria-activedescendant', (await menu.getByRole('option', { selected: true }).getAttribute('id'))!);
  }
});

test('wheel lag follows fractional input through reversal and resize', async ({ desk }) => {
  const { page } = desk;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await addBoards(desk, ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']);
  await resize(desk, 900, 700);
  await page.getByRole('button', { name: 'Switch Whiteboard', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  const search = menu.getByRole('combobox');
  const selected = menu.getByRole('option', { selected: true });
  const beta = menu.getByRole('option', { name: /Beta\.whiteboard/ });
  await expect(selected).toHaveAccessibleName(/Alpha\.whiteboard/);
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  const y = () => beta.evaluate(row => parseFloat(row.style.getPropertyValue('--air-y')));
  const scroll = (deltaY: number) => menu.dispatchEvent('wheel', { deltaY, bubbles: true, cancelable: true });

  const before = await y();
  await scroll(90);
  await page.clock.runFor(16);
  const first = await y();
  expect(first).toBeLessThan(before);
  await expect(selected).toHaveAccessibleName(/Alpha\.whiteboard/);

  await page.clock.runFor(96);
  const advancing = await y();
  expect(advancing).toBeLessThan(first);
  await expect(selected).toHaveAccessibleName(/Beta\.whiteboard/);
  await expect(menu).toHaveAttribute('data-air-moving', 'true');
  await scroll(-40);
  await page.clock.runFor(48);
  expect(await y()).toBeGreaterThan(advancing);
  await expect(selected).toHaveAccessibleName(/Alpha\.whiteboard/);

  await page.clock.runFor(400);
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
  expect(await y()).toBeLessThan(before);
  await expect(selected).toHaveAccessibleName(/Alpha\.whiteboard/);

  await resize(desk, 580, 282);
  await page.clock.runFor(16);
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
  await expect(selected).toHaveAccessibleName(/Alpha\.whiteboard/);
  await expect(search).toHaveAttribute('aria-activedescendant', (await selected.getAttribute('id'))!);
});

test('the navigator opens quickly and repeated keys settle on the intended board', async ({ desk }, info) => {
  const { page } = desk;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await addBoards(desk, Array.from({ length: 12 }, (_, index) => `Board ${index + 1}`));
  await resize(desk, 900, 700);
  const switcher = page.getByRole('button', { name: 'Switch Whiteboard' });
  await switcher.evaluate(button => {
    button.addEventListener('click', () => {
      performance.mark('air-open');
      function sample() {
        const root = document.querySelector('.air-navigator');
        if (root && Number(getComputedStyle(root).opacity) >= .99 && !performance.getEntriesByName('air-visible').length) {
          performance.mark('air-visible');
        }
        if (root?.querySelector('[role=option][aria-setsize="12"]') && !performance.getEntriesByName('air-catalog').length) {
          performance.mark('air-catalog');
        }
        if (!performance.getEntriesByName('air-visible').length || !performance.getEntriesByName('air-catalog').length) {
          requestAnimationFrame(sample);
        }
      }
      requestAnimationFrame(sample);
    }, { once: true });
  });
  await switcher.click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  const search = menu.getByRole('combobox');
  const selected = menu.getByRole('option', { selected: true });
  await expect(search).toBeFocused();
  await expect(menu).toHaveCSS('transition-duration', '0.06s');
  await expect(selected).toHaveAttribute('aria-setsize', '12');
  await expect(menu).toHaveCSS('opacity', '1');
  await menu.evaluate(root => {
    root.addEventListener('keydown', event => {
      if ((event as KeyboardEvent).key !== 'ArrowDown') return;
      performance.mark('air-arrow');
      if ((event as KeyboardEvent).repeat) performance.mark('air-repeat');
    }, true);
    new MutationObserver(() => {
      if (root.getAttribute('data-air-moving') === 'false') performance.mark('air-settled');
    }).observe(root, { attributes: true, attributeFilter: ['data-air-moving'] });
  });
  const timings = () => page.evaluate(() => {
    const time = (name: string) => performance.getEntriesByName(`air-${name}`).at(-1)?.startTime ?? -1;
    return {
      open: time('visible') - time('open'), catalog: time('catalog') - time('open'),
      settle: time('settled') - time('arrow'), repeats: performance.getEntriesByName('air-repeat').length,
    };
  });

  await page.keyboard.press('ArrowDown');
  await expect(selected).toHaveAccessibleName(/Board 2\.whiteboard/);
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
  const single = await timings();
  expect(single.open).toBeGreaterThan(0);
  expect(single.catalog).toBeGreaterThan(0);
  expect(single.settle).toBeGreaterThan(640);
  expect(single.settle).toBeLessThan(1050);

  for (let keydown = 0; keydown < 4; keydown++) await page.keyboard.down('ArrowDown');
  await page.keyboard.up('ArrowDown');
  await expect(selected).toHaveAccessibleName(/Board 3\.whiteboard/);
  for (let press = 0; press < 3; press++) await page.keyboard.press('ArrowDown');
  await expect(selected).toHaveAccessibleName(/Board 6\.whiteboard/);
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
  await expect(search).toHaveAttribute('aria-activedescendant', (await selected.getAttribute('id'))!);
  const repeat = await timings();
  expect(repeat.repeats).toBe(3);
  expect(repeat.settle).toBeGreaterThan(0);
  expect(repeat.settle).toBeLessThan(2350);
  await info.attach('navigator-timings', { body: JSON.stringify({ single, repeat }), contentType: 'application/json' });

  await search.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(desk.boxes).toHaveText('Board 6');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await switcher.click();
  await expect(menu).toHaveCSS('transition-duration', '0s');
  await expect(selected).toHaveAccessibleName(/Board 6\.whiteboard/);
  const mode = menu.getByRole('button', { name: 'Whiteboards', exact: true });
  await mode.press('End');
  await expect(selected).toHaveAccessibleName(/Board 12\.whiteboard/);
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
  await mode.press('Home');
  await expect(selected).toHaveAccessibleName(/Board 6\.whiteboard/);
  await search.fill('Board 1.whiteboard');
  await search.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(desk.boxes).toHaveText('Board 1');
});

test('a second arrow press carries the speed of the moving file wheel', async ({ desk }, info) => {
  const { page } = desk;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await addBoards(desk, ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']);
  await resize(desk, 900, 700);
  await page.getByRole('button', { name: 'Switch Whiteboard', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  const selected = menu.getByRole('option', { selected: true });
  const beta = menu.getByRole('option', { name: /Beta\.whiteboard/ });
  await expect(selected).toHaveAccessibleName(/Alpha\.whiteboard/);
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  const heights: number[] = [];
  const advance = async (frames: number) => {
    for (let frame = 0; frame < frames; frame++) {
      await page.clock.runFor(16);
      heights.push(await beta.evaluate(row => parseFloat(row.style.getPropertyValue('--air-y'))));
    }
  };

  await page.keyboard.press('ArrowDown');
  await advance(20);
  await page.keyboard.press('ArrowDown');
  await advance(70);
  await info.attach('beta-heights', { body: JSON.stringify(heights), contentType: 'application/json' });
  const speed = heights.slice(1).map((height, index) => heights[index] - height);
  expect(Math.min(...speed.slice(19, 30))).toBeGreaterThan(speed[18] * .8);
  expect(Math.min(...speed)).toBeGreaterThanOrEqual(-.01);
  await expect(selected).toHaveAccessibleName(/Delta\.whiteboard/);
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
});

test('the narrow navigator keeps indices readable and aligns the empty message with its arc', async ({ desk }, info) => {
  const { page } = desk;
  await addBoards(desk, Array.from({ length: 12 }, (_, index) => `Board ${index + 1}`));
  await resize(desk, 580, 282);
  await nativeAppearance(desk.app);
  await page.getByRole('button', { name: 'Switch Whiteboard' }).click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  const rows = menu.getByRole('option');
  await expect(rows.first()).toBeVisible();
  const search = menu.getByRole('combobox');
  await search.press('PageDown');
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
  const track = menu.locator('.air-navigator-track path');
  const radius = Number((await track.getAttribute('d'))!.split(' ')[4]);
  expect(radius).toBeCloseTo(63.98 * .92, 4);
  const points = await track.evaluate((path: SVGPathElement) => {
    const bounds = path.ownerSVGElement!.getBoundingClientRect();
    const length = path.getTotalLength();
    const center = path.getPointAtLength(length / 2);
    return {
      x1: bounds.x + path.getPointAtLength(0).x,
      x2: bounds.x + path.getPointAtLength(length).x,
      middle: bounds.y + center.y,
      right: bounds.x + center.x,
    };
  });
  expect(points.x1).toBeCloseTo(0, 2);
  expect(points.x2).toBeCloseTo(0, 2);
  const selectedDot = (await menu.locator('[aria-selected=true] .air-navigator-dot').boundingBox())!;
  expect(selectedDot.x + selectedDot.width / 2).toBeCloseTo(points.right, 0);
  expect(selectedDot.y + selectedDot.height / 2).toBeCloseTo(points.middle, 0);
  await expect(menu.locator('[aria-selected=true] .air-navigator-name')).toHaveCSS('color', 'rgb(242, 242, 242)');
  await expect(menu.locator('[aria-selected=false] .air-navigator-name').first()).toHaveCSS('color', 'rgb(133, 133, 139)');
  const visibleIndices = await rows.locator('.air-navigator-number').evaluateAll(indices => indices.map(index => {
    const { left, right } = index.getBoundingClientRect();
    return { left, right, number: index.textContent };
  }));
  for (const index of visibleIndices) {
    expect(index.left).toBeGreaterThan(12);
    expect(index.right).toBeLessThan(580);
    expect(index.number).toMatch(/^\d{2}$/);
  }
  await page.screenshot({ path: info.outputPath('narrow-navigator.png') });
  await search.fill('Board 12');
  await expect(rows).toHaveCount(1);
  const title = (await rows.locator('.air-navigator-name').boundingBox())!;
  await search.fill('no boards have this name');
  const empty = menu.getByText('No matching whiteboards');
  await expect(empty).toBeVisible();
  const message = (await empty.boundingBox())!;
  expect(message.x).toBeCloseTo(title.x, 1);
  expect(message.y + message.height / 2).toBeCloseTo(points.middle, 1);
  await expect(menu.getByRole('button', { name: 'Open', exact: true })).toBeDisabled();
  await search.press('Enter');
  await expect(empty).toBeVisible();
  await page.mouse.click(535, 145);
  await expect(menu).toHaveCount(0);
  await expect(desk.boxes).toHaveText('Board 1');
});

test('window actions stay in place and a click away dismisses without opening', async ({ desk }, info) => {
  const { page } = desk;
  await addBoards(desk, ['Amber', 'Birch', 'Cedar']);
  await resize(desk, 780, 600);
  await nativeAppearance(desk.app);
  const actions = page.getByRole('group', { name: 'Whiteboard actions' });
  const switcher = actions.getByRole('button', { name: 'Switch Whiteboard' });
  const settingsButton = actions.getByRole('button', { name: 'Settings' });
  const bounds = () => Promise.all([switcher, settingsButton].map(button => button.boundingBox()));
  const before = await bounds();
  await expect(actions.getByRole('button')).toHaveCount(2);
  await switcher.click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  const search = menu.getByRole('combobox');
  await expect(search).toBeFocused();
  await expect(switcher).toHaveAttribute('aria-expanded', 'true');
  await expect(settingsButton).toBeEnabled();
  expect(await bounds()).toEqual(before);
  await expect(actions).toHaveCSS('box-shadow', 'none');
  await expect(actions).toHaveCSS('background-color', 'rgb(0, 0, 0)');

  await settingsButton.click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(search).toBeVisible();
  await search.press('ArrowDown');
  await expect(menu.getByRole('option', { name: /Birch\.whiteboard/ })).toHaveAttribute('aria-selected', 'true');
  await expect(menu).toHaveAttribute('data-air-moving', 'false');
  await expect(menu.locator('[aria-selected=true] .air-navigator-name')).toHaveCSS('color', 'rgb(242, 242, 242)');
  await expect(menu.locator('[aria-selected=false] .air-navigator-name').first()).toHaveCSS('color', 'rgb(133, 133, 139)');
  await page.screenshot({ path: info.outputPath('moderate-navigator.png') });
  await page.mouse.click(40, 320);
  await expect(menu).toHaveCount(0);
  await switcher.click();
  await search.press('ArrowDown');
  await page.mouse.click(560, 320);
  await expect(menu).toHaveCount(0);
  await expect(desk.boxes).toHaveText('Amber');
  await expect(actions.getByRole('button')).toHaveCount(2);
  expect(await bounds()).toEqual(before);
});

test('the arc keeps its curvature across window widths and the backdrop fades out after the rows', async ({ desk }, info) => {
  const { page } = desk;
  await addBoards(desk, Array.from({ length: 9 }, (_, index) => `Curve ${index + 1}`));
  await nativeAppearance(desk.app);
  const radii: number[] = [];
  for (const width of [580, 900, 1300]) {
    await resize(desk, width, 800);
    await page.getByRole('button', { name: 'Switch Whiteboard' }).click();
    const menu = page.getByRole('dialog', { name: 'Whiteboards' });
    await expect(menu.getByRole('option').first()).toBeVisible();
    await expect(menu).toHaveAttribute('data-air-moving', 'false');
    const geometry = await menu.evaluate((root: HTMLElement) => {
      const radius = Number(root.querySelector('.air-navigator-track path')!.getAttribute('d')!.split(' ')[4]);
      const confirmFrom = parseFloat(root.style.getPropertyValue('--air-confirm-from'));
      const fade = parseFloat(root.style.getPropertyValue('--air-fade'));
      const image = getComputedStyle(root.querySelector('.air-navigator-backdrop')!).backgroundImage;
      const rows = [...root.querySelectorAll('.air-navigator-result')].map(row => row.getBoundingClientRect().right);
      return { radius, confirmFrom, fade, image, tools: root.querySelector('.air-navigator-tools')!.getBoundingClientRect().width, rows };
    });
    radii.push(geometry.radius);
    expect(geometry.fade).toBeCloseTo(geometry.tools / 2, 1);
    expect(geometry.image).toContain('linear-gradient');
    expect(Number(/rgba\(15, 15, 17, 0\.96\) (-?[\d.]+)px/.exec(geometry.image)?.[1])).toBeCloseTo(geometry.confirmFrom, 0);
    expect(geometry.image).toContain('rgba(15, 15, 17, 0)');
    expect(Number(/rgba\(15, 15, 17, 0\) (-?[\d.]+)px/.exec(geometry.image)?.[1])).toBeCloseTo(geometry.confirmFrom + geometry.fade, 0);
    for (const right of geometry.rows) expect(right).toBeLessThanOrEqual(geometry.confirmFrom + .5);
    await page.screenshot({ path: info.outputPath(`curvature-${width}.png`) });
    await menu.getByRole('combobox').press('Escape');
    await expect(menu).toHaveCount(0);
  }
  expect(Math.max(...radii) / Math.min(...radii)).toBeLessThanOrEqual(1.15);
});

test('the dark backdrop fades to transparent from the end of the row column', async ({ desk }) => {
  const { page } = desk;
  await addBoards(desk, ['Amber', 'Birch', 'Cedar']);
  await resize(desk, 1000, 700);
  await nativeAppearance(desk.app);
  await page.getByRole('button', { name: 'Switch Whiteboard' }).click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  await expect(menu.getByRole('option').first()).toBeVisible();
  const image = await menu.locator('.air-navigator-backdrop').evaluate(backdrop => getComputedStyle(backdrop).backgroundImage);
  expect(image).toContain('rgba(15, 15, 17, 0.96)');
  expect(image).toContain('rgba(15, 15, 17, 0)');
});

test('wheel frames keep hit-testing and selection aligned through catalog refresh', async ({ desk }) => {
  const { page } = desk;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await addBoards(desk, Array.from({ length: 12 }, (_, index) => `Board ${index + 1}`));
  await resize(desk, 900, 700);
  await page.getByRole('button', { name: 'Switch Whiteboard' }).click();
  const menu = page.getByRole('dialog', { name: 'Whiteboards' });
  await expect(menu.getByRole('option').first()).toHaveAttribute('aria-setsize', '12');
  await writeFile(join(desk.dir, 'Zulu.whiteboard'), JSON.stringify({
    schemaVersion: 1, boxes: { item: { x: 14, y: 14, text: 'Zulu' } }, arrows: {},
  }));

  const samples = await menu.evaluate(root => new Promise<{
    moving: boolean; stopped: boolean; fractional: boolean; preserved: boolean; problems: string[];
  }>(resolve => {
    const input = root.querySelector('input')!;
    const retained = root.querySelector('[data-air-result="3"]');
    const problems = new Set<string>();
    let frames = 0;
    let moving = false;
    let fractional = false;
    let preserved = !!retained;
    root.dispatchEvent(new WheelEvent('wheel', { deltaY: 375, bubbles: true, cancelable: true }));

    function sample() {
      frames++;
      const inMotion = root.getAttribute('data-air-moving') === 'true';
      moving ||= inMotion;
      if (frames <= 6) window.dispatchEvent(new Event('focus'));
      const rows = [...root.querySelectorAll<HTMLButtonElement>('[role=option]')];
      const selected = rows.filter(row => row.getAttribute('aria-selected') === 'true');
      if (selected.length !== 1 || input.getAttribute('aria-activedescendant') !== selected[0]?.id) {
        problems.add('The active descendant does not match the selected row');
      }
      if (rows.length > 7) problems.add('More than seven rows mounted');
      for (const row of rows) {
        const opacity = parseFloat(row.style.opacity);
        const x = parseFloat(row.style.getPropertyValue('--air-x'));
        const y = parseFloat(row.style.getPropertyValue('--air-y'));
        if (![opacity, x, y].every(Number.isFinite)) problems.add('Mounted row is missing geometry');
        if (getComputedStyle(row).pointerEvents !== (opacity > .3 ? 'auto' : 'none')) {
          problems.add('Pointer events do not match opacity');
        }
        fractional ||= opacity > 0 && opacity < 1;
      }
      preserved &&= retained === root.querySelector('[data-air-result="3"]');
      if ((moving && !inMotion) || frames >= 300) {
        resolve({ moving, stopped: !inMotion, fractional, preserved, problems: [...problems] });
      } else requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  }));
  expect(samples).toEqual({ moving: true, stopped: true, fractional: true, preserved: true, problems: [] });

  const selected = menu.getByRole('option', { selected: true });
  await expect(selected).toHaveAccessibleName(/Board 2\.whiteboard/);
  await expect(selected).toHaveAttribute('aria-setsize', '13');
  await selected.click();
  await expect(menu).toHaveCount(0);
  await expect(desk.boxes).toHaveText('Board 2');
});
