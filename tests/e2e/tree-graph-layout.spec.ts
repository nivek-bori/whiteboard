import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { _electron as electron, type ElectronApplication, type Locator } from 'playwright';
import type { LayoutMetrics } from '../../src/renderer/editor/layout-metrics';
import type { ActiveBoard } from '../../src/shared/board';
import { firstPane, splitPane } from '../../src/shared/pane-layout';
import type { WorkspaceSession } from '../../src/shared/workspace-session';
import { binary, Desktop, disk, drag, interior } from './desktop';
import { setEditorRange } from './text-editor-helpers';

test.skip(process.env.WHITEBOARD_LAYOUT_E2E !== '1', 'Requires the isolated managed layout build');

const child: ActiveBoard = {
  schemaVersion: 2,
  boxes: { inner: { text: 'Inner', x: 50, y: 60, width: 90 } },
  arrows: {},
};
const board: ActiveBoard = {
  schemaVersion: 2,
  boxes: {
    a: { x: 55, y: 60, width: 100, text: 'Source', subboard: child },
    b: { x: 195, y: 60, width: 90, text: 'Target' },
    note: { x: 55, y: 155, text: 'Loose note' },
  },
  arrows: { edge: { from: 'a', to: 'b' } },
  trees: { group: { layout: 'tree', members: ['a', 'b'], x: 0, y: 0, order: { roots: ['a'], children: { a: ['b'] } } } },
};

async function point(box: Locator) {
  return box.evaluate((element: HTMLElement) => ({ x: parseFloat(element.style.left), y: parseFloat(element.style.top) }));
}

async function size(box: Locator) {
  return box.evaluate((element: HTMLElement) => ({ w: parseFloat(element.style.width), h: parseFloat(element.style.height) }));
}

async function close(app: ElectronApplication, crash = false) {
  const closed = app.waitForEvent('close');
  await app.evaluate(({ app }, crash) => { setImmediate(() => crash ? app.exit() : app.quit()); }, crash);
  await closed;
}

async function workspace(initial = board, split = true) {
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-managed-layout-'));
  const profile = join(dir, 'profile');
  await mkdir(profile);
  const file = join(dir, 'Managed.whiteboard');
  await writeFile(file, JSON.stringify(initial));
  const document = 'board';
  const root = split ? splitPane(splitPane(firstPane, 'main', 'duplicate', 'right')!, 'main', 'sub', 'bottom')! : firstPane;
  const seed: WorkspaceSession = {
    version: 1,
    documents: [{ id: document, path: await realpath(file), boardFormat: 2 }],
    layout: { root, active: 'main', panes: [
      { id: 'main', kind: 'board', document, camera: { x: 12, y: 12, scale: 1 } },
      ...(split ? [
        { id: 'duplicate', kind: 'board' as const, document, camera: { x: 48, y: 32, scale: .8 } },
        { id: 'sub', kind: 'subwindow' as const, document, owner: 'a', ownerPath: ['a'], source: 'main', camera: { x: 12, y: 12, scale: 1 } },
      ] : []),
    ] },
  };
  await writeFile(join(profile, 'last-workspace.json'), JSON.stringify(seed));
  return { dir, file, async launch() {
    const app = await electron.launch({ executablePath: binary, args: [
      '--user-data-dir=' + profile, '--tree-graph-v2', '--tree-graph-layout',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    ] });
    return new Desktop(app, await app.firstWindow(), dir);
  } };
}

