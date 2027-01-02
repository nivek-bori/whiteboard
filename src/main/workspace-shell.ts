import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ipcMain, webContents } from 'electron';
import type { BrowserWindow, BrowserWindowConstructorOptions, IpcMainInvokeEvent, MenuItemConstructorOptions, WebContents } from 'electron';
import {
  clipboardActions, closeWindowShortcut, defaultWorkspaceShortcuts, isClipboardAction, isNativeEditAction, isPaneShortcut, matchesShortcut, nativeEditForChord,
  settingsShortcut, shortcutActions, shortcutFromKey, shortcutNames, validateShortcut, workspaceShellChannels,
} from '../shared/workspace-shell';
import type { ChatShortcutResult, NativeEditAction, ShortcutAction, TextWidthState, WorkspaceShortcuts, WorkspaceToggle } from '../shared/workspace-shell';

const isMac = process.platform === 'darwin';
const modifierKeys = new Set(['Meta', 'Control', 'Alt', 'Shift', 'AltGraph']);
const settingsFilename = 'workspace-shell.json';
const pageZoomShortcuts = new Set(['CommandOrControl+=', 'CommandOrControl+Plus', 'CommandOrControl+-', 'CommandOrControl+0']);

export const workspaceWindowOptions: BrowserWindowConstructorOptions = isMac ? {
  titleBarStyle: 'hiddenInset',
  trafficLightPosition: { x: 15, y: 13 },
  fullscreenable: true,
  simpleFullscreen: false,
} : {};

