import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initWorkspaceShell, workspaceWindowOptions } from '../../src/main/workspace-shell';
import {
  chatShortcutFromKey, defaultChatShortcut, formatWorkspaceShortcut, switcherShortcut, validateChatShortcut,
  workspaceShellChannels as channels,
} from '../../src/shared/workspace-shell';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));

const customShortcut = 'CommandOrControl+Shift+L';

describe('workspace shortcut chords', () => {
  it.each([
    [switcherShortcut, 'Switch Whiteboard'],
    ['CommandOrControl+N', 'New'],
    ['CommandOrControl+Shift+S', 'Save As'],
    ['CommandOrControl+Z', 'Undo'],
    ['CommandOrControl+Shift+Z', 'Redo'],
    ['CommandOrControl+Alt+H', 'Hide Others'],
    ['CommandOrControl+Control+F', 'Full Screen'],
    ['CommandOrControl+Shift+4', 'Screenshot'],
  ])('rejects %s as reserved', (accelerator, action) => {
    expect(validateChatShortcut(accelerator, true)).toEqual({ ok: false, error: `That shortcut is reserved for ${action}.` });
  });

  it.each(['K', 'Shift+J', 'CommandOrControl+Shift+Escape', 'Alt+Alt+J', 'Alt+J\n', 'Command+J', null])(
    'rejects unsupported accelerator %j', (accelerator) => {
      expect(validateChatShortcut(accelerator, true).ok).toBe(false);
    },
  );

  it.each([defaultChatShortcut, customShortcut, 'Control+Alt+Shift+J', 'CommandOrControl+Control+Alt+Shift+J', 'Alt+Shift+1'])
  ('accepts %s', (accelerator) => {
    expect(validateChatShortcut(accelerator, true)).toEqual({ ok: true });
  });

  it('records shifted numbers and Option-modified keys and distinguishes Control and Command on macOS', () => {
    const event = { key: 'j', code: 'KeyJ', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(chatShortcutFromKey({ ...event, metaKey: true, shiftKey: true }, true)).toBe(defaultChatShortcut);
    expect(chatShortcutFromKey({ ...event, ctrlKey: true, shiftKey: true }, false)).toBe(defaultChatShortcut);
    expect(chatShortcutFromKey({ ...event, ctrlKey: true, altKey: true, key: '∆' }, true)).toBe('Control+Alt+J');
    expect(chatShortcutFromKey({ ...event, shiftKey: true, altKey: true, key: '!', code: 'Digit1' }, true)).toBe('Alt+Shift+1');
    expect(formatWorkspaceShortcut(defaultChatShortcut, true)).toBe('⌘⇧J');
    expect(formatWorkspaceShortcut(defaultChatShortcut, true, true)).toBe('Meta+Shift+J');
    expect(formatWorkspaceShortcut(defaultChatShortcut, false)).toBe('Ctrl+Shift+J');
  });
});

describe('workspace shell IPC and menu', () => {
  let profile: string;
  const webContents = Object.assign(new EventEmitter(), {
    isDestroyed: vi.fn(() => false),
    send: vi.fn(),
    setIgnoreMenuShortcuts: vi.fn(),
  });
  const refreshMenu = vi.fn();
  const target = { isDestroyed: () => false, webContents } as unknown as BrowserWindow;
  const trustedEvent = { sender: webContents } as unknown as IpcMainInvokeEvent;
  const setup = () => initWorkspaceShell({
    userData: profile,
    window: () => target,
    trusted: (event) => event === trustedEvent,
    refreshMenu,
  });

  function invoke(channel: string, value?: unknown, event = trustedEvent) {
    const registration = vi.mocked(ipcMain.handle).mock.calls.filter(([name]) => name === channel).at(-1);
    if (!registration) throw new Error(`Missing handler for ${channel}`);
    return registration[1](event, value);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    webContents.removeAllListeners();
    profile = mkdtempSync(join(tmpdir(), 'whiteboard-workspace-shell-'));
  });
  afterEach(() => rmSync(profile, { recursive: true, force: true }));

  it('keeps native macOS chrome and routes the app menu commands', () => {
    if (process.platform === 'darwin') {
      expect(workspaceWindowOptions).toMatchObject({ titleBarStyle: 'hiddenInset', fullscreenable: true, simpleFullscreen: false });
    }
    const menu = setup();
    const chat = menu.viewItems()[0];
    const switcher = menu.switcherItem();
    expect(chat.accelerator).toBe(defaultChatShortcut);
    expect(switcher.accelerator).toBe(switcherShortcut);
    expect(invoke(channels.getChatShortcut)).toBe(defaultChatShortcut);
    Reflect.apply(chat.click!, undefined, []);
    Reflect.apply(switcher.click!, undefined, []);
    expect(webContents.send.mock.calls).toEqual([[channels.toggle, 'chat'], [channels.toggle, 'switcher']]);
  });

  it('persists valid changes and reset, refreshing the menu and renderer immediately', () => {
    const menu = setup();
    expect(invoke(channels.setChatShortcut, customShortcut)).toEqual({ ok: true });
    expect(refreshMenu).toHaveBeenCalledTimes(1);
    expect(menu.viewItems()[0].accelerator).toBe(customShortcut);
    expect(invoke(channels.getChatShortcut)).toBe(customShortcut);
    expect(webContents.send).toHaveBeenCalledWith(channels.chatShortcutChanged, customShortcut);
    expect(JSON.parse(readFileSync(join(profile, 'workspace-shell.json'), 'utf8'))).toEqual({ chatShortcut: customShortcut });

    const restarted = setup();
    expect(restarted.viewItems()[0].accelerator).toBe(customShortcut);
    expect(invoke(channels.setChatShortcut, defaultChatShortcut)).toEqual({ ok: true });
    expect(setup().viewItems()[0].accelerator).toBe(defaultChatShortcut);
    expect(readdirSync(profile)).toEqual(['workspace-shell.json']);
  });

  it('falls back from an invalid preference and preserves menu state on a failed write', () => {
    const settings = join(profile, 'workspace-shell.json');
    writeFileSync(settings, '{"chatShortcut":"CommandOrControl+K"}');
    const menu = setup();
    expect(menu.viewItems()[0].accelerator).toBe(defaultChatShortcut);
    rmSync(settings);
    mkdirSync(settings);
    expect(invoke(channels.setChatShortcut, customShortcut)).toMatchObject({ ok: false });
    expect(refreshMenu).not.toHaveBeenCalled();
    expect(menu.viewItems()[0].accelerator).toBe(defaultChatShortcut);
    expect(readdirSync(profile)).toEqual(['workspace-shell.json']);
  });

  it('rejects untrusted callers and collisions before writing or suspending menu accelerators', () => {
    setup();
    expect(() => invoke(channels.getChatShortcut, undefined, {} as IpcMainInvokeEvent)).toThrow();
    expect(() => invoke(channels.setChatShortcut, customShortcut, {} as IpcMainInvokeEvent)).toThrow();
    expect(() => invoke(channels.setShortcutRecording, true, {} as IpcMainInvokeEvent)).toThrow();
    expect(invoke(channels.setChatShortcut, switcherShortcut)).toMatchObject({ ok: false });
    expect(webContents.setIgnoreMenuShortcuts).not.toHaveBeenCalled();
    expect(readdirSync(profile)).toEqual([]);
  });

  it('resumes the menu after recording, main-frame navigation, and renderer loss', () => {
    const menu = setup();
    invoke(channels.setShortcutRecording, true);
    expect(webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true);
    Reflect.apply(menu.switcherItem().click!, undefined, []);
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
