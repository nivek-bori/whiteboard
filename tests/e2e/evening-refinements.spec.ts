import { chmod, copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from 'playwright';
import type { Board } from '../../src/shared/board';
import { colors } from '../../src/shared/board-style';
import { disk, expect, interior, test, type Desktop } from './desktop';
import { nativeControlKey, openSettings } from './settings-helpers';
import { editorText, readEditorSelection, setEditorRange } from './text-editor-helpers';
import { commandClick } from './tool-helpers';

function scopedFixture(): Board {
  return { schemaVersion: 1, boxes: {
    note: { x: 100, y: 250, text: 'root private note' },
    owner: { x: 100, y: 100, text: 'A sky-blue Rivian...', subboard: {
      schemaVersion: 1, boxes: {
        note: { x: 100, y: 250, text: 'child private note' },
        details: { x: 100, y: 100, text: 'brainstorming ideas', subboard: {
          schemaVersion: 1, boxes: { note: { x: 100, y: 100, text: 'grandchild private note' } }, arrows: {},
        } },
      }, arrows: {},
    } },
  }, arrows: {} };
}

async function openFixture(desk: Desktop) {
  const file = path.join(desk.dir, 'college_essay.whiteboard');
  await writeFile(file, JSON.stringify(scopedFixture()));
  await desk.open(file);
  await expect(desk.page.locator('[data-pane-id="main"] [data-box-id="owner"]')).toBeVisible();
  return file;
}

async function place(desk: Desktop, target: Locator, x: number, y: number, side: string) {
  await expect(desk.page.locator('.pane-placement')).toBeVisible();
  const point = await interior(target, x, y);
  await desk.page.mouse.move(point.x, point.y);
  await expect(desk.page.locator('.pane-drop-half')).toHaveAttribute('data-drop-side', side);
  await expect(desk.page.locator('.pane-drop-half')).toHaveAttribute('data-legal', 'true');
  await desk.page.mouse.click(point.x, point.y);
  await desk.page.keyboard.up('Meta');
  await expect(desk.page.locator('.pane-placement')).toHaveCount(0);
}

async function configureScopedCodex(desk: Desktop) {
  const binary = path.join(desk.dir, 'codex-scoped.cjs');
  await copyFile(path.resolve('tests/fixtures/codex-chat-scoped-fake.cjs'), binary);
  await chmod(binary, 0o700);
  const settings = await openSettings(desk, 'Codex connection');
  await desk.app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, binary);
  await settings.getByRole('button', { name: /Choose Codex/ }).click();
  await expect.poll(async () => JSON.parse(await readFile(path.join(desk.dir, 'profile', 'codex-chat.json'), 'utf8')).binary).toBe(binary);
  await settings.getByRole('button', { name: 'Done' }).click();
}

async function requestDraft(chat: Locator, request: string) {
  await chat.getByRole('textbox', { name: 'Message' }).fill(request);
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(chat.getByRole('button', { name: 'Accept', exact: true })).toBeEnabled();
}

