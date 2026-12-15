import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ipcMain } from 'electron';
import type { BrowserWindow, BrowserWindowConstructorOptions, IpcMainInvokeEvent, MenuItemConstructorOptions, WebContents } from 'electron';
import {
  clipboardActions, defaultWorkspaceShortcuts, isClipboardAction, isNativeEditAction, matchesShortcut, nativeEditForChord,
  settingsShortcut, shortcutActions, shortcutFromKey, shortcutNames, validateShortcut, workspaceShellChannels,
} from '../shared/workspace-shell';
import type { ChatShortcutResult, NativeEditAction, ShortcutAction, WorkspaceShortcuts, WorkspaceToggle } from '../shared/workspace-shell';

const isMac = process.platform === 'darwin';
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
    // Only these defaults were introduced after the original workspace bindings.
    const addedActions = [...clipboardActions, 'tree', 'local-graph', 'model-picker', 'history', 'name-version', 'sidebar'] as const;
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
    if (missingActions.length) {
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

interface WorkspaceShellOptions {
  userData: string;
  window: () => BrowserWindow | null;
  trusted: (event: IpcMainInvokeEvent) => boolean;
  refreshMenu: () => void;
}

export function initWorkspaceShell({ userData, window, trusted, refreshMenu }: WorkspaceShellOptions) {
  let shortcuts = readShortcuts(userData);
  let recording: WebContents | null = null;
  const watched = new WeakSet<WebContents>();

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

  ipcMain.handle(workspaceShellChannels.getShortcuts, (event) => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    return shortcuts;
  });

  ipcMain.handle(workspaceShellChannels.setShortcut, (event, action: unknown, value: unknown): ChatShortcutResult => {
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

  ipcMain.handle(workspaceShellChannels.setShortcutRecording, (event, value: unknown) => {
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
    contents.setIgnoreMenuShortcuts(true);
    recording = contents;
  });

  ipcMain.handle(workspaceShellChannels.nativeEdit, (event, action: unknown) => {
    if (!trusted(event) || !isNativeEditAction(action)) throw new Error('Whiteboard renderer unavailable.');
    if (event.sender !== recording) event.sender[action]();
  });

  return {
    attachShortcuts(target: BrowserWindow, newBoard: () => void) {
      target.webContents.on('before-input-event', (event, key) => {
        if (recording === target.webContents || key.type !== 'keyDown' || key.isComposing) return;
        const chord = shortcutFromKey({
          key: key.key, code: key.code, metaKey: key.meta, ctrlKey: key.control,
          altKey: key.alt, shiftKey: key.shift,
        }, isMac);
        const nativeEdit = nativeEditForChord(chord);
        const command = chord === 'CommandOrControl+W' ? 'close-pane'
          : chord === settingsShortcut ? 'settings'
          : shortcutActions.find((action) => matchesShortcut(action, shortcuts[action], chord));
        if (!command && !nativeEdit && !pageZoomShortcuts.has(chord)) return;
        // Consume workspace accelerators and keep Chromium's page zoom inactive.
        // Electron also suppresses the corresponding menu accelerator.
        event.preventDefault();
        if (key.isAutoRepeat) return;
        if (command === 'new') newBoard();
        else if (command) toggle(command, isClipboardAction(command) ? nativeEdit : undefined);
        else if (nativeEdit) toggle('native-edit', nativeEdit);
      });
    },
    closePaneItem: (): MenuItemConstructorOptions => ({
      label: 'Close Pane', accelerator: 'CommandOrControl+W', click: () => toggle('close-pane'),
    }),
    treeItem: (): MenuItemConstructorOptions => ({
      id: 'tree-toggle',
      label: shortcutNames.tree,
      accelerator: shortcuts.tree,
      click: () => toggle('tree'),
    }),
    clipboardItems: (): MenuItemConstructorOptions[] => clipboardActions.map((action) => ({
      id: action,
      label: shortcutNames[action],
      accelerator: shortcuts[action],
      click: () => toggle(action, isNativeEditAction(action) ? action : undefined),
    })),
    viewItems: (): MenuItemConstructorOptions[] => (['sidebar', 'chat', 'local-graph', 'model-picker', 'history', 'name-version', 'zoom-in', 'zoom-out'] as const).map((action) => ({
      id: action === 'chat' ? 'toggle-codex-sidebar' : action,
      label: shortcutNames[action],
      accelerator: shortcuts[action],
      click: () => toggle(action),
    })),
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
