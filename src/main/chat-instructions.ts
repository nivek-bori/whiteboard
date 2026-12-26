import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ipcMain } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { chatInstructionsIpc, maxChatInstructionsLength } from '../shared/chat-instructions';
import { writePreference } from './write-preference';

const preferenceFile = 'chat-instructions.json';
const maxPreferenceBytes = 64 * 1024;
let active = '';

export function currentChatInstructions(): string {
  return active;
}

export function validChatInstructions(value: unknown): value is string {
  return typeof value === 'string' && value.length <= maxChatInstructionsLength;
}

function readChatInstructions(userData: string): string {
  try {
    const path = join(userData, preferenceFile);
    if (statSync(path).size > maxPreferenceBytes) return '';
    const stored: unknown = JSON.parse(readFileSync(path, 'utf8'));
    const text = typeof stored === 'object' && stored !== null ? (stored as { text?: unknown }).text : undefined;
    return validChatInstructions(text) ? text : '';
  } catch {
    return '';
  }
}

interface ChatInstructionsOptions {
  userData: string;
  trusted: (event: IpcMainInvokeEvent) => boolean;
}

export function initChatInstructions({ userData, trusted }: ChatInstructionsOptions) {
  active = readChatInstructions(userData);
  ipcMain.handle(chatInstructionsIpc.get, (event) => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    return active;
  });
  ipcMain.handle(chatInstructionsIpc.set, (event, value: unknown) => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    if (!validChatInstructions(value)) {
      throw new Error(`Instructions must be text up to ${maxChatInstructionsLength.toLocaleString('en-US')} characters.`);
    }
    writePreference(userData, preferenceFile, { text: value });
    active = value;
  });
}
