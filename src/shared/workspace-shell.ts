export const workspaceShellChannels = {
  toggle: 'workspace-shell:toggle',
  getChatShortcut: 'workspace-shell:get-chat-shortcut',
  setChatShortcut: 'workspace-shell:set-chat-shortcut',
  chatShortcutChanged: 'workspace-shell:chat-shortcut-changed',
  setShortcutRecording: 'workspace-shell:set-shortcut-recording',
} as const;

export const defaultChatShortcut = 'CommandOrControl+Shift+J';
export const switcherShortcut = 'CommandOrControl+K';

export type WorkspaceToggle = 'chat' | 'switcher';
export type ChatShortcutResult = { ok: true } | { ok: false; error: string };

export interface WorkspaceShellBridge {
  onToggle(callback: (value: WorkspaceToggle) => void): () => void;
  getChatShortcut(): Promise<string>;
  setChatShortcut(accelerator: string): Promise<ChatShortcutResult>;
  onChatShortcut(callback: (accelerator: string) => void): () => void;
  setShortcutRecording(recording: boolean): Promise<void>;
}

declare global {
  interface Window {
    workspaceShell: WorkspaceShellBridge;
  }
}

const modifiers = ['CommandOrControl', 'Control', 'Alt', 'Shift'] as const;
const primary = 'CommandOrControl+';
const reservedShortcuts = new Map([
  [switcherShortcut, 'Switch Whiteboard'],
  [primary + 'N', 'New'],
  [primary + 'O', 'Open'],
  [primary + 'S', 'Save'],
  [primary + 'Shift+S', 'Save As'],
  [primary + 'W', 'Close'],
  [primary + 'Z', 'Undo'],
  [primary + 'Shift+Z', 'Redo'],
  [primary + 'X', 'Cut'],
  [primary + 'C', 'Copy'],
  [primary + 'V', 'Paste'],
  [primary + 'A', 'Select All'],
  [primary + 'Q', 'Quit'],
  [primary + 'H', 'Hide'],
  [primary + 'Alt+H', 'Hide Others'],
  [primary + 'M', 'Minimize'],
  [primary + 'Alt+M', 'Minimize All'],
  [primary + 'Alt+D', 'Show or Hide the Dock'],
  [primary + 'Control+D', 'Look Up'],
  [primary + 'Control+F', 'Full Screen'],
  [primary + 'Control+Q', 'Lock Screen'],
  [primary + 'Shift+Q', 'Log Out'],
  [primary + 'Alt+Shift+Q', 'Log Out'],
  ...['3', '4', '5', '6'].flatMap((key): [string, string][] => [
    [primary + 'Shift+' + key, 'Screenshot'],
    [primary + 'Control+Shift+' + key, 'Screenshot'],
  ]),
]);

const shortcutFormatError = 'Use Command, Control, or Option with a letter or number.';

export function validateChatShortcut(value: unknown, isMac: boolean): ChatShortcutResult {
  if (typeof value !== 'string' || value.length > 36 ||
    !/^(?:CommandOrControl\+)?(?:Control\+)?(?:Alt\+)?(?:Shift\+)?[A-Z0-9]$/.test(value) ||
    !/^(?:CommandOrControl|Control|Alt)\+/.test(value) ||
    (!isMac && value.split('+').includes('Control'))) {
    return { ok: false, error: isMac ? shortcutFormatError : 'Use Ctrl or Alt with a letter or number.' };
  }
  const reservedFor = reservedShortcuts.get(value);
  return reservedFor ? { ok: false, error: `That shortcut is reserved for ${reservedFor}.` } : { ok: true };
}

type ShortcutKey = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;

export function chatShortcutFromKey(event: ShortcutKey, isMac: boolean): string {
  const fallback = /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1];
  let key = event.key.toUpperCase();
  // Option and Shift can change the reported glyph of a letter or number key.
  if (fallback && (event.altKey || event.shiftKey) && !/^[A-Z0-9]$/.test(key)) key = fallback;
  const active = [isMac ? event.metaKey : event.ctrlKey, isMac && event.ctrlKey, event.altKey, event.shiftKey];
  return [...modifiers.filter((_, index) => active[index]), key].join('+');
}

export function formatWorkspaceShortcut(value: string, isMac: boolean, forAria = false): string {
  const labels: Record<(typeof modifiers)[number], string> = forAria
    ? { CommandOrControl: isMac ? 'Meta' : 'Control', Control: 'Control', Alt: 'Alt', Shift: 'Shift' }
    : { CommandOrControl: isMac ? '⌘' : 'Ctrl', Control: isMac ? '⌃' : 'Ctrl', Alt: isMac ? '⌥' : 'Alt', Shift: isMac ? '⇧' : 'Shift' };
  const parts = value.split('+');
  const key = parts.pop();
  return [...parts.map((modifier) => labels[modifier as keyof typeof labels]), key].join(forAria || !isMac ? '+' : '');
}
