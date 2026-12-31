import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ipcMain, webContents as allWebContents } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initWorkspaceShell, workspaceWindowOptions } from '../../src/main/workspace-shell';
import {
  closeWindowShortcut, defaultShortcuts, defaultWorkspaceShortcuts, formatWorkspaceShortcut, getTextWidthState, matchesSettingsQuery, settingsShortcut, shortcutActions,
  shortcutFromKey, shortcutGroups, shortcutNames, validateShortcut, workspaceShellChannels as channels,
} from '../../src/shared/workspace-shell';
import type { ShortcutAction, WorkspaceShortcuts } from '../../src/shared/workspace-shell';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, webContents: { getAllWebContents: vi.fn(() => []) } }));

const customShortcuts: WorkspaceShortcuts = {
  new: 'CommandOrControl+Shift+L',
  sidebar: 'Alt+Shift+S',
  switcher: 'Alt+Shift+K',
  chat: 'CommandOrControl+Shift+G',
  'add-chat-context': 'Alt+Shift+U',
  history: 'Alt+Y', 'name-version': 'Alt+N',
  'local-graph': 'Alt+L',
  'model-picker': 'Alt+/',
  'zoom-in': 'CommandOrControl+Alt+Plus',
  'zoom-out': 'CommandOrControl+Alt+-',
  zen: 'Alt+Z',
  copy: 'CommandOrControl+Alt+C',
  cut: 'CommandOrControl+Alt+X',
  paste: 'CommandOrControl+Alt+V',
  duplicate: 'CommandOrControl+Shift+D',
};
const isMac = process.platform === 'darwin';

describe('workspace shortcut chords', () => {
  it.each([
    ['CommandOrControl+Shift+N', 'New Window'],
    [closeWindowShortcut, 'Close Window'],
    [settingsShortcut, 'Settings'],
    ['CommandOrControl+Shift+S', 'Save As'],
    ['CommandOrControl+Z', 'Undo'],
    ['CommandOrControl+Shift+Z', 'Redo'],
    ['Control+Z', 'Fit Selection'],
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

  it('reserves Command-1 through Command-9 for panes on macOS only', () => {
    for (const digit of '123456789') {
      const accelerator = `CommandOrControl+${digit}`;
      expect(validateShortcut('chat', accelerator, defaultShortcuts, true)).toEqual({
        ok: false, error: 'That shortcut is reserved for Switch Pane.',
      });
      expect(validateShortcut('chat', accelerator, defaultWorkspaceShortcuts(false), false)).toEqual({ ok: true });
    }
    expect(validateShortcut('chat', 'CommandOrControl+0', defaultShortcuts, true)).toEqual({ ok: true });
    expect(validateShortcut('chat', 'CommandOrControl+Alt+1', defaultShortcuts, true)).toEqual({ ok: true });
  });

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
    expect(shortcutFromKey({ ...event, ctrlKey: true, key: 'c', code: 'KeyC' }, true)).toBe(defaultShortcuts.chat);
    expect(shortcutFromKey({ ...event, ctrlKey: true, shiftKey: true }, false)).toBe(defaultWorkspaceShortcuts(false).chat);
    expect(shortcutFromKey({ ...event, ctrlKey: true, altKey: true, key: '∆' }, true)).toBe('Control+Alt+J');
    expect(shortcutFromKey({ ...event, shiftKey: true, altKey: true, key: '!', code: 'Digit1' }, true)).toBe('Alt+Shift+1');
    expect(shortcutFromKey({ ...event, metaKey: true, key: '=', code: 'Equal' }, true)).toBe(defaultShortcuts['zoom-in']);
    expect(shortcutFromKey({ ...event, metaKey: true, shiftKey: true, key: '+', code: 'Equal' }, true))
      .toBe('CommandOrControl+Plus');
    expect(shortcutFromKey({ ...event, metaKey: true, altKey: true, key: '–', code: 'Minus' }, true))
      .toBe('CommandOrControl+Alt+-');
    expect(formatWorkspaceShortcut(defaultShortcuts.chat, true)).toBe('⌃C');
    expect(formatWorkspaceShortcut(defaultShortcuts.chat, true, true)).toBe('Control+C');
    expect(formatWorkspaceShortcut(defaultWorkspaceShortcuts(false).chat, false)).toBe('Ctrl+Shift+J');
    expect(formatWorkspaceShortcut('CommandOrControl+Plus', true)).toBe('⌘+');
    expect(formatWorkspaceShortcut('CommandOrControl+Plus', true, true)).toBe('Meta+plus');
    expect(defaultShortcuts.sidebar).toBe('Control+S');
    expect(shortcutFromKey({ ...event, ctrlKey: true, key: 's', code: 'KeyS' }, true)).toBe('Control+S');
    expect(shortcutFromKey({ ...event, metaKey: true, key: 's', code: 'KeyS' }, true)).toBe('CommandOrControl+S');
  });
});