for (const count of [40, 300]) test(`a ${count}-node measured Tree follows its root, saves and reopens asleep`, async ({}, info) => {
  const ids = Array.from({ length: count }, (_, i) => 'n' + String(i).padStart(3, '0'));
  const scene: ActiveBoard = { schemaVersion: 2,
    boxes: Object.fromEntries(ids.map((id, i) => [id, { x: 100, y: 80 + i * 90, width: 48, text: id }])),
    arrows: Object.fromEntries(ids.slice(1).map((to, i) => ['e' + i, { from: ids[i], to }])),
    trees: { group: { layout: 'tree', x: 0, y: 0, members: ids,
      order: { roots: [ids[0]], children: Object.fromEntries(ids.slice(1).map((to, i) => [ids[i], [to]])) } } },
  };
  const fixture = await workspace(scene, false);
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const root = desk.page.locator('[data-box-id="n000"]');
    await expect(root).toBeVisible();
    const height = await root.evaluate(el => el.getBoundingClientRect().height /
      new DOMMatrix(getComputedStyle(document.querySelector('.wb-world')!).transform).a);
    expect(height).toBeGreaterThan(0);
    await close(desk.app);
    desk = undefined;
    ids.forEach((id, i) => { scene.boxes[id].y = 80 + i * (height + 58); });
    await writeFile(fixture.file, JSON.stringify(scene));
    desk = await fixture.launch();
    const { page } = desk;
    await expect(page.locator('[data-box-id="n000"]')).toBeVisible();
    await page.evaluate(() => { (window as any).__whiteboardMeasureLayout = true; });
    const start = await interior(page.locator('[data-box-id="n000"]'));
    await page.keyboard.down('Meta');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 24, start.y + 12, { steps: 12 });
    await page.mouse.up();
    await page.keyboard.up('Meta');
    await expect.poll(async () => {
      const saved = await disk(fixture.file);
      return Math.max(...ids.map(id => Math.hypot(saved.boxes[id].x - scene.boxes[id].x - 24,
        saved.boxes[id].y - scene.boxes[id].y - 12)));
    }).toBeLessThan(.1);
    await page.evaluate(async () => { await new Promise(resolve => setTimeout(resolve, 600)); });
    const beforeIdle = await page.evaluate(() => (window as any).__whiteboardLayoutMetrics?.written ?? 0);
    await page.evaluate(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
    const afterIdle = await page.evaluate(() => (window as any).__whiteboardLayoutMetrics?.written ?? 0);
    expect(afterIdle).toBe(beforeIdle);
    const settled = await disk(fixture.file);
    expect(settled.arrows).toEqual(scene.arrows);
    expect(settled.trees).toEqual(scene.trees);
    await close(desk.app);
    desk = await fixture.launch();
    await expect(desk.page.locator('[data-box-id="n000"]')).toBeVisible();
    expect((await desk.page.evaluate(() => window.boards.start())).board).toEqual(settled);
    expect(await disk(fixture.file)).toEqual(settled);
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});

test('duplicate panes share held drag and resize bounds, cancel together, and Save commits once while held', async ({}, info) => {
  const fixture = await workspace();
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const { page } = desk;
    const box = (pane: string, id: string) => page.locator(`[data-pane-id="${pane}"] [data-box-id="${id}"]`);
    const main = box('main', 'a'), duplicate = box('duplicate', 'a');
    await expect(main).toBeVisible();
    await expect(duplicate).toBeVisible();
    const state = await page.evaluate(() => window.boards.start());
    expect(state.managedLayout).toBe(true);
    const start = await interior(main);
    const expected = { x: board.boxes.a.x + 82, y: board.boxes.a.y + 52 };
    async function hold() {
      await page.keyboard.down('Meta');
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 82, start.y + 52, { steps: 4 });
      await expect.poll(() => point(main)).toEqual(expected);
      await expect.poll(() => point(duplicate)).toEqual(expected);
    }
    await hold();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.keyboard.up('Meta');
    await expect.poll(() => point(main)).toEqual({ x: 55, y: 60 });
    await expect.poll(() => point(duplicate)).toEqual({ x: 55, y: 60 });
    expect(await disk(fixture.file)).toEqual(board);

    const note = box('main', 'note'), duplicateNote = box('duplicate', 'note');
    await note.click();
    const defaultSize = await size(note);
    const handle = page.locator('[data-pane-id="main"] [data-resize-handle="right"]');
    const resizeStart = await interior(handle, .5, .5);
    await page.keyboard.down('Meta');
    await page.mouse.move(resizeStart.x, resizeStart.y);
    await page.mouse.down();
    await page.mouse.move(resizeStart.x + 40 - defaultSize.w, resizeStart.y, { steps: 4 });
    await expect.poll(async () => (await size(note)).w).toBeCloseTo(40, 0);
    await expect.poll(async () => (await size(note)).h).toBeGreaterThan(defaultSize.h);
    await expect.poll(() => size(duplicateNote)).toEqual(await size(note));
    await expect(duplicateNote).toHaveClass(/wb-text-fixed/);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.keyboard.up('Meta');
    await expect.poll(() => size(note)).toEqual(defaultSize);
    await expect.poll(() => size(duplicateNote)).toEqual(defaultSize);
    await expect(duplicateNote).not.toHaveClass(/wb-text-fixed/);
    expect((await disk(fixture.file)).boxes.note.width).toBeUndefined();

    await hold();
    await desk.menu('Save');
    await expect.poll(async () => (await page.evaluate(() => window.boards.start())).generation).toBeGreaterThan(state.generation);
    await expect.poll(async () => (await disk(fixture.file)).boxes.a).toMatchObject(expected);
    await page.mouse.up();
    await page.keyboard.up('Meta');
    expect(await page.evaluate(async ({ token }) => window.boardHistory.step(token, 'undo'), state)).toBe(true);
    await expect.poll(() => point(main)).toEqual({ x: 55, y: 60 });
    await expect.poll(() => point(duplicate)).toEqual({ x: 55, y: 60 });
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});

