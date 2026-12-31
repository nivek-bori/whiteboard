import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BrowserWindow, ipcMain } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { chatProviderIpc, isChatProvider, type ChatProvider } from '../shared/chat-provider';
import { writePreference } from './write-preference';

const preferenceFile = 'chat-provider.json';
let active: ChatProvider = 'codex';

export function currentChatProvider(): ChatProvider {
  return active;
}

function readChatProvider(userData: string): ChatProvider {
  try {
    const { provider } = JSON.parse(readFileSync(join(userData, preferenceFile), 'utf8')) as { provider?: unknown };
    return isChatProvider(provider) ? provider : 'codex';
  } catch {
    return 'codex';
  }
}

export function initChatProvider({ userData, trusted }: {
  userData: string; trusted: (event: IpcMainInvokeEvent) => boolean;
}) {
  active = readChatProvider(userData);
  ipcMain.handle(chatProviderIpc.get, (event) => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    return active;
  });
  ipcMain.handle(chatProviderIpc.set, (event, value: unknown) => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    if (!isChatProvider(value)) throw new Error('Choose Codex or Blob.');
    writePreference(userData, preferenceFile, { provider: value });
    active = value;
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(chatProviderIpc.changed, active);
    }
  });
}