test('root and child chats have independent context, drafts and composer state', async ({ desk }, info) => {
  const { page } = desk;
  const file = await openFixture(desk);
  await configureScopedCodex(desk);
  const main = page.locator('[data-pane-id="main"]');
  await commandClick(main.locator('[data-box-id="owner"]'));
  await place(desk, main, .65, .5, 'right');
  const child = page.locator('[data-kind="subwindow"]');
  await expect(child.locator('[data-box-id="note"]')).toHaveText('child private note');
  await main.getByTestId('canvas').focus();
  await nativeControlKey(desk, 'c');
  await place(desk, main, .5, .8, 'bottom');
  const rootChatId = await page.locator('[data-kind="chat"][data-pane-id]').getAttribute('data-pane-id');
  const rootChat = page.locator(`[data-pane-id="${rootChatId}"]`);
  await rootChat.getByRole('textbox', { name: 'Message' }).fill('Root composer remains here');
  await child.getByTestId('canvas').focus();
  await nativeControlKey(desk, 'c');
  await place(desk, child, .5, .8, 'bottom');
  const childChat = page.locator(`[data-kind="chat"][data-pane-id]:not([data-pane-id="${rootChatId}"])`);
  await expect.poll(() => editorText(childChat.getByRole('textbox', { name: 'Message' }))).toBe('');
  await expect.poll(() => editorText(rootChat.getByRole('textbox', { name: 'Message' }))).toBe('Root composer remains here');
  await requestDraft(rootChat, 'Update root note');
  await requestDraft(childChat, 'Update child note');
  await expect(main.locator('[data-draft-box-id="note"]')).toBeVisible();
  await expect(child.locator('[data-draft-box-id="note"]')).toBeVisible();
  await childChat.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect.poll(async () => (await disk(file)).boxes.owner.subboard!.boxes.note.text).toBe('child revised note');
  await expect(rootChat.getByRole('button', { name: 'Accept', exact: true })).toBeEnabled();
  await rootChat.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect.poll(async () => (await disk(file)).boxes.note.text).toBe('root revised note');
  const saved = await disk(file);
  expect(saved.boxes.owner.subboard!.boxes.note.text).toBe('child revised note');
  expect(saved.boxes.owner.subboard!.boxes.details.subboard!.boxes.note.text).toBe('grandchild private note');
  await main.getByTestId('canvas').focus();
  await nativeControlKey(desk, 'c');
  await expect(rootChat.getByRole('textbox', { name: 'Message' })).toBeFocused();
  await expect(page.locator('[data-kind="chat"][data-pane-id]')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Open Chat', exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('independent-chats.png') });
});

test('recursive titles show their full path and pane captions touch their pane tops', async ({ desk }, info) => {
  const { page } = desk;
  await openFixture(desk);
  const main = page.locator('[data-pane-id="main"]');
  await commandClick(main.locator('[data-box-id="owner"]'));
  await place(desk, main, .65, .5, 'right');
  const child = page.locator('[data-kind="subwindow"]');
  const childId = await child.getAttribute('data-pane-id');
  await commandClick(child.locator('[data-box-id="details"]'));
  await place(desk, child, .5, .7, 'bottom');
  const deep = page.locator(`[data-kind="subwindow"]:not([data-pane-id="${childId}"])`);
  await expect(deep.locator('.pane-caption')).toContainText('college_essay/"A sky-blue Rivian..."/"brainstorming ideas"');
  const geometry = await page.locator('[data-pane-id]').evaluateAll(elements => elements.map(element => {
    const pane = element.getBoundingClientRect();
    const caption = element.querySelector('.pane-caption')?.getBoundingClientRect();
    return { top: pane.top, captionTop: caption?.top };
  }));
  expect(Math.min(...geometry.map(item => item.top))).toBe(0);
  for (const item of geometry) expect(item.captionTop).toBe(item.top);
  await page.screenshot({ path: info.outputPath('recursive-paths.png') });
});

test('list prefixes select in one step, indent doubles and checked colors are derived', async ({ desk }, info) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Lists.whiteboard');
  const boxes: Board['boxes'] = {};
  Object.keys(colors).forEach((color, index) => {
    boxes[`color${index}`] = { x: (index % 3) * 350 + 70, y: Math.floor(index / 3) * 150 + 70,
      text: `☑ ${colors[color as keyof typeof colors]} completed\n☐ Still to do`, color: color as keyof typeof colors };
  });
  await writeFile(file, JSON.stringify({ schemaVersion: 1, boxes, arrows: {} }));
  await desk.open(file);
  await expect(desk.boxes).toHaveCount(12);
  await expect(page.locator('[data-box-id="color0"]').getByRole('checkbox').first()).toHaveAttribute('aria-checked', 'true');
  const completed = page.locator('[data-box-id] .wb-todo-checked');
  await expect(completed).toHaveCount(12);
  const presentation = await completed.evaluateAll(elements => elements.map(element => {
    const style = getComputedStyle(element);
    return { color: style.color, original: getComputedStyle(element.closest('[data-box-id]')!).color,
      line: style.textDecorationLine, strike: style.textDecorationColor };
  }));
  for (const item of presentation) {
    expect(item.color).not.toBe(item.original);
    expect(item.line).toContain('line-through');
    expect(item.strike).toBe('rgba(160, 160, 160, 0.28)');
  }
  await page.screenshot({ path: info.outputPath('checked-todo-colors.png') });
  await page.locator('[data-box-id="color0"]').dblclick();
  await desk.draft.fill('• Parent\n• Child\n12. Number\n☐ Task');
  await setEditorRange(desk.draft, 2, 2);
  await desk.draft.press('Shift+ArrowLeft');
  expect(await readEditorSelection(desk.draft)).toEqual({ start: 0, end: 2, direction: 'backward' });
  await setEditorRange(desk.draft, 21, 21);
  await desk.draft.press('ArrowLeft');
  expect(await readEditorSelection(desk.draft)).toMatchObject({ start: 17, end: 17 });
  await setEditorRange(desk.draft, 11, 11);
  await desk.draft.press('Tab');
  await expect.poll(() => editorText(desk.draft)).toContain('• Parent\n    • Child');
  await desk.draft.press('Meta+z');
  await expect.poll(() => editorText(desk.draft)).toBe('• Parent\n• Child\n12. Number\n☐ Task');
  await desk.draft.press('Meta+Enter');
  expect((await disk(file)).boxes.color0.color).toBe('black');
});

test('the app stays dark and settings omit tree and zoom tuning controls', async ({ desk }, info) => {
  const native = await desk.app.evaluate(({ nativeTheme, Menu }) => {
    const labels: string[] = [];
    function collect(menu: Electron.Menu) {
      for (const item of menu.items) {
        labels.push(item.label);
        if (item.submenu) collect(item.submenu);
      }
    }
    collect(Menu.getApplicationMenu()!);
    return { source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors, labels };
  });
  expect(native.source).toBe('dark');
  expect(native.dark).toBe(true);
  expect(native.labels).not.toContain('Appearance');
  expect(native.labels.join('\n')).not.toMatch(/Cycle Tree|Tree physics/);
  await desk.page.emulateMedia({ colorScheme: 'light' });
  await expect(desk.page.locator('html')).toHaveCSS('color-scheme', 'dark');
  const settings = await openSettings(desk);
  await expect(settings.getByRole('tab', { name: 'Tree physics' })).toHaveCount(0);
  await expect(settings.getByRole('spinbutton')).toHaveCount(0);
  await desk.page.screenshot({ path: info.outputPath('dark-settings.png') });
});