test('neighbor motion preserves the rich editor during IME and native Undo, and nested Undo is scoped', async ({}, info) => {
  const fixture = await workspace();
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const { page, draft } = desk;
    const main = page.locator('[data-pane-id="main"]');
    const source = main.locator('[data-box-id="a"]');
    const neighbor = main.locator('[data-box-id="note"]');
    await expect(source).toBeVisible();
    const original = await point(neighbor);
    await source.dblclick();
    await expect(draft).toBeFocused();
    const editor = await draft.elementHandle();
    if (!editor) throw new Error('The board did not create a rich editor');
    await setEditorRange(draft, 6, 6);
    const added = ' extra words'.repeat(8);
    await page.keyboard.insertText(added);
    const text = 'Source' + added;
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.text).toBe(text);
    await expect.poll(() => point(neighbor)).not.toEqual(original);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 });
    expect((await disk(fixture.file)).boxes.a.text).toBe(text);
    await cdp.send('Input.insertText', { text: '日本' });
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.text).toBe(text + '日本');
    await draft.press('Meta+z');
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.text).toBe(text);
    expect(await editor.evaluate(node => node.isConnected && document.activeElement === node)).toBe(true);
    await draft.press('Meta+Enter');
    await expect(draft).toHaveCount(0);

    const nested = page.locator('[data-pane-id="sub"] [data-box-id="inner"]');
    await nested.dblclick();
    await setEditorRange(draft, 5, 5);
    await page.keyboard.insertText(' edit');
    await draft.press('Meta+Enter');
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.subboard?.boxes.inner.text).toBe('Inner edit');
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await disk(fixture.file)).boxes.a.subboard?.boxes.inner.text).toBe('Inner');
    expect((await disk(fixture.file)).boxes.a.text).toBe(text);
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});

test('release reaches disk and reopens at its accepted pose without animation frames', async ({}, info) => {
  const fixture = await workspace();
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const { page } = desk;
    const main = page.locator('[data-pane-id="main"] [data-box-id="a"]');
    await expect(main).toBeVisible();
    await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
    const start = await interior(main);
    const expected = { x: 55 + 77, y: 60 + 35 };
    await page.keyboard.down('Meta');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 77, start.y + 35, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Meta');
    await expect.poll(async () => (await disk(fixture.file)).boxes.a).toMatchObject(expected);
    await close(desk.app, true);
    desk = await fixture.launch();
    const reopened = desk.page.locator('[data-pane-id="main"] [data-box-id="a"]');
    await expect.poll(() => point(reopened)).toEqual(expected);
    const durable = await disk(fixture.file);
    expect(await desk.page.evaluate(async () => (await window.boards.start()).board)).toEqual(durable);
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});

