import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initWorkspaceShell, workspaceWindowOptions } from '../../src/main/workspace-shell';
import {
  defaultShortcuts, defaultWorkspaceShortcuts, formatWorkspaceShortcut, settingsShortcut, shortcutActions, shortcutFromKey, validateShortcut,
  workspaceShellChannels as channels,
} from '../../src/shared/workspace-shell';
import type { ShortcutAction, WorkspaceShortcuts } from '../../src/shared/workspace-shell';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));

const customShortcuts: WorkspaceShortcuts = {
  new: 'CommandOrControl+Shift+L',
  sidebar: 'Alt+Shift+S',
  switcher: 'Alt+Shift+K',
  chat: 'CommandOrControl+Shift+G',
  history: 'Alt+Y', 'name-version': 'Alt+N',
  tree: 'CommandOrControl+Shift+T',
  'local-graph': 'Alt+L',
  'model-picker': 'Alt+/',
  'zoom-in': 'CommandOrControl+Alt+Plus',
  'zoom-out': 'CommandOrControl+Alt+-',
  copy: 'CommandOrControl+Alt+C',
  'plain-copy': 'CommandOrControl+Alt+Shift+C',
  cut: 'CommandOrControl+Alt+X',
  paste: 'CommandOrControl+Alt+V',
};
const isMac = process.platform === 'darwin';

