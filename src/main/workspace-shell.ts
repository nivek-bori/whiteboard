import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ipcMain } from 'electron';
import type { BrowserWindow, BrowserWindowConstructorOptions, IpcMainInvokeEvent, MenuItemConstructorOptions, WebContents } from 'electron';
import { chatShortcutFromKey, defaultChatShortcut, switcherShortcut, validateChatShortcut, workspaceShellChannels } from '../shared/workspace-shell';
import type { ChatShortcutResult, WorkspaceToggle } from '../shared/workspace-shell';

const isMac = process.platform === 'darwin';
const settingsFilename = 'workspace-shell.json';

export const workspaceWindowOptions: BrowserWindowConstructorOptions = isMac ? {
  titleBarStyle: 'hiddenInset',
  trafficLightPosition: { x: 15, y: 13 },
  fullscreenable: true,
  simpleFullscreen: false,
} : {};

function readChatShortcut(userData: string): string {
  try {
    const settings = JSON.parse(readFileSync(join(userData, settingsFilename), 'utf8')) as { chatShortcut?: string } | null;
    const shortcut = settings?.chatShortcut;
    if (shortcut && validateChatShortcut(shortcut, isMac).ok) return shortcut;
  } catch { /* A missing or invalid preference uses the default. */ }
  return defaultChatShortcut;
}

function writeChatShortcut(userData: string, chatShortcut: string) {
  mkdirSync(userData, { recursive: true });
  const temporary = join(userData, `.workspace-shell-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify({ chatShortcut }), { flag: 'wx', mode: 0o600 });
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
  let chatShortcut = readChatShortcut(userData);
  let recording: WebContents | null = null;
  const watched = new WeakSet<WebContents>();

  function stopRecording(contents: WebContents) {
    if (recording !== contents) return;
    recording = null;
    if (!contents.isDestroyed()) contents.setIgnoreMenuShortcuts(false);
  }

  function toggle(command: WorkspaceToggle) {
    const target = window();
    if (!target || target.isDestroyed() || target.webContents === recording) return;
    target.webContents.send(workspaceShellChannels.toggle, command);
  }

  ipcMain.handle(workspaceShellChannels.getChatShortcut, (event) => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    return chatShortcut;
  });

  ipcMain.handle(workspaceShellChannels.setChatShortcut, (event, value: unknown): ChatShortcutResult => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    const result = validateChatShortcut(value, isMac);
    if (!result.ok || typeof value !== 'string' || value === chatShortcut) return result;
    try {
      writeChatShortcut(userData, value);
    } catch {
      return { ok: false, error: 'Couldn’t save the shortcut. Try again.' };
    }
    chatShortcut = value;
    refreshMenu();
    event.sender.send(workspaceShellChannels.chatShortcutChanged, value);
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

  return {
    attachShortcuts(target: BrowserWindow, newBoard: () => void) {
      target.webContents.on('before-input-event', (event, key) => {
        if (recording === target.webContents || key.type !== 'keyDown' || key.isComposing) return;
        const chord = chatShortcutFromKey({
          key: key.key, code: key.code, metaKey: key.meta, ctrlKey: key.control,
          altKey: key.alt, shiftKey: key.shift,
        }, isMac);
        const command = chord === chatShortcut ? 'chat' : chord === switcherShortcut ? 'switcher'
          : chord === 'CommandOrControl+N' ? 'new' : null;
        if (!command) return;
        // Consume the matching accelerator once. The native menu remains available
        // when the window isn't routing keyboard events to its web contents.
        event.preventDefault();
        if (key.isAutoRepeat) return;
        if (command === 'new') newBoard();
        else toggle(command);
      });
    },
    viewItems: (): MenuItemConstructorOptions[] => [{
      id: 'toggle-codex-sidebar',
      label: 'Toggle Codex Sidebar',
      accelerator: chatShortcut,
      click: () => toggle('chat'),
    }],
    switcherItem: (): MenuItemConstructorOptions => ({
      id: 'switch-whiteboard',
      label: 'Switch Whiteboard',
      accelerator: switcherShortcut,
      click: () => toggle('switcher'),
    }),
  };
}