test('G cycles modes, None preserves manual drags across reopen, and the context menu checks the current mode', async ({}, info) => {
  const initial: ActiveBoard = { ...board, trees: { group: {
    members: ['a', 'b'], layout: 'graph', x: 0, y: 0,
  } } };
  const fixture = await workspace(initial, false);
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const { page } = desk;
    const a = page.locator('[data-box-id="a"]');
    const b = page.locator('[data-box-id="b"]');
    const mode = page.getByRole('button', { name: 'Cycle layout mode' });
    const current = async () => (await page.evaluate(() => window.boards.start())).board;
    await a.click();
    await expect(mode).toBeDisabled();
    await page.keyboard.press('g');
    expect((await current()).trees!.group.layout).toBe('graph');
    await b.click({ modifiers: ['Shift'] });
    await expect(mode).toHaveText('Graph');
    await page.keyboard.press('g');
    await expect(mode).toHaveText('Tree');
    await mode.click();
    await expect(mode).toHaveText('None');
    await a.click({ button: 'right' });
    await expect(page.getByRole('menuitemradio', { name: 'None', exact: true })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemradio', { name: 'Graph', exact: true })).toHaveAttribute('aria-checked', 'false');
    await page.screenshot({ path: info.outputPath('manual-mode-menu.png') });
    await page.keyboard.press('End');
    await expect(page.getByRole('menuitemradio', { name: 'None', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await desk.menu('Save');
    await expect.poll(async () => (await disk(fixture.file)).trees!.group.layout).toBe('none');
    const before = await point(a);
    const other = await point(b);
    await a.click();
    const start = await interior(a);
    await page.keyboard.down('Meta');
    await drag(page, start, { x: start.x + 95, y: start.y + 75 });
    await page.keyboard.up('Meta');
    const dropError = (position: { x: number; y: number }) => Math.hypot(position.x - before.x - 95, position.y - before.y - 75);
    await expect.poll(async () => dropError(await point(a))).toBeLessThan(.001);
    await expect.poll(async () => {
      const saved = await disk(fixture.file);
      return dropError(saved.boxes.a);
    }).toBeLessThan(.001);
    expect(await point(b)).toEqual(other);
    await page.keyboard.press('t');
    await expect(page.getByRole('button', { name: 'Text', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('v');
    await a.dblclick();
    await expect(desk.draft).toBeVisible();
    await desk.draft.fill('Letter ');
    await page.keyboard.press('g');
    await expect(desk.draft).toHaveText('Letter g');
    expect((await current()).trees!.group.layout).toBe('none');
    await page.keyboard.press('Meta+Enter');
    await desk.menu('Save');
    const saved = await disk(fixture.file);
    await close(desk.app);
    desk = await fixture.launch();
    await expect(desk.page.locator('[data-box-id="a"]')).toHaveText('Letter g');
    expect(await disk(fixture.file)).toEqual(saved);
    expect(dropError(await point(desk.page.locator('[data-box-id="a"]')))).toBeLessThan(.001);
    await desk.page.locator('[data-box-id="a"]').click();
    await desk.page.locator('[data-box-id="b"]').click({ modifiers: ['Shift'] });
    await expect(desk.page.getByRole('button', { name: 'Cycle layout mode' })).toHaveText('None');
    await desk.page.keyboard.press('g');
    await expect(desk.page.getByRole('button', { name: 'Cycle layout mode' })).toHaveText('Graph');
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});

test('mode controls switch only complete selections as one action and highlight an actual rejected cycle', async ({}, info) => {
  const initial: ActiveBoard = {
    ...board,
    boxes: { ...board.boxes,
      c: { x: 55, y: 250, text: 'Third' },
      d: { x: 195, y: 240, text: 'Fourth' },
      e: { x: 140, y: 335, text: 'Fifth' },
    },
    arrows: { ...board.arrows, cd: { from: 'c', to: 'd' }, de: { from: 'd', to: 'e' } },
    trees: { ...board.trees, other: {
      layout: 'tree', members: ['c', 'd', 'e'], x: 0, y: 0,
      order: { roots: ['c'], children: { c: ['d'], d: ['e'] } },
    } },
  };
  const fixture = await workspace(initial, false);
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const { page } = desk;
    const box = (id: string) => page.locator(`[data-box-id="${id}"]`);
    const selected = page.locator('[data-box-id][data-selection="true"]');
    const mode = page.getByRole('button', { name: 'Cycle layout mode' });
    async function chooseMode(name: string) {
      await box('a').click({ button: 'right' });
      await page.getByRole('menuitemradio', { name, exact: true }).click();
    }
    const world = page.locator('.wb-world');
    const camera = () => world.evaluate(element => getComputedStyle(element).transform);
    async function select(ids: string[]) {
      for (const [index, id] of ids.entries()) await box(id).click({ modifiers: index ? ['Shift'] : [] });
    }
    await select(['a', 'b', 'c']);
    await expect(mode).toBeDisabled();
    await box('d').click({ modifiers: ['Shift'] });
    await box('e').click({ modifiers: ['Shift'] });
    await expect(mode).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Local graph', exact: true })).toBeVisible();
    const before = await camera();
    const current = () => page.evaluate(() => window.boards.start());
    const untouched = await current();
    await chooseMode('Tree');
    expect((await current()).generation).toBe(untouched.generation);
    await chooseMode('Graph');
    await expect(mode).toHaveText('Graph');
    await expect(selected).toHaveCount(5);
    expect(await camera()).toBe(before);
    await desk.menu('Save');
    const modes = async () => Object.values((await disk(fixture.file)).trees ?? {}).map(group => group.layout);
    await expect.poll(modes).toEqual(['graph', 'graph']);
    const history = (direction: 'undo' | 'redo') => page.evaluate(async direction => {
      return window.boardHistory.step((await window.boards.start()).token, direction);
    }, direction);
    expect(await history('undo')).toBe(true);
    await expect.poll(modes).toEqual(['tree', 'tree']);

    await page.keyboard.press('a');
    await drag(page, await interior(box('e')), await interior(box('c')));
    await expect(page.getByRole('alert').filter({ hasText: 'cycle-free layout' })).toBeVisible();
    await expect(page.locator('[data-box-id][data-cycle-witness]')).toHaveCount(3);
    await expect(page.locator('[data-arrow-id="cd"][data-cycle-witness]')).toBeVisible();
    await expect(page.locator('[data-arrow-id="de"][data-cycle-witness]')).toBeVisible();
    expect(Object.keys((await disk(fixture.file)).arrows)).toHaveLength(3);

    expect(await history('redo')).toBe(true);
    await expect.poll(modes).toEqual(['graph', 'graph']);
    await page.keyboard.press('a');
    await drag(page, await interior(box('e')), await interior(box('c')));
    await page.keyboard.press('v');
    await desk.menu('Save');
    await expect.poll(async () => Object.keys((await disk(fixture.file)).arrows).length).toBe(4);
    await select(['a', 'b', 'c', 'd', 'e']);
    const cyclicCamera = await camera();
    const cyclicBoard = await disk(fixture.file);
    await page.keyboard.press('g');
    await expect(page.getByRole('alert').filter({ hasText: 'cycle-free layout' })).toBeVisible();
    await expect(page.locator('[data-box-id][data-cycle-witness]')).toHaveCount(3);
    await expect(page.locator('[data-arrow-id][data-cycle-witness]')).toHaveCount(3);
    await expect(selected).toHaveCount(5);
    expect(await camera()).toBe(cyclicCamera);
    expect(await disk(fixture.file)).toEqual(cyclicBoard);
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});

test('managed overview culls offscreen paint and preserves continuous gap picking at every zoom tier', async ({}, info) => {
  const initial: ActiveBoard = {
    schemaVersion: 2,
    boxes: {
      left: { x: 45, y: 190, width: 65, text: 'Left' },
      right: { x: 450, y: 190, width: 65, text: 'Right' },
      top: { x: 245, y: 45, width: 65, text: 'Top' },
      bottom: { x: 245, y: 520, width: 65, text: 'Bottom' },
      farLeft: { x: 50000, y: 450, width: 65, text: 'Distant left' },
      farRight: { x: 50500, y: 450, width: 65, text: 'Distant right' },
    },
    arrows: {
      a: { from: 'left', to: 'right', color: 'red' },
      b: { from: 'top', to: 'bottom', color: 'blue' },
      far: { from: 'farLeft', to: 'farRight' },
    },
    trees: {
      horizontal: { layout: 'graph', x: 0, y: 0, members: ['left', 'right'] },
      distant: { layout: 'graph', x: 0, y: 0, members: ['farLeft', 'farRight'] },
      vertical: { layout: 'tree', x: 0, y: 0, members: ['top', 'bottom'], order: { roots: ['top'], children: { top: ['bottom'] } } },
    },
  };
  const fixture = await workspace(initial, false);
  let desk: Desktop | undefined;
  let passed = false;
  try {
    desk = await fixture.launch();
    const { page } = desk;
    const painted = page.locator('[data-arrow-id="a"]');
    const gap = async (fraction = .28) => painted.evaluate((element, fraction) => {
      const path = element as SVGPathElement;
      const commands = path.getAttribute('d')!.trim().split(/\s+/);
      if (commands[0] !== 'M' || commands[3] !== 'L' || commands[6] !== 'M') throw new Error('Expected a split straight shaft');
      const x = Number(commands[4]) + (Number(commands[7]) - Number(commands[4])) * fraction;
      const point = new DOMPoint(x, Number(commands[5]));
      const screen = point.matrixTransform(path.getScreenCTM()!);
      return { x: screen.x, y: screen.y, pathX: point.x, pathY: point.y };
    }, fraction);
    await expect(painted).toHaveAttribute('d', /^M [^Q]+ M [^Q]+ M /);
    const center = await gap(.5);
    await page.mouse.click(center.x, center.y);
    await expect(page.locator('[data-arrow-id][data-selection]')).toHaveCount(1);
    const hit = await gap();
    await page.mouse.click(hit.x, hit.y);
    await expect(painted).toHaveAttribute('data-selection', 'true');
    const halo = page.locator('.wb-connector-selection');
    await expect(halo).toHaveCount(1);
    await expect(halo).toHaveAttribute('d', (await painted.getAttribute('d'))!);
    for (const [surface, accent] of [['#16181c', '#76afff'], ['#f9f9fb', '#2549b1']]) {
      await page.evaluate(([surface, accent]) => {
        document.documentElement.style.setProperty('--wb-surface', surface);
        document.documentElement.style.setProperty('--wb-selection', accent);
      }, [surface, accent]);
      const clear = await page.locator('[data-arrow-id="a"], .wb-connector-selection').evaluateAll((elements, hit) =>
        elements.every(element => !(element as SVGPathElement).isPointInStroke(new DOMPoint(hit.pathX, hit.pathY))), hit);
      expect(clear).toBe(true);
    }

    const canvas = page.getByTestId('canvas');
    const current = () => page.evaluate(async () => {
      const { token, revision, generation } = await window.boards.start();
      return { revision, generation, history: await window.boardHistory.list(token) };
    });
    const before = await current();
    await page.evaluate(() => Object.assign(window, { __whiteboardMeasureLayout: true }));
    const bounds = (await canvas.boundingBox())!;
    const centerOfCanvas = { clientX: bounds.x + bounds.width / 2, clientY: bounds.y + bounds.height / 2 };
    let scale = 1;
    const zoom = async (target: number) => {
      await canvas.dispatchEvent('wheel', {
        ...centerOfCanvas, ctrlKey: true, deltaY: 100 * Math.log(scale / target) / 1.15,
      });
      scale = target;
      await expect.poll(() => page.locator('.wb-world').evaluate(element =>
        new DOMMatrix(getComputedStyle(element).transform).a)).toBeCloseTo(target, 5);
    };
    for (const [target, detail] of [[1, 'full'], [.5, 'full'], [.2, 'reduced'], [.05, 'minimal']] as const) {
      if (target !== scale) await zoom(target);
      await expect(canvas).toHaveAttribute('data-paint-detail', detail);
      await expect(page.locator('[data-box-id="farLeft"], [data-box-id="farRight"], [data-arrow-id="far"]')).toHaveCount(0);
      if (target !== 1) {
        const aim = await gap(.15);
        await page.mouse.click(aim.x, aim.y);
        await expect(painted).toHaveAttribute('data-selection', 'true');
      }
      await expect(halo).toHaveAttribute('d', (await painted.getAttribute('d'))!);
    }
    const metrics = await page.evaluate(() =>
      (window as Window & { __whiteboardLayoutMetrics?: LayoutMetrics }).__whiteboardLayoutMetrics?.samples ?? []);
    expect(metrics.map(sample => sample.kind)).toEqual(expect.arrayContaining(['route', 'route-index', 'crossing', 'fragment']));
    expect(metrics.some(sample => ['tick', 'publication', 'acceptance', 'durability'].includes(sample.kind))).toBe(false);
    expect(await current()).toEqual(before);
    expect(await disk(fixture.file)).toEqual(initial);

    await zoom(1);
    await page.locator('[data-box-id="left"]').dblclick();
    await expect(desk.draft).toBeFocused();
    await canvas.dispatchEvent('wheel', { ...centerOfCanvas, deltaX: 50000, deltaY: 0 });
    await expect(desk.draft).toBeFocused();
    await expect(page.locator('[data-box-id="farLeft"]')).toBeVisible();
    await expect(page.locator('[data-arrow-id="far"]')).toHaveCount(1);
    await expect(page.locator('[data-box-id="right"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await close(desk.app);
    desk = undefined;
    passed = true;
  } finally {
    if (desk) await close(desk.app, true).catch(() => {});
    if (passed) await rm(fixture.dir, { recursive: true, force: true });
    else await info.attach('retained-fixture-directory', { body: fixture.dir, contentType: 'text/plain' });
  }
});