describe('workspace shortcut chords', () => {
  it.each([
    [settingsShortcut, 'Settings'],
    ['CommandOrControl+Shift+S', 'Save As'],
    ['CommandOrControl+Z', 'Undo'],
    ['CommandOrControl+Shift+Z', 'Redo'],
    ['Control+Z', 'Undo'],
    ['CommandOrControl+Alt+H', 'Hide Others'],
    ['CommandOrControl+Control+F', 'Full Screen'],
    ['CommandOrControl+Shift+4', 'Screenshot'],
  ])('rejects %s as reserved', (accelerator, action) => {
    expect(validateShortcut('chat', accelerator, defaultShortcuts, true)).toEqual({
      ok: false, error: `That shortcut is reserved for ${action}.`,
    });
  });

  it.each(['K', 'Shift+J', 'CommandOrControl+Shift+Escape', 'Alt+Alt+J', 'Alt+J\n', 'Command+J', null])(
    'rejects unsupported accelerator %j', (accelerator) => {
      expect(validateShortcut('chat', accelerator, defaultShortcuts, true).ok).toBe(false);
    },
  );

  it.each(['Control+Alt+Shift+J', 'CommandOrControl+Control+Alt+Shift+J', 'Alt+Shift+1', 'Alt+,'])(
    'accepts %s', (accelerator) => {
      expect(validateShortcut('chat', accelerator, defaultShortcuts, true)).toEqual({ ok: true });
    },
  );

  it('checks current assignments and both sides of the default zoom alias', () => {
    expect(validateShortcut('chat', defaultShortcuts.new, defaultShortcuts, true)).toMatchObject({ ok: false });
    expect(validateShortcut('chat', defaultShortcuts.switcher, defaultShortcuts, true)).toMatchObject({ ok: false });
    for (const plus of ['CommandOrControl+Plus', 'CommandOrControl+Shift+=']) {
      expect(validateShortcut('chat', plus, defaultShortcuts, true)).toEqual({
        ok: false, error: 'That shortcut is already assigned to Zoom In.',
      });
      const shortcuts = { ...defaultShortcuts, 'zoom-in': 'Alt+I' };
      expect(validateShortcut('chat', plus, shortcuts, true)).toEqual({ ok: true });
      expect(validateShortcut('zoom-in', defaultShortcuts['zoom-in'], { ...shortcuts, chat: plus }, true))
        .toMatchObject({ ok: false });
    }
  });

  it('allows clipboard commands to reuse free native editing chords', () => {
    const shortcuts = { ...defaultShortcuts, copy: customShortcuts.copy };
    expect(validateShortcut('cut', defaultShortcuts.copy, shortcuts, true)).toEqual({ ok: true });
    expect(validateShortcut('chat', defaultShortcuts.copy, shortcuts, true)).toEqual({
      ok: false, error: 'That shortcut is reserved for Copy.',
    });
  });

  it('records shifted numbers, punctuation and Option glyphs and distinguishes Control from Command', () => {
    const event = { key: 'j', code: 'KeyJ', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(shortcutFromKey({ ...event, metaKey: true, shiftKey: true }, true)).toBe(defaultShortcuts.chat);
    expect(shortcutFromKey({ ...event, ctrlKey: true, shiftKey: true }, false)).toBe(defaultShortcuts.chat);
    expect(shortcutFromKey({ ...event, ctrlKey: true, altKey: true, key: '∆' }, true)).toBe('Control+Alt+J');
    expect(shortcutFromKey({ ...event, shiftKey: true, altKey: true, key: '!', code: 'Digit1' }, true)).toBe('Alt+Shift+1');
    expect(shortcutFromKey({ ...event, metaKey: true, key: '=', code: 'Equal' }, true)).toBe(defaultShortcuts['zoom-in']);
    expect(shortcutFromKey({ ...event, metaKey: true, shiftKey: true, key: '+', code: 'Equal' }, true))
      .toBe('CommandOrControl+Plus');
    expect(shortcutFromKey({ ...event, metaKey: true, altKey: true, key: '–', code: 'Minus' }, true))
      .toBe('CommandOrControl+Alt+-');
    expect(formatWorkspaceShortcut(defaultShortcuts.chat, true)).toBe('⌘⇧J');
    expect(formatWorkspaceShortcut(defaultShortcuts.chat, true, true)).toBe('Meta+Shift+J');
    expect(formatWorkspaceShortcut(defaultShortcuts.chat, false)).toBe('Ctrl+Shift+J');
    expect(formatWorkspaceShortcut('CommandOrControl+Plus', true)).toBe('⌘+');
    expect(formatWorkspaceShortcut('CommandOrControl+Plus', true, true)).toBe('Meta+plus');
    expect(defaultShortcuts.sidebar).toBe('Control+S');
    expect(shortcutFromKey({ ...event, ctrlKey: true, key: 's', code: 'KeyS' }, true)).toBe('Control+S');
    expect(shortcutFromKey({ ...event, metaKey: true, key: 's', code: 'KeyS' }, true)).toBe('CommandOrControl+S');
  });
});

describe('workspace shell IPC and menu', () => {
  let profile: string;
  const webContents = Object.assign(new EventEmitter(), {
    isDestroyed: vi.fn(() => false),
    send: vi.fn(),
    setIgnoreMenuShortcuts: vi.fn(),
    copy: vi.fn(),
    cut: vi.fn(),
    paste: vi.fn(),
  });
  const refreshMenu = vi.fn();
  const newBoard = vi.fn();
  const target = { isDestroyed: () => false, webContents } as unknown as BrowserWindow;
  const trustedEvent = { sender: webContents } as unknown as IpcMainInvokeEvent;
  const setup = () => initWorkspaceShell({
    userData: profile,
    window: () => target,
    trusted: (event) => event === trustedEvent,
    refreshMenu,
  });

  function invoke(channel: string, ...args: unknown[]) {
    return invokeFrom(trustedEvent, channel, ...args);
  }

  function invokeFrom(event: IpcMainInvokeEvent, channel: string, ...args: unknown[]) {
    const registration = vi.mocked(ipcMain.handle).mock.calls.filter(([name]) => name === channel).at(-1);
    if (!registration) throw new Error(`Missing handler for ${channel}`);
    return registration[1](event, ...args);
  }

  const change = (action: ShortcutAction, binding: string) => invoke(channels.setShortcut, action, binding);

  function keyDown(key: string, code: string, extra: Partial<Electron.Input> = {}) {
    const preventDefault = vi.fn();
    webContents.emit('before-input-event', { preventDefault }, {
      key, code, meta: isMac, control: !isMac, alt: false, shift: false, type: 'keyDown', ...extra,
    });
    return preventDefault;
  }

  function readSettings() {
    return JSON.parse(readFileSync(join(profile, 'workspace-shell.json'), 'utf8'));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    webContents.removeAllListeners();
    profile = mkdtempSync(join(tmpdir(), 'whiteboard-workspace-shell-'));
  });
  afterEach(() => rmSync(profile, { recursive: true, force: true }));

  it('keeps native macOS chrome and routes workspace menu items', () => {
    if (isMac) {
      expect(workspaceWindowOptions).toMatchObject({ titleBarStyle: 'hiddenInset', fullscreenable: true, simpleFullscreen: false });
    }
    const menu = setup();
    expect(invoke(channels.getShortcuts)).toEqual(defaultShortcuts);
    const items = [menu.newItem(newBoard), menu.switcherItem(), ...menu.viewItems(), ...menu.clipboardItems(), menu.treeItem(), menu.settingsItem()];
    expect(items.map(({ accelerator }) => accelerator)).toEqual([
      defaultShortcuts.new, defaultShortcuts.switcher, defaultShortcuts.sidebar, defaultShortcuts.chat,
      defaultShortcuts['local-graph'], defaultShortcuts['model-picker'], defaultShortcuts.history, defaultShortcuts['name-version'],
      defaultShortcuts['zoom-in'], defaultShortcuts['zoom-out'], defaultShortcuts.copy,
      defaultShortcuts['plain-copy'], defaultShortcuts.cut, defaultShortcuts.paste,
      defaultShortcuts.tree, settingsShortcut,
    ]);
    for (const item of items) Reflect.apply(item.click!, undefined, []);
    expect(newBoard).toHaveBeenCalledTimes(1);
    expect(webContents.send.mock.calls).toEqual(
      [
        [channels.toggle, 'switcher'], [channels.toggle, 'sidebar'], [channels.toggle, 'chat'], [channels.toggle, 'local-graph'],
        [channels.toggle, 'model-picker'], [channels.toggle, 'history'], [channels.toggle, 'name-version'], [channels.toggle, 'zoom-in'],
        [channels.toggle, 'zoom-out'], [channels.toggle, 'copy', 'copy'], [channels.toggle, 'plain-copy'],
        [channels.toggle, 'cut', 'cut'], [channels.toggle, 'paste', 'paste'], [channels.toggle, 'tree'], [channels.toggle, 'settings'],
      ],
    );
  });

  it('persists assignments and updates the renderer, menus and key routing immediately', () => {
    const menu = setup();
    menu.attachShortcuts(target, newBoard);
    for (const action of shortcutActions) expect(change(action, customShortcuts[action])).toEqual({ ok: true });

    expect(refreshMenu).toHaveBeenCalledTimes(shortcutActions.length);
    expect(menu.newItem(newBoard).accelerator).toBe(customShortcuts.new);
    expect(menu.switcherItem().accelerator).toBe(customShortcuts.switcher);
    expect(menu.treeItem().accelerator).toBe(customShortcuts.tree);
    expect(menu.viewItems().map(({ accelerator }) => accelerator)).toEqual([
      customShortcuts.sidebar, customShortcuts.chat, customShortcuts['local-graph'], customShortcuts['model-picker'], customShortcuts.history, customShortcuts['name-version'], customShortcuts['zoom-in'], customShortcuts['zoom-out'],
    ]);
    expect(menu.clipboardItems().map(({ accelerator }) => accelerator)).toEqual([
      customShortcuts.copy, customShortcuts['plain-copy'], customShortcuts.cut, customShortcuts.paste,
    ]);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.shortcutsChanged, customShortcuts);
    expect(readSettings()).toEqual({ shortcuts: customShortcuts });
    expect(readdirSync(profile)).toEqual(['workspace-shell.json']);

    webContents.send.mockClear();
    expect(keyDown('n', 'KeyN')).not.toHaveBeenCalled();
    expect(keyDown('k', 'KeyK')).not.toHaveBeenCalled();
    expect(keyDown('J', 'KeyJ', { shift: true })).not.toHaveBeenCalled();
    expect(keyDown('=', 'Equal')).toHaveBeenCalledTimes(1);
    expect(keyDown('+', 'Equal', { shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('-', 'Minus')).toHaveBeenCalledTimes(1);
    expect(newBoard).not.toHaveBeenCalled();
    expect(webContents.send).not.toHaveBeenCalled();

    expect(keyDown('L', 'KeyL', { shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('K', 'KeyK', { meta: false, control: false, alt: true, shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('G', 'KeyG', { shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('+', 'Equal', { alt: true, shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('-', 'Minus', { alt: true })).toHaveBeenCalledTimes(1);
    expect(newBoard).toHaveBeenCalledTimes(1);
    expect(webContents.send.mock.calls).toEqual(
      ['switcher', 'chat', 'zoom-in', 'zoom-out'].map((command) => [channels.toggle, command]),
    );

    setup();
    expect(invoke(channels.getShortcuts)).toEqual(customShortcuts);
  });

  it('routes default canvas zoom aliases and Settings while consuming duplicate menu and browser actions', () => {
    setup().attachShortcuts(target, newBoard);
    expect(keyDown('=', 'Equal')).toHaveBeenCalledTimes(1);
    expect(keyDown('+', 'Equal', { shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('+', 'NumpadAdd')).toHaveBeenCalledTimes(1);
    expect(keyDown('-', 'Minus')).toHaveBeenCalledTimes(1);
    expect(keyDown(',', 'Comma')).toHaveBeenCalledTimes(1);
    expect(keyDown('0', 'Digit0')).toHaveBeenCalledTimes(1);
    expect(keyDown('n', 'KeyN')).toHaveBeenCalledTimes(1);
    expect(keyDown('n', 'KeyN', { isAutoRepeat: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('n', 'KeyN', { isComposing: true })).not.toHaveBeenCalled();
    expect(keyDown('n', 'KeyN', { type: 'keyUp' })).not.toHaveBeenCalled();
    expect(newBoard).toHaveBeenCalledTimes(1);
    expect(webContents.send.mock.calls).toEqual(
      ['zoom-in', 'zoom-in', 'zoom-in', 'zoom-out', 'settings'].map((command) => [channels.toggle, command]),
    );
  });

  it.skipIf(!isMac)('routes native macOS Control-S to the Air navigator and leaves Command-S for Save', () => {
    setup().attachShortcuts(target, newBoard);
    webContents.send.mockClear();
    const controlS = keyDown('s', 'KeyS', { meta: false, control: true });
    expect(controlS).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenCalledWith(channels.toggle, 'sidebar');
    webContents.send.mockClear();
    const commandS = keyDown('s', 'KeyS', { meta: true, control: false });
    expect(commandS).not.toHaveBeenCalled();
    expect(webContents.send).not.toHaveBeenCalled();
  });

  it('migrates the legacy chat binding on startup', () => {
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ chatShortcut: customShortcuts.chat }));
    const menu = setup();
    expect(menu.viewItems()[1].accelerator).toBe(customShortcuts.chat);
    expect(invoke(channels.getShortcuts)).toEqual({ ...defaultShortcuts, chat: customShortcuts.chat });
    expect(readSettings()).toEqual({ shortcuts: { ...defaultShortcuts, chat: customShortcuts.chat } });
  });

  it('migrates away the selection-chat binding and installs the Air sidebar shortcut', () => {
    const { sidebar: _sidebar, ...priorBindings } = defaultShortcuts;
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ shortcuts: {
      ...priorBindings,
      'region-chat': 'CommandOrControl+I',
    } }));
    const expected = { ...defaultWorkspaceShortcuts(isMac) };
    const menu = setup();
    expect(invoke(channels.getShortcuts)).toEqual(expected);
    expect(menu.viewItems().some(({ id }) => id === 'region-chat')).toBe(false);
    expect(menu.viewItems().find(({ id }) => id === 'sidebar')?.accelerator).toBe(expected.sidebar);
    expect(readSettings().shortcuts.sidebar).toBe(expected.sidebar);
    expect(readSettings().shortcuts).not.toHaveProperty('region-chat');
  });

  it('keeps an existing assignment to Command-T when upgrading a 1.4 profile', () => {
    const {tree: _newAction, sidebar: _sidebar, ...old} = defaultShortcuts;
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({shortcuts:{...old,chat:defaultShortcuts.tree}}));
    const menu = setup();
    expect(menu.viewItems()[1].accelerator).toBe(defaultShortcuts.tree);
    expect(menu.treeItem().accelerator).not.toBe(defaultShortcuts.tree);
    const migrated = invoke(channels.getShortcuts) as WorkspaceShortcuts;
    expect(migrated.chat).toBe(defaultShortcuts.tree);
    expect(validateShortcut('tree',migrated.tree,migrated,isMac).ok).toBe(true);
    expect(readSettings()).toEqual({shortcuts:migrated});
  });

  it('retains old bindings when a new clipboard default is already used', () => {
    const original = {
      new: customShortcuts.new,
      switcher: customShortcuts.switcher,
      chat: defaultShortcuts['plain-copy'],
      'zoom-in': customShortcuts['zoom-in'],
      'zoom-out': customShortcuts['zoom-out'],
    };
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ shortcuts: original }));
    const menu = setup();
    const expected = { ...defaultShortcuts, ...original, 'plain-copy': customShortcuts['plain-copy'] };
    expect(invoke(channels.getShortcuts)).toEqual(expected);
    expect(menu.clipboardItems()[1].accelerator).toBe(customShortcuts['plain-copy']);
    expect(readSettings()).toEqual({ shortcuts: expected });
  });

  it('routes canvas and native clipboard commands independently after remapping', () => {
    const menu = setup();
    menu.attachShortcuts(target, newBoard);
    expect(keyDown('c', 'KeyC')).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'copy', 'copy');
    expect(keyDown('C', 'KeyC', { shift: true })).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'plain-copy');

    expect(change('copy', customShortcuts.copy)).toEqual({ ok: true });
    expect(change('cut', defaultShortcuts.copy)).toEqual({ ok: true });
    expect(keyDown('©', 'KeyC', { alt: true })).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'copy');
    expect(keyDown('c', 'KeyC')).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'cut', 'copy');
    expect(keyDown('x', 'KeyX')).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'native-edit', 'cut');
    Reflect.apply(menu.clipboardItems()[2].click!, undefined, []);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'cut', 'cut');

    invoke(channels.nativeEdit, 'copy');
    invoke(channels.nativeEdit, 'cut');
    invoke(channels.nativeEdit, 'paste');
    expect(webContents.copy).toHaveBeenCalledTimes(1);
    expect(webContents.cut).toHaveBeenCalledTimes(1);
    expect(webContents.paste).toHaveBeenCalledTimes(1);
    expect(() => invoke(channels.nativeEdit, 'reload')).toThrow();
    expect(() => invokeFrom({} as IpcMainInvokeEvent, channels.nativeEdit, 'copy')).toThrow();
  });

  it('falls back from an invalid preference and preserves all bindings on a failed write', () => {
    const settings = join(profile, 'workspace-shell.json');
    writeFileSync(settings, JSON.stringify({ chatShortcut: defaultShortcuts.switcher }));
    const menu = setup();
    expect(invoke(channels.getShortcuts)).toEqual(defaultShortcuts);
    rmSync(settings);
    mkdirSync(settings);
    expect(change('chat', customShortcuts.chat)).toMatchObject({ ok: false });
    expect(refreshMenu).not.toHaveBeenCalled();
    expect(menu.viewItems()[1].accelerator).toBe(defaultShortcuts.chat);
    expect(readdirSync(profile)).toEqual(['workspace-shell.json']);
  });

  it('rejects untrusted callers, unknown actions and collisions before writing', () => {
    setup();
    const untrusted = {} as IpcMainInvokeEvent;
    expect(() => invokeFrom(untrusted, channels.getShortcuts)).toThrow();
    expect(() => invokeFrom(untrusted, channels.setShortcut, 'chat', customShortcuts.chat)).toThrow();
    expect(() => invokeFrom(untrusted, channels.setShortcutRecording, true)).toThrow();
    expect(invoke(channels.setShortcut, 'toString', customShortcuts.chat)).toMatchObject({ ok: false });
    expect(change('chat', defaultShortcuts.switcher)).toMatchObject({ ok: false });
    expect(change('chat', settingsShortcut)).toMatchObject({ ok: false });
    expect(webContents.setIgnoreMenuShortcuts).not.toHaveBeenCalled();
    expect(readdirSync(profile)).toEqual([]);
  });

  it('suspends command routing during recording and restores it after recording, navigation and renderer loss', () => {
    const menu = setup();
    menu.attachShortcuts(target, newBoard);
    invoke(channels.setShortcutRecording, true);
    expect(webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true);
    expect(keyDown('n', 'KeyN')).not.toHaveBeenCalled();
    expect(keyDown(',', 'Comma')).not.toHaveBeenCalled();
    expect(keyDown('+', 'Equal', { shift: true })).not.toHaveBeenCalled();
    Reflect.apply(menu.switcherItem().click!, undefined, []);
    Reflect.apply(menu.newItem(newBoard).click!, undefined, []);
    expect(newBoard).not.toHaveBeenCalled();
    expect(webContents.send).not.toHaveBeenCalled();
    webContents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
    expect(webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true);

    invoke(channels.setShortcutRecording, false);
    expect(webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false);
    Reflect.apply(menu.switcherItem().click!, undefined, []);
    expect(webContents.send).toHaveBeenCalledWith(channels.toggle, 'switcher');

    invoke(channels.setShortcutRecording, true);
    webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false);
    invoke(channels.setShortcutRecording, true);
    webContents.emit('render-process-gone');
    expect(webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false);
  });
});