function readShortcuts(userData: string): WorkspaceShortcuts {
  const defaults = { ...defaultWorkspaceShortcuts(isMac) };
  try {
    const settings = JSON.parse(readFileSync(join(userData, settingsFilename), 'utf8')) as {
      chatShortcut?: unknown;
      shortcuts?: Partial<Record<ShortcutAction, unknown>>;
    } | null;
    const stored = settings?.shortcuts ??
      (typeof settings?.chatShortcut === 'string' ? { chat: settings.chatShortcut } : null);
    if (!stored) return defaults;
    const candidate = { ...defaults };
    for (const action of shortcutActions) {
      if (!Object.hasOwn(stored, action)) continue;
      const value = stored[action];
      if (typeof value !== 'string') return defaults;
      candidate[action] = value;
    }
    const displaced = shortcutActions.filter(action => candidate[action] === 'CommandOrControl+Shift+N' ||
      candidate[action] === closeWindowShortcut || (isMac && isPaneShortcut(candidate[action])));
    for (const action of displaced) {
      const alternatives = [defaults[action], ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(key => `CommandOrControl+Alt+Shift+${key}`)];
      const replacement = alternatives.find(value => validateShortcut(action, value, candidate, isMac).ok);
      if (replacement) candidate[action] = replacement;
    }
    // Only these defaults were introduced after the original workspace bindings.
    const addedActions = [...clipboardActions, 'local-graph', 'model-picker', 'history', 'name-version', 'sidebar', 'duplicate', 'zen', 'add-chat-context'] as const;
    let migratedChat = false;
    if (isMac && (!Object.hasOwn(stored, 'chat') || candidate.chat === 'CommandOrControl+Shift+J')) {
      const previous = candidate.chat;
      const fallback = 'CommandOrControl+Shift+J';
      const alternatives = [defaults.chat, fallback, ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(key => `CommandOrControl+Alt+Shift+${key}`)];
      candidate.chat = alternatives.find(value => validateShortcut('chat', value, candidate, isMac).ok) ?? previous;
      migratedChat = candidate.chat !== previous || !Object.hasOwn(stored, 'chat');
    }
    const missingActions = addedActions.filter((action) => !Object.hasOwn(stored, action));
    for (const action of missingActions) {
      if (validateShortcut(action, candidate[action], candidate, isMac).ok) continue;
      // Preserve older bindings when they already use a newly added shortcut default.
      const fallbackKeys = [defaults[action].slice(-1), ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
      const fallback = fallbackKeys.map((key) => `CommandOrControl+Alt+Shift+${key}`)
        .find((value) => validateShortcut(action, value, candidate, isMac).ok);
      if (fallback) candidate[action] = fallback;
    }
    if (!shortcutActions.every((action) => validateShortcut(action, candidate[action], candidate, isMac).ok)) {
      return defaults;
    }
    if (missingActions.length || displaced.length || migratedChat) {
      try { writeShortcuts(userData, candidate); } catch { /* Use the migrated bindings for this session. */ }
    }
    return candidate;
  } catch { /* A missing or invalid preference uses the default. */ }
  return defaults;
}

function writeShortcuts(userData: string, shortcuts: WorkspaceShortcuts) {
  mkdirSync(userData, { recursive: true });
  const temporary = join(userData, `.workspace-shell-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify({ shortcuts }), { flag: 'wx', mode: 0o600 });
    renameSync(temporary, join(userData, settingsFilename));
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* Preserve the original write error. */ }
    throw error;
  }
}

interface ShortcutRepeat {
  holdId: string;
  modifiers: number;
  previous?: number;
  timer?: ReturnType<typeof setTimeout>;
}

interface WorkspaceShellOptions {
  ipc?: Electron.IpcMain;
  userData: string;
  window: () => BrowserWindow | null;
  trusted: (event: IpcMainInvokeEvent) => boolean;
  refreshMenu: () => void;
}

export function initWorkspaceShell({ ipc = ipcMain, userData, window, trusted, refreshMenu }: WorkspaceShellOptions) {
  let shortcuts = readShortcuts(userData);
  let recording: WebContents | null = null;
  let zen = false;
  let typewriter = false;
  let textWidthState: TextWidthState = null;
  const watched = new WeakSet<WebContents>();
  const ignoredHistoryMenus = new WeakSet<WebContents>();
  const repeatsByContents = new WeakMap<WebContents, Map<string, ShortcutRepeat>>();

  function ignoreHistoryMenu(contents: WebContents, ignore: boolean) {
    if (ignoredHistoryMenus.has(contents) === ignore) return;
    if (ignore) ignoredHistoryMenus.add(contents);
    else ignoredHistoryMenus.delete(contents);
    if (contents !== recording && !contents.isDestroyed()) contents.setIgnoreMenuShortcuts(ignore);
  }

  function stopRepeats(contents: WebContents) {
    ignoreHistoryMenu(contents, false);
    const repeats = repeatsByContents.get(contents);
    if (!repeats) return;
    for (const repeat of repeats.values()) clearTimeout(repeat.timer);
    repeats.clear();
  }

  function stopRecording(contents: WebContents) {
    if (recording !== contents) return;
    recording = null;
    if (!contents.isDestroyed()) contents.setIgnoreMenuShortcuts(false);
  }

  function toggle(command: WorkspaceToggle, nativeEdit?: NativeEditAction) {
    const target = window();
    if (!target || target.isDestroyed() || target.webContents === recording) return;
    if (nativeEdit) target.webContents.send(workspaceShellChannels.toggle, command, nativeEdit);
    else target.webContents.send(workspaceShellChannels.toggle, command);
  }

  ipc.handle(workspaceShellChannels.getShortcuts, (event) => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    return shortcuts;
  });

  ipc.handle(workspaceShellChannels.setShortcut, (event, action: unknown, value: unknown): ChatShortcutResult => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    if (typeof action !== 'string' || !Object.hasOwn(shortcutNames, action)) {
      return { ok: false, error: 'Unknown shortcut action.' };
    }
    const binding = action as ShortcutAction;
    const result = validateShortcut(binding, value, shortcuts, isMac);
    if (!result.ok || typeof value !== 'string' || value === shortcuts[binding]) return result;
    const next = { ...shortcuts, [binding]: value };
    try {
      writeShortcuts(userData, next);
    } catch {
      return { ok: false, error: 'Couldn’t save the shortcut. Try again.' };
    }
    shortcuts = next;
    refreshMenu();
    event.sender.send(workspaceShellChannels.shortcutsChanged, shortcuts);
    return result;
  });

  ipc.handle(workspaceShellChannels.setZen, (event, value: unknown) => {
    if (!trusted(event) || typeof value !== 'boolean') throw new Error('Whiteboard renderer unavailable.');
    if (value === zen) return;
    zen = value;
    refreshMenu();
  });

  ipc.handle(workspaceShellChannels.setTypewriter, (event, value: unknown) => {
    if (!trusted(event) || typeof value !== 'boolean') throw new Error('Whiteboard renderer unavailable.');
    if (value === typewriter) return;
    typewriter = value;
    refreshMenu();
  });

  ipc.handle(workspaceShellChannels.setTextWidthState, (event, value: unknown) => {
    if (!trusted(event) || (value !== null && value !== 'fixed' && value !== 'flexible' && value !== 'mixed')) {
      throw new Error('Whiteboard renderer unavailable.');
    }
    if (value === textWidthState) return;
    textWidthState = value;
    refreshMenu();
  });

  ipc.handle(workspaceShellChannels.setShortcutRecording, (event, value: unknown) => {
    if (!trusted(event) || typeof value !== 'boolean') throw new Error('Whiteboard renderer unavailable.');
    const contents = event.sender;
    if (!value) {
      stopRecording(contents);
      return;
    }
    if (recording && recording !== contents) stopRecording(recording);
    if (!watched.has(contents)) {
      watched.add(contents);
      contents.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) stopRecording(contents);
      });
      contents.on('render-process-gone', () => stopRecording(contents));
      contents.once('destroyed', () => {
        if (recording === contents) recording = null;
      });
    }
    recording = contents;
    stopRepeats(contents);
    contents.setIgnoreMenuShortcuts(true);
  });

  ipc.handle(workspaceShellChannels.nativeEdit, (event, action: unknown) => {
    if (!trusted(event) || !isNativeEditAction(action)) throw new Error('Whiteboard renderer unavailable.');
    if (event.sender !== recording) event.sender[action]();
  });

  ipc.handle(workspaceShellChannels.learnSpelling, (event, word: unknown) => {
    if (!trusted(event) || typeof word !== 'string' || !word || word.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(word)) {
      throw new Error('Invalid spelling word.');
    }
    if (!event.sender.session.addWordToSpellCheckerDictionary(word)) {
      throw new Error('Could not add the word to the macOS dictionary.');
    }
    for (const contents of webContents.getAllWebContents()) {
      if (!contents.isDestroyed() && contents.session === event.sender.session) contents.send(workspaceShellChannels.spellingChanged, word);
    }
  });

  return {
    refreshPreferences() {
      shortcuts = readShortcuts(userData);
      window()?.webContents.send(workspaceShellChannels.shortcutsChanged, shortcuts);
    },
    attachSpellingContext(target: BrowserWindow) {
      const contents = target.webContents;
      contents.on('context-menu', (_event, params) => {
        if (target.isDestroyed() || window() !== target || !params.isEditable || params.frame !== contents.mainFrame) return;
        const context = { word: params.misspelledWord, x: params.x, y: params.y };
        contents.send(workspaceShellChannels.spellingContext, context);
      });
    },
    isActiveRepeat(contents: WebContents, holdId: string) {
      if (contents === recording || contents.isDestroyed()) return false;
      return [...(repeatsByContents.get(contents)?.values() ?? [])].some(repeat => repeat.holdId === holdId);
    },
    attachShortcuts(target: BrowserWindow, newBoard: () => void, sendEdit: (action: 'undo' | 'redo', holdId: string) => void) {
      const contents = target.webContents;
      const repeats = new Map<string, ShortcutRepeat>();
      repeatsByContents.set(contents, repeats);
      const cancelRepeats = () => stopRepeats(contents);
      target.on('blur', cancelRepeats);
      contents.on('blur', cancelRepeats);
      contents.on('before-mouse-event', (_event, mouse) => {
        if (mouse.type === 'mouseDown') cancelRepeats();
      });
      contents.on('did-start-navigation', details => {
        if (details.isMainFrame) cancelRepeats();
      });
      contents.on('render-process-gone', cancelRepeats);
      contents.once('destroyed', cancelRepeats);
      contents.on('before-input-event', (event, key) => {
        const modifiers = Number(key.meta) | Number(key.control) << 1 | Number(key.alt) << 2 | Number(key.shift) << 3;
        for (const [code, repeat] of repeats) {
          if (repeat.modifiers !== modifiers ||
              (key.type === 'keyUp' && (key.code === code || modifierKeys.has(key.key)))) {
            clearTimeout(repeat.timer);
            repeats.delete(code);
          }
        }
        if (recording === contents) return;
        if (key.type !== 'keyDown' || key.isComposing) {
          ignoreHistoryMenu(contents, false);
          return;
        }
        const chord = shortcutFromKey({
          key: key.key, code: key.code, metaKey: key.meta, ctrlKey: key.control,
          altKey: key.alt, shiftKey: key.shift,
        }, isMac);
        if (key.meta && !['Meta', 'Control', 'Alt', 'Shift'].includes(key.key)) {
          target.webContents.send(workspaceShellChannels.shortcutConsumed);
        }
        const history = chord === 'CommandOrControl+Z' || chord === 'CommandOrControl+Shift+Z';
        ignoreHistoryMenu(contents, history);
        if (history) {
          const action = chord === 'CommandOrControl+Z' ? 'undo' : 'redo';
          repeatAction(key.code, modifiers, key.isAutoRepeat, holdId => sendEdit(action, holdId), false);
          return;
        }
        // These are handled against the live pane geometry in the renderer.
        if (isMac && isPaneShortcut(chord)) return;
        const nativeEdit = nativeEditForChord(chord);
        const command = chord === 'CommandOrControl+W' ? 'close-pane'
          : chord === closeWindowShortcut ? 'close-window'
          : chord === settingsShortcut ? 'settings'
          : shortcutActions.find((action) => matchesShortcut(action, shortcuts[action], chord));
        if (!command && !nativeEdit && !pageZoomShortcuts.has(chord)) return;
        // Consume workspace accelerators and keep Chromium's page zoom inactive.
        // Electron also suppresses the corresponding menu accelerator.
        event.preventDefault();
        if (command === 'zoom-in' || command === 'zoom-out' || command === 'duplicate') {
          repeatAction(key.code, modifiers, key.isAutoRepeat, () => toggle(command));
          return;
        }
        if (key.isAutoRepeat) return;
        if (command === 'new') newBoard();
        else if (command === 'close-window') target.close();
        else if (command) toggle(command, isClipboardAction(command) ? nativeEdit : undefined);
        else if (nativeEdit) toggle('native-edit', nativeEdit);
      });

      function repeatAction(code: string, modifiers: number, isAutoRepeat: boolean, action: (holdId: string) => void, dispatchInitial = true) {
        const repeat = repeats.get(code);
        if (!isAutoRepeat) {
          clearTimeout(repeat?.timer);
          const holdId = randomUUID();
          repeats.set(code, { holdId, modifiers });
          if (dispatchInitial) action(holdId);
          return;
        }
        if (!repeat || repeat.timer) return;
        const now = performance.now();
        action(repeat.holdId);
        if (repeat.previous === undefined) {
          repeat.previous = now;
          return;
        }
        const interval = now - repeat.previous;
        repeat.previous = now;
        if (interval < 8 || interval > 500) return;
        const fasterInterval = Math.max(1, Math.round(interval * 0.9));
        const tick = () => {
          if (repeats.get(code) !== repeat || contents === recording) return;
          action(repeat.holdId);
          repeat.timer = setTimeout(tick, fasterInterval);
        };
        repeat.timer = setTimeout(tick, fasterInterval);
      }
    },
    closePaneItem: (): MenuItemConstructorOptions => ({
      label: 'Close Pane', accelerator: 'CommandOrControl+W', click: () => toggle('close-pane'),
    }),
    objectItems: (): MenuItemConstructorOptions[] => [
      { id: 'duplicate', label: 'Duplicate', accelerator: shortcuts.duplicate, click: () => toggle('duplicate') },
      { type: 'separator' },
      // Electron requires a checked item in each radio group, even when neither visible choice applies.
      { id: 'no-uniform-text-width', label: 'Mixed Width', type: 'radio', visible: false, enabled: false, checked: textWidthState === null || textWidthState === 'mixed' },
      ...(['flexible', 'fixed'] as const).map((mode): MenuItemConstructorOptions => ({
        id: `${mode}-width`,
        label: mode === 'flexible' ? 'Flexible Width' : 'Fixed Width',
        type: 'radio',
        enabled: textWidthState !== null,
        checked: textWidthState === mode,
        click: (item) => {
          const selectedId = textWidthState === 'fixed' || textWidthState === 'flexible'
            ? `${textWidthState}-width` : 'no-uniform-text-width';
          const selected = item?.menu?.getMenuItemById(selectedId);
          if (selected) selected.checked = true;
          if (textWidthState !== null) toggle(`${mode}-width`);
        },
      })),
      { type: 'separator' },
      { id: 'prohibit-ai', label: 'Prohibit AI', click: () => toggle('prohibit-ai') },
      { id: 'allow-ai', label: 'Allow AI', click: () => toggle('allow-ai') },
      {
        id: 'add-chat-context', label: shortcutNames['add-chat-context'], accelerator: shortcuts['add-chat-context'],
        click: () => toggle('add-chat-context'),
      },
    ],
    clipboardItems: (): MenuItemConstructorOptions[] => clipboardActions.map((action) => ({
      id: action,
      label: shortcutNames[action],
      accelerator: shortcuts[action],
      click: () => toggle(action, isNativeEditAction(action) ? action : undefined),
    })),
    viewItems: (): MenuItemConstructorOptions[] => [...(['sidebar', 'chat', 'local-graph', 'model-picker', 'history', 'name-version', 'zoom-in', 'zoom-out'] as const).map((action): MenuItemConstructorOptions => ({
      id: action === 'chat' ? 'toggle-codex-sidebar' : action,
      label: shortcutNames[action],
      accelerator: shortcuts[action],
      click: () => toggle(action),
    })), {
      id: 'typewriter', label: 'Typewriter Mode', type: 'checkbox', checked: typewriter,
      click: (item) => {
        if (item) item.checked = typewriter;
        toggle('typewriter');
      },
    }, {
      id: 'zen', label: shortcutNames.zen, type: 'checkbox', checked: zen, accelerator: shortcuts.zen, click: () => toggle('zen'),
    }],
    switcherItem: (): MenuItemConstructorOptions => ({
      id: 'switch-whiteboard',
      label: shortcutNames.switcher,
      accelerator: shortcuts.switcher,
      click: () => toggle('switcher'),
    }),
    settingsItem: (): MenuItemConstructorOptions => ({
      id: 'workspace-settings',
      label: 'Settings…',
      accelerator: settingsShortcut,
      click: () => toggle('settings'),
    }),
    newItem: (newBoard: () => void): MenuItemConstructorOptions => ({
      id: 'new-whiteboard',
      label: shortcutNames.new,
      accelerator: shortcuts.new,
      click: () => {
        if (recording && recording === window()?.webContents) return;
        newBoard();
      },
    }),
  };
}
import { randomUUID } from 'node:crypto';