describe('settings groups and search', () => {
  it('places every shortcut action in exactly one group, in the settings order', () => {
    const grouped = shortcutGroups.flatMap(({ actions }) => actions);
    expect([...grouped].sort()).toEqual([...shortcutActions].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(shortcutGroups.map(({ title, actions }) => [title, actions.map((action) => shortcutNames[action])])).toEqual([
      ['Workspace', ['New', 'Toggle Sidebar', 'Switch Whiteboard', 'Version History', 'Name Version']],
      ['View', ['Zoom In', 'Zoom Out', 'Local Graph', 'Zen Mode']],
      ['Edit', ['Copy', 'Cut', 'Paste', 'Duplicate']],
      ['AI', ['Open Chat', 'Add to Chat Context', 'Choose Model']],
    ]);
  });

  it('matches settings by every word of the query in the label or its keywords, ignoring case', () => {
    expect(matchesSettingsQuery('zen', ['Zen Mode'])).toBe(true);
    expect(matchesSettingsQuery('  MODE zen ', ['Zen Mode'])).toBe(true);
    expect(matchesSettingsQuery('tree force', ['Tree position force'])).toBe(true);
    expect(matchesSettingsQuery('engine', ['Tree layout', 'Layout engine'])).toBe(true);
    expect(matchesSettingsQuery('zen copy', ['Zen Mode'])).toBe(false);
    expect(matchesSettingsQuery('missing', ['Zen Mode'])).toBe(false);
    expect(matchesSettingsQuery('', ['Zen Mode'])).toBe(true);
  });

  it('assigns Zen Mode to Command-period and records and validates the period key', () => {
    expect(shortcutNames.zen).toBe('Zen Mode');
    expect(defaultShortcuts.zen).toBe('CommandOrControl+.');
    expect(validateShortcut('zen', defaultShortcuts.zen, defaultShortcuts, true)).toEqual({ ok: true });
    expect(validateShortcut('zen', 'CommandOrControl+Shift+.', defaultShortcuts, true)).toEqual({ ok: true });
    expect(validateShortcut('chat', defaultShortcuts.zen, defaultShortcuts, true)).toEqual({
      ok: false, error: 'That shortcut is already assigned to Zen Mode.',
    });
    const event = { key: '.', code: 'Period', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };
    expect(shortcutFromKey(event, true)).toBe(defaultShortcuts.zen);
    expect(shortcutFromKey({ ...event, shiftKey: true, key: '>' }, true)).toBe('CommandOrControl+Shift+.');
    expect(shortcutFromKey({ ...event, altKey: true, key: '≥' }, true)).toBe('CommandOrControl+Alt+.');
    expect(formatWorkspaceShortcut(defaultShortcuts.zen, true)).toBe('⌘.');
  });
});

describe('workspace shell IPC and menu', () => {
  let profile: string;
  const webContents = Object.assign(new EventEmitter(), {
    isDestroyed: vi.fn(() => false),
    mainFrame: {},
    session: { addWordToSpellCheckerDictionary: vi.fn(() => true) },
    send: vi.fn(),
    setIgnoreMenuShortcuts: vi.fn(),
    copy: vi.fn(),
    cut: vi.fn(),
    paste: vi.fn(),
  });
  const refreshMenu = vi.fn();
  const newBoard = vi.fn();
  const sendEdit = vi.fn();
  const target = Object.assign(new EventEmitter(), { isDestroyed: () => false, webContents, close: vi.fn() }) as unknown as BrowserWindow;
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
    webContents.session.addWordToSpellCheckerDictionary.mockReturnValue(true);
    webContents.removeAllListeners();
    target.removeAllListeners();
    profile = mkdtempSync(join(tmpdir(), 'whiteboard-workspace-shell-'));
  });
  afterEach(() => {
    vi.useRealTimers();
    rmSync(profile, { recursive: true, force: true });
  });

  it('learns validated words only from the trusted renderer and refreshes matching sessions', () => {
    setup();
    const other = { isDestroyed: () => false, session: {}, send: vi.fn() };
    vi.mocked(allWebContents.getAllWebContents).mockReturnValue([webContents, other] as never);
    for (const word of ['', 'two words', 'a\n', 'a'.repeat(129), 'a\u200bb']) {
      expect(() => invoke(channels.learnSpelling, word)).toThrow('Invalid spelling word');
    }
    expect(() => invokeFrom({ sender: webContents } as unknown as IpcMainInvokeEvent, channels.learnSpelling, 'customname')).toThrow('Invalid spelling word');
    expect(webContents.session.addWordToSpellCheckerDictionary).not.toHaveBeenCalled();
    expect(invoke(channels.learnSpelling, 'customname')).toBeUndefined();
    expect(webContents.session.addWordToSpellCheckerDictionary).toHaveBeenCalledExactlyOnceWith('customname');
    expect(webContents.send).toHaveBeenCalledWith(channels.spellingChanged, 'customname');
    expect(other.send).not.toHaveBeenCalled();
  });

  it('does not broadcast a failed dictionary write and ignores context from other frames', () => {
    const shell = setup();
    shell.attachSpellingContext(target);
    webContents.emit('context-menu', {}, { isEditable: true, frame: {}, misspelledWord: 'wrongframe', x: 1, y: 2 });
    expect(webContents.send).not.toHaveBeenCalled();
    webContents.session.addWordToSpellCheckerDictionary.mockReturnValue(false);
    expect(() => invoke(channels.learnSpelling, 'unknownword')).toThrow('Could not add');
    expect(webContents.send).not.toHaveBeenCalled();
    webContents.emit('context-menu', {}, { isEditable: true, frame: webContents.mainFrame, misspelledWord: 'unknownword', x: 1, y: 2 });
    expect(webContents.send).toHaveBeenCalledWith(channels.spellingContext, { word: 'unknownword', x: 1, y: 2 });
  });

  it('keeps native macOS chrome and routes workspace menu items', () => {
    if (isMac) {
      expect(workspaceWindowOptions).toMatchObject({ titleBarStyle: 'hiddenInset', fullscreenable: true, simpleFullscreen: false });
    }
    const menu = setup();
    expect(invoke(channels.getShortcuts)).toEqual(defaultShortcuts);
    const items = [menu.newItem(newBoard), menu.switcherItem(), ...menu.viewItems(), ...menu.clipboardItems(), menu.settingsItem()];
    expect(items.map(({ accelerator }) => accelerator)).toEqual([
      defaultShortcuts.new, defaultShortcuts.switcher, defaultShortcuts.sidebar, defaultShortcuts.chat,
      defaultShortcuts['local-graph'], defaultShortcuts['model-picker'], defaultShortcuts.history, defaultShortcuts['name-version'],
      defaultShortcuts['zoom-in'], defaultShortcuts['zoom-out'], undefined, defaultShortcuts.zen, defaultShortcuts.copy,
      defaultShortcuts.cut, defaultShortcuts.paste,
      settingsShortcut,
    ]);
    for (const item of items) Reflect.apply(item.click!, undefined, []);
    expect(newBoard).toHaveBeenCalledTimes(1);
    expect(webContents.send.mock.calls.filter(([channel]) => channel !== channels.shortcutConsumed)).toEqual(
      [
        [channels.toggle, 'switcher'], [channels.toggle, 'sidebar'], [channels.toggle, 'chat'], [channels.toggle, 'local-graph'],
        [channels.toggle, 'model-picker'], [channels.toggle, 'history'], [channels.toggle, 'name-version'], [channels.toggle, 'zoom-in'],
        [channels.toggle, 'zoom-out'], [channels.toggle, 'typewriter'], [channels.toggle, 'zen'], [channels.toggle, 'copy', 'copy'],
        [channels.toggle, 'cut', 'cut'], [channels.toggle, 'paste', 'paste'], [channels.toggle, 'settings'],
      ],
    );
  });

  it('persists assignments and updates the renderer, menus and key routing immediately', () => {
    const menu = setup();
    menu.attachShortcuts(target, newBoard, sendEdit);
    for (const action of shortcutActions) expect(change(action, customShortcuts[action])).toEqual({ ok: true });

    expect(refreshMenu).toHaveBeenCalledTimes(shortcutActions.length);
    expect(menu.newItem(newBoard).accelerator).toBe(customShortcuts.new);
    expect(menu.switcherItem().accelerator).toBe(customShortcuts.switcher);
    expect(menu.objectItems().find(({ id }) => id === 'add-chat-context')?.accelerator).toBe(customShortcuts['add-chat-context']);
    expect(menu.viewItems().map(({ accelerator }) => accelerator)).toEqual([
      customShortcuts.sidebar, customShortcuts.chat, customShortcuts['local-graph'], customShortcuts['model-picker'], customShortcuts.history, customShortcuts['name-version'], customShortcuts['zoom-in'], customShortcuts['zoom-out'], undefined, customShortcuts.zen,
    ]);
    expect(menu.clipboardItems().map(({ accelerator }) => accelerator)).toEqual([
      customShortcuts.copy, customShortcuts.cut, customShortcuts.paste,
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
    expect(webContents.send.mock.calls.filter(([channel]) => channel !== channels.shortcutConsumed)).toEqual([]);

    expect(keyDown('L', 'KeyL', { shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('K', 'KeyK', { meta: false, control: false, alt: true, shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('G', 'KeyG', { shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('+', 'Equal', { alt: true, shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('-', 'Minus', { alt: true })).toHaveBeenCalledTimes(1);
    expect(newBoard).toHaveBeenCalledTimes(1);
    expect(webContents.send.mock.calls.filter(([channel]) => channel !== channels.shortcutConsumed)).toEqual(
      ['switcher', 'chat', 'zoom-in', 'zoom-out'].map((command) => [channels.toggle, command]),
    );

    setup();
    expect(invoke(channels.getShortcuts)).toEqual(customShortcuts);
  });

  it('routes default canvas zoom aliases and Settings while consuming duplicate menu and browser actions', () => {
    setup().attachShortcuts(target, newBoard, sendEdit);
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
    expect(webContents.send.mock.calls.filter(([channel]) => channel !== channels.shortcutConsumed)).toEqual(
      ['zoom-in', 'zoom-in', 'zoom-in', 'zoom-out', 'settings'].map((command) => [channels.toggle, command]),
    );
  });

  it('dispatches tagged Undo and Redo repeats while forwarding native key events', () => {
    setup().attachShortcuts(target, newBoard, sendEdit);
    for (const shift of [false, true]) {
      for (const isAutoRepeat of [false, true, true]) {
        expect(keyDown('z', 'KeyZ', { shift, isAutoRepeat })).not.toHaveBeenCalled();
        expect(webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true);
      }
    }
    expect(sendEdit.mock.calls).toEqual([
      ['undo', expect.any(String)], ['undo', expect.any(String)],
      ['redo', expect.any(String)], ['redo', expect.any(String)],
    ]);
    expect(keyDown('s', 'KeyS')).not.toHaveBeenCalled();
    expect(webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false);
    expect(webContents.send.mock.calls.filter(([channel]) => channel !== channels.shortcutConsumed)).toEqual([]);
  });

  it.each(['action key', 'modifier key', 'modifier change', 'blur', 'mouse', 'recording', 'navigation', 'renderer loss', 'destruction'])(
    'cancels accelerated history repeats on %s and rejects stale deliveries', (reason) => {
      vi.useFakeTimers();
      const menu = setup();
      menu.attachShortcuts(target, newBoard, sendEdit);
      keyDown('z', 'KeyZ');
      vi.advanceTimersByTime(100);
      keyDown('z', 'KeyZ', { isAutoRepeat: true });
      vi.advanceTimersByTime(40);
      keyDown('z', 'KeyZ', { isAutoRepeat: true });
      const holdId = sendEdit.mock.calls.at(-1)![1] as string;
      expect(holdId).toEqual(expect.any(String));
      expect(menu.isActiveRepeat(target.webContents, holdId)).toBe(true);
      vi.advanceTimersByTime(72);
      expect(sendEdit.mock.calls.length).toBeGreaterThan(3);
      if (reason === 'action key') keyDown('z', 'KeyZ', { type: 'keyUp' });
      else if (reason === 'modifier key') keyDown(isMac ? 'Meta' : 'Control', isMac ? 'MetaLeft' : 'ControlLeft', { type: 'keyUp', meta: false, control: false });
      else if (reason === 'modifier change') keyDown('Shift', 'ShiftLeft', { shift: true });
      else if (reason === 'blur') target.emit('blur');
      else if (reason === 'mouse') webContents.emit('before-mouse-event', {}, { type: 'mouseDown' });
      else if (reason === 'recording') invoke(channels.setShortcutRecording, true);
      else if (reason === 'navigation') webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
      else if (reason === 'renderer loss') webContents.emit('render-process-gone');
      else webContents.emit('destroyed');
      expect(menu.isActiveRepeat(target.webContents, holdId)).toBe(false);
      const count = sendEdit.mock.calls.length;
      vi.advanceTimersByTime(500);
      keyDown('z', 'KeyZ', { isAutoRepeat: true });
      expect(sendEdit).toHaveBeenCalledTimes(count);
      if (reason === 'recording') invoke(channels.setShortcutRecording, false);
      if (reason === 'destruction' || reason === 'renderer loss' || reason === 'navigation') return;
      keyDown('z', 'KeyZ');
      expect(sendEdit).toHaveBeenCalledTimes(count);
      keyDown('z', 'KeyZ', { isAutoRepeat: true });
      const nextId = sendEdit.mock.calls.at(-1)![1] as string;
      expect(nextId).not.toBe(holdId);
      expect(menu.isActiveRepeat(target.webContents, nextId)).toBe(true);
      expect(menu.isActiveRepeat(target.webContents, holdId)).toBe(false);
    },
  );

  it('preserves history recording, composition, modifier and keyup guards', () => {
    setup().attachShortcuts(target, newBoard, sendEdit);
    for (const shift of [false, true]) {
      for (const isAutoRepeat of [false, true]) {
        for (const extra of [{ isComposing: true }, { type: 'keyUp' }, { alt: true }]) {
          expect(keyDown('z', 'KeyZ', { shift, isAutoRepeat, ...extra })).not.toHaveBeenCalled();
        }
        if (isMac) {
          expect(keyDown('z', 'KeyZ', { shift, isAutoRepeat, meta: false, control: true })).not.toHaveBeenCalled();
          expect(keyDown('z', 'KeyZ', { shift, isAutoRepeat, control: true })).not.toHaveBeenCalled();
        }
      }
    }
    invoke(channels.setShortcutRecording, true);
    for (const shift of [false, true]) {
      for (const isAutoRepeat of [false, true]) {
        expect(keyDown('z', 'KeyZ', { shift, isAutoRepeat })).not.toHaveBeenCalled();
      }
    }
    expect(sendEdit).not.toHaveBeenCalled();
  });

  it.each([false, true])('repeats zoom and duplicate with remapped bindings %s', (remapped) => {
    setup().attachShortcuts(target, newBoard, sendEdit);
    if (remapped) {
      for (const action of ['zoom-in', 'zoom-out', 'duplicate'] as const) {
        expect(change(action, customShortcuts[action])).toEqual({ ok: true });
      }
    }
    webContents.send.mockClear();
    for (const isAutoRepeat of [false, true, true]) {
      expect(keyDown(remapped ? '+' : '=', 'Equal', { alt: remapped, shift: remapped, isAutoRepeat })).toHaveBeenCalledOnce();
    }
    for (const isAutoRepeat of [false, true, true]) {
      expect(keyDown('-', 'Minus', { alt: remapped, isAutoRepeat })).toHaveBeenCalledOnce();
    }
    for (const isAutoRepeat of [false, true, true]) {
      expect(keyDown('d', 'KeyD', { shift: remapped, isAutoRepeat })).toHaveBeenCalledOnce();
    }
    expect(webContents.send.mock.calls.filter(([channel]) => channel === channels.toggle)).toEqual(
      ['zoom-in', 'zoom-out', 'duplicate'].flatMap(command => Array.from({ length: 3 }, () => [channels.toggle, command])),
    );
  });

  it('consumes single-shot command repeats and leaves typing and deletion untouched', () => {
    setup().attachShortcuts(target, newBoard, sendEdit);
    for (const [key, code] of [['.', 'Period'], [',', 'Comma'], ['w', 'KeyW'], ['n', 'KeyN'], ['v', 'KeyV']]) {
      for (const isAutoRepeat of [false, true, true]) {
        expect(keyDown(key, code, { isAutoRepeat })).toHaveBeenCalledOnce();
      }
    }
    expect(webContents.send.mock.calls.filter(([channel]) => channel === channels.toggle)).toEqual([
      [channels.toggle, 'zen'], [channels.toggle, 'settings'], [channels.toggle, 'close-pane'], [channels.toggle, 'paste', 'paste'],
    ]);
    expect(newBoard).toHaveBeenCalledOnce();
    for (const key of ['a', 'Backspace', 'Delete']) {
      for (const isAutoRepeat of [false, true]) {
        expect(keyDown(key, key === 'a' ? 'KeyA' : key, { meta: false, control: false, isAutoRepeat })).not.toHaveBeenCalled();
      }
    }
  });

  it.skipIf(!isMac)('routes native macOS Control-S to the Air navigator and leaves Command-S for Save', () => {
    setup().attachShortcuts(target, newBoard, sendEdit);
    webContents.send.mockClear();
    const controlS = keyDown('s', 'KeyS', { meta: false, control: true });
    expect(controlS).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenCalledWith(channels.toggle, 'sidebar');
    webContents.send.mockClear();
    const commandS = keyDown('s', 'KeyS', { meta: true, control: false });
    expect(commandS).not.toHaveBeenCalled();
    expect(webContents.send.mock.calls.filter(([channel]) => channel !== channels.shortcutConsumed)).toEqual([]);
  });

  it.skipIf(!isMac)('lets pane number keys reach the renderer and dismisses hints for native shortcuts', () => {
    setup().attachShortcuts(target, newBoard, sendEdit);
    webContents.send.mockClear();
    expect(keyDown('2', 'Digit2')).not.toHaveBeenCalled();
    expect(webContents.send).toHaveBeenCalledWith(channels.shortcutConsumed);
    expect(webContents.send.mock.calls.some(([channel]) => channel === channels.toggle)).toBe(false);
    webContents.send.mockClear();
    keyDown('Meta', 'MetaLeft');
    expect(webContents.send).not.toHaveBeenCalled();
    keyDown('s', 'KeyS');
    expect(webContents.send).toHaveBeenCalledWith(channels.shortcutConsumed);
  });

  it('closes the native window once and leaves the pane shortcut separate', () => {
    setup().attachShortcuts(target, newBoard, sendEdit);
    expect(keyDown('W', 'KeyW', { shift: true })).toHaveBeenCalledTimes(1);
    expect(keyDown('W', 'KeyW', { shift: true, isAutoRepeat: true })).toHaveBeenCalledTimes(1);
    expect(target.close).toHaveBeenCalledTimes(1);
    expect(webContents.send.mock.calls.filter(([channel]) => channel === channels.toggle)).toEqual([]);
    expect(keyDown('w', 'KeyW')).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenCalledWith(channels.toggle, 'close-pane');
    expect(target.close).toHaveBeenCalledTimes(1);
  });

  it.each(['CommandOrControl+Shift+N', closeWindowShortcut])('migrates the reserved %s chord without resetting unrelated custom shortcuts', chord => {
    const custom = { ...defaultShortcuts, chat: chord, switcher: customShortcuts.switcher };
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ shortcuts: custom }));
    setup();
    expect(invoke(channels.getShortcuts)).toEqual({ ...custom, chat: defaultShortcuts.chat });
    expect(readSettings().shortcuts.switcher).toBe(customShortcuts.switcher);
  });

  it.skipIf(!isMac)('migrates a reserved pane-number binding without resetting unrelated custom shortcuts', () => {
    const custom = { ...defaultShortcuts, chat: 'CommandOrControl+2', switcher: customShortcuts.switcher };
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ shortcuts: custom }));
    setup();
    const migrated = invoke(channels.getShortcuts);
    expect(migrated).toEqual({ ...custom, chat: defaultShortcuts.chat });
    expect(readSettings().shortcuts).toEqual(migrated);
  });

  it('routes Zen Mode from its shortcut and a View checkbox that mirrors the renderer state', () => {
    const menu = setup();
    menu.attachShortcuts(target, newBoard, sendEdit);
    expect(keyDown('.', 'Period')).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'zen');
    const item = () => menu.viewItems().find(({ id }) => id === 'zen')!;
    expect(menu.viewItems().at(-1)?.id).toBe('zen');
    expect(item()).toMatchObject({ label: 'Zen Mode', type: 'checkbox', checked: false, accelerator: defaultShortcuts.zen });
    Reflect.apply(item().click!, undefined, []);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'zen');

    invoke(channels.setZen, true);
    expect(refreshMenu).toHaveBeenCalledTimes(1);
    expect(item().checked).toBe(true);
    invoke(channels.setZen, true);
    expect(refreshMenu).toHaveBeenCalledTimes(1);
    invoke(channels.setZen, false);
    expect(refreshMenu).toHaveBeenCalledTimes(2);
    expect(item().checked).toBe(false);
    expect(() => invoke(channels.setZen, 'yes')).toThrow();
    expect(() => invokeFrom({} as IpcMainInvokeEvent, channels.setZen, true)).toThrow();
    expect(refreshMenu).toHaveBeenCalledTimes(2);
  });

  it('projects the trusted renderer’s Typewriter preference into the View checkbox', () => {
    const menu = setup();
    menu.attachShortcuts(target, newBoard, sendEdit);
    const item = () => menu.viewItems().find(({ id }) => id === 'typewriter')!;
    expect(item()).toMatchObject({ label: 'Typewriter Mode', type: 'checkbox', checked: false });
    expect(item().accelerator).toBeUndefined();
    const clicked = { checked: true };
    Reflect.apply(item().click!, undefined, [clicked]);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'typewriter');
    expect(clicked.checked).toBe(false);
    expect(item().checked).toBe(false);

    invoke(channels.setTypewriter, true);
    invoke(channels.setTypewriter, true);
    expect(item().checked).toBe(true);
    expect(refreshMenu).toHaveBeenCalledTimes(1);
    for (const shift of [false, true]) {
      expect(keyDown('z', 'KeyZ', { shift })).not.toHaveBeenCalled();
      expect(keyDown('z', 'KeyZ', { shift, isAutoRepeat: true })).not.toHaveBeenCalled();
    }
    expect(sendEdit.mock.calls).toEqual([['undo', expect.any(String)], ['redo', expect.any(String)]]);
    expect(keyDown('Backspace', 'Backspace', { meta: false, control: false })).not.toHaveBeenCalled();
    expect(keyDown('Delete', 'Delete', { meta: false, control: false })).not.toHaveBeenCalled();
    expect(() => invoke(channels.setTypewriter, 'false')).toThrow();
    expect(() => invokeFrom({} as IpcMainInvokeEvent, channels.setTypewriter, false)).toThrow();
    expect(item().checked).toBe(true);
    invoke(channels.setTypewriter, false);
    expect(item().checked).toBe(false);
    expect(refreshMenu).toHaveBeenCalledTimes(2);
  });

  it('projects the live width state into the Edit radio group and routes both commands', () => {
    const menu = setup();
    const item = (id: string) => menu.objectItems().find((entry) => entry.id === id)!;
    function expectWidths(enabled: boolean, flexible: boolean, fixed: boolean) {
      expect(item('flexible-width')).toMatchObject({ label: 'Flexible Width', type: 'radio', enabled, checked: flexible });
      expect(item('fixed-width')).toMatchObject({ label: 'Fixed Width', type: 'radio', enabled, checked: fixed });
      expect(item('no-uniform-text-width')).toMatchObject({ label: 'Mixed Width', type: 'radio', visible: false, checked: !flexible && !fixed });
    }
    expectWidths(false, false, false);
    Reflect.apply(item('fixed-width').click!, undefined, []);
    expect(webContents.send.mock.calls.filter(([channel]) => channel !== channels.shortcutConsumed)).toEqual([]);

    invoke(channels.setTextWidthState, 'flexible');
    expectWidths(true, true, false);
    invoke(channels.setTextWidthState, 'fixed');
    expectWidths(true, false, true);
    invoke(channels.setTextWidthState, 'mixed');
    invoke(channels.setTextWidthState, 'mixed');
    expectWidths(true, false, false);
    expect(refreshMenu).toHaveBeenCalledTimes(3);

    for (const id of ['fixed-width', 'flexible-width']) {
      expect(item(id).accelerator).toBeUndefined();
      const checked = { checked: false };
      const getMenuItemById = vi.fn(() => checked);
      Reflect.apply(item(id).click!, undefined, [{ menu: { getMenuItemById } }]);
      expect(getMenuItemById).toHaveBeenCalledWith('no-uniform-text-width');
      expect(checked.checked).toBe(true);
      expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, id);
      expect(invoke(channels.setShortcut, id, 'Alt+F')).toMatchObject({ ok: false });
    }
    expect(invoke(channels.setShortcut, 'typewriter', 'Alt+T')).toMatchObject({ ok: false });
    for (const invalid of [undefined, 'fixed-width', true, { state: 'fixed' }]) {
      expect(() => invoke(channels.setTextWidthState, invalid)).toThrow();
    }
    expect(() => invokeFrom({} as IpcMainInvokeEvent, channels.setTextWidthState, 'fixed')).toThrow();
    expectWidths(true, false, false);
    invoke(channels.setTextWidthState, null);
    expectWidths(false, false, false);
    expect(refreshMenu).toHaveBeenCalledTimes(4);
    expect(readdirSync(profile)).toEqual([]);
  });

  it('derives a uniform or mixed state from only the supplied text targets', () => {
    expect(getTextWidthState([])).toBeNull();
    expect(getTextWidthState([{}, { width: undefined }])).toBe('flexible');
    expect(getTextWidthState([{ width: 100 }, { width: 200 }])).toBe('fixed');
    expect(getTextWidthState([{ width: 100 }, {}])).toBe('mixed');
    expect(getTextWidthState([{}, { width: 100 }])).toBe('mixed');
  });

  it('gives a profile saved before Zen Mode the default, or a free chord when it is taken', () => {
    const { zen: _zen, ...prior } = defaultShortcuts;
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ shortcuts: prior }));
    setup();
    expect(invoke(channels.getShortcuts)).toEqual(defaultShortcuts);
    expect(readSettings()).toEqual({ shortcuts: defaultShortcuts });

    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ shortcuts: { ...prior, chat: defaultShortcuts.zen } }));
    setup();
    const migrated = invoke(channels.getShortcuts) as WorkspaceShortcuts;
    expect(migrated.chat).toBe(defaultShortcuts.zen);
    expect(migrated.zen).toBe('CommandOrControl+Alt+Shift+.');
    expect(validateShortcut('zen', migrated.zen, migrated, isMac).ok).toBe(true);
    expect(readSettings()).toEqual({ shortcuts: migrated });
  });

  it('migrates the legacy chat binding on startup', () => {
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ chatShortcut: customShortcuts.chat }));
    const menu = setup();
    expect(menu.viewItems()[1].accelerator).toBe(customShortcuts.chat);
    expect(invoke(channels.getShortcuts)).toEqual({ ...defaultShortcuts, chat: customShortcuts.chat });
    expect(readSettings()).toEqual({ shortcuts: { ...defaultShortcuts, chat: customShortcuts.chat } });
  });

  it('routes Add to Chat Context through Edit and its platform chord', () => {
    const menu = setup();
    menu.attachShortcuts(target, newBoard, sendEdit);
    const item = menu.objectItems().find(({ id }) => id === 'add-chat-context')!;
    const accelerator = isMac ? 'CommandOrControl+Control+Shift+C' : 'CommandOrControl+Alt+Shift+C';
    expect(item).toMatchObject({ label: 'Add to Chat Context', accelerator });
    Reflect.apply(item.click!, undefined, []);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'add-chat-context');
    webContents.send.mockClear();
    expect(keyDown('C', 'KeyC', { control: true, alt: !isMac, shift: true })).toHaveBeenCalledOnce();
    expect(webContents.send.mock.calls.filter(([channel]) => channel === channels.toggle)).toEqual([[channels.toggle, 'add-chat-context']]);
  });

  it('keeps an old custom binding that already uses Add to Chat Context’s default', () => {
    const { 'add-chat-context': chord, ...prior } = defaultWorkspaceShortcuts(isMac);
    const stored = { ...prior, chat: chord, duplicate: customShortcuts.duplicate };
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ shortcuts: stored }));
    const menu = setup();
    const migrated = invoke(channels.getShortcuts) as WorkspaceShortcuts;
    expect(migrated).toMatchObject(stored);
    expect(migrated['add-chat-context']).not.toBe(chord);
    expect(menu.objectItems().find(({ id }) => id === 'add-chat-context')?.accelerator).toBe(migrated['add-chat-context']);
    expect(readSettings()).toEqual({ shortcuts: migrated });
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

  it.skipIf(!isMac)('migrates the old default chat chord and keeps Command+C for copy', () => {
    const shortcuts = { ...defaultShortcuts, chat: 'CommandOrControl+Shift+J', switcher: 'Alt+K' };
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({shortcuts}));
    const menu = setup();
    menu.attachShortcuts(target, newBoard, sendEdit);
    expect(readSettings().shortcuts).toEqual({ ...shortcuts, chat: 'Control+C' });
    expect(keyDown('c', 'KeyC', { meta: false, control: true })).toHaveBeenCalledOnce();
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'chat');
    expect(keyDown('c', 'KeyC')).toHaveBeenCalledOnce();
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'copy', 'copy');
  });

  it.skipIf(!isMac)('preserves a custom Control+C assignment when migrating the old chat chord', () => {
    const shortcuts = { ...defaultShortcuts, chat: 'CommandOrControl+Shift+J', switcher: 'Control+C' };
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({shortcuts}));
    setup();
    expect(invoke(channels.getShortcuts)).toEqual(shortcuts);
  });

  it('ignores a stored Plain Copy binding and leaves its old default chord free', () => {
    const stored = { ...defaultShortcuts, chat: 'CommandOrControl+Shift+C', 'plain-copy': 'CommandOrControl+Alt+Shift+C' };
    writeFileSync(join(profile, 'workspace-shell.json'), JSON.stringify({ shortcuts: stored }));
    const menu = setup();
    const expected = { ...defaultShortcuts, chat: 'CommandOrControl+Shift+C' };
    expect(invoke(channels.getShortcuts)).toEqual(expected);
    expect(menu.clipboardItems().map(({ id, label }) => [id, label])).toEqual([['copy', 'Copy'], ['cut', 'Cut'], ['paste', 'Paste']]);
    expect(menu.viewItems()[1].accelerator).toBe('CommandOrControl+Shift+C');
    expect(change('switcher', customShortcuts.switcher)).toEqual({ ok: true });
    expect(readSettings()).toEqual({ shortcuts: { ...expected, switcher: customShortcuts.switcher } });
  });

  it('routes canvas and native clipboard commands independently after remapping', () => {
    const menu = setup();
    menu.attachShortcuts(target, newBoard, sendEdit);
    expect(keyDown('c', 'KeyC')).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'copy', 'copy');

    expect(change('copy', customShortcuts.copy)).toEqual({ ok: true });
    expect(change('cut', defaultShortcuts.copy)).toEqual({ ok: true });
    expect(keyDown('©', 'KeyC', { alt: true })).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'copy');
    expect(keyDown('c', 'KeyC')).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'cut', 'copy');
    expect(keyDown('x', 'KeyX')).toHaveBeenCalledTimes(1);
    expect(webContents.send).toHaveBeenLastCalledWith(channels.toggle, 'native-edit', 'cut');
    Reflect.apply(menu.clipboardItems()[1].click!, undefined, []);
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
    menu.attachShortcuts(target, newBoard, sendEdit);
    invoke(channels.setShortcutRecording, true);
    expect(webContents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true);
    expect(keyDown('n', 'KeyN')).not.toHaveBeenCalled();
    expect(keyDown(',', 'Comma')).not.toHaveBeenCalled();
    expect(keyDown('+', 'Equal', { shift: true })).not.toHaveBeenCalled();
    Reflect.apply(menu.switcherItem().click!, undefined, []);
    Reflect.apply(menu.newItem(newBoard).click!, undefined, []);
    expect(newBoard).not.toHaveBeenCalled();
    expect(webContents.send.mock.calls.filter(([channel]) => channel !== channels.shortcutConsumed)).toEqual([]);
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
