export const workspaceShellChannels = {
  toggle: 'workspace-shell:toggle',
  getShortcuts: 'workspace-shell:get-shortcuts',
  setShortcut: 'workspace-shell:set-shortcut',
  shortcutsChanged: 'workspace-shell:shortcuts-changed',
  setShortcutRecording: 'workspace-shell:set-shortcut-recording',
} as const;

export const shortcutNames = {
  new: 'New',
  switcher: 'Switch Whiteboard',
  chat: 'Toggle Codex Sidebar',
  'zoom-in': 'Zoom In',
  'zoom-out': 'Zoom Out',
} as const;

export type ShortcutAction = keyof typeof shortcutNames;
export type WorkspaceShortcuts = Record<ShortcutAction, string>;
export type WorkspaceToggle = Exclude<ShortcutAction, 'new'> | 'settings';
export type ChatShortcutResult = { ok: true } | { ok: false; error: string };

export const shortcutActions = Object.keys(shortcutNames) as ShortcutAction[];
export const defaultShortcuts: Readonly<WorkspaceShortcuts> = {
  new: 'CommandOrControl+N',
  switcher: 'CommandOrControl+K',
  chat: 'CommandOrControl+Shift+J',
  'zoom-in': 'CommandOrControl+=',
  'zoom-out': 'CommandOrControl+-',
};
export const settingsShortcut = 'CommandOrControl+,';

export interface WorkspaceShellBridge {
  onToggle(callback: (value: WorkspaceToggle) => void): () => void;
  getShortcuts(): Promise<WorkspaceShortcuts>;
  setShortcut(action: ShortcutAction, accelerator: string): Promise<ChatShortcutResult>;
  onShortcuts(callback: (shortcuts: WorkspaceShortcuts) => void): () => void;
  setShortcutRecording(recording: boolean): Promise<void>;
}

declare global {
  interface Window {
    workspaceShell: WorkspaceShellBridge;
  }
}

const modifiers = ['CommandOrControl', 'Control', 'Alt', 'Shift'] as const;
const primary = 'CommandOrControl+';
const zoomInAlias = primary + 'Plus';
const reservedShortcuts = new Map([
  [settingsShortcut, 'Settings'],
  [primary + 'O', 'Open'],
  [primary + 'S', 'Save'],
  [primary + 'Shift+S', 'Save As'],
  [primary + 'W', 'Close'],
  [primary + 'Z', 'Undo'],
  [primary + 'Shift+Z', 'Redo'],
  ['Control+Z', 'Undo'],
  ['Control+Shift+Z', 'Redo'],
  [primary + 'Control+Z', 'Undo'],
  [primary + 'Control+Shift+Z', 'Redo'],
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

function canonicalAccelerator(value: string): string {
  return value.replace(/\+Shift\+(?:=|Plus)$/, '+Plus');
}

export function matchesShortcut(action: ShortcutAction, binding: string, chord: string): boolean {
  const accelerator = canonicalAccelerator(chord);
  return canonicalAccelerator(binding) === accelerator ||
    (action === 'zoom-in' && binding === defaultShortcuts['zoom-in'] && accelerator === zoomInAlias);
}

export function validateShortcut(
  action: ShortcutAction, value: unknown, shortcuts: Readonly<WorkspaceShortcuts>, isMac: boolean,
): ChatShortcutResult {
  if (typeof value !== 'string' || value.length > 40 ||
    !/^(?:CommandOrControl\+)?(?:Control\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9=,\-]|Plus)$/.test(value) ||
    !/^(?:CommandOrControl|Control|Alt)\+/.test(value) ||
    (!isMac && value.split('+').includes('Control'))) {
    const modifierHint = isMac ? 'Command, Control, or Option' : 'Ctrl or Alt';
    return { ok: false, error: `Use ${modifierHint} with a letter, number, +, =, −, or comma.` };
  }
  const reservedFor = reservedShortcuts.get(value);
  if (reservedFor) return { ok: false, error: `That shortcut is reserved for ${reservedFor}.` };

  const conflict = shortcutActions.find((other) => other !== action && (
    matchesShortcut(other, shortcuts[other], value) || matchesShortcut(action, value, shortcuts[other])
  ));
  return conflict ? { ok: false, error: `That shortcut is already assigned to ${shortcutNames[conflict]}.` } : { ok: true };
}

type ShortcutKey = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;

const punctuationKeys: Record<string, string> = { Equal: '=', Minus: '-', Comma: ',' };

export function shortcutFromKey(event: ShortcutKey, isMac: boolean): string {
  const fallback = /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1];
  let key = event.key.toUpperCase();
  // Option and Shift can change the glyph delivered for a physical key.
  if (key === '+') key = 'Plus';
  else if ((event.altKey || event.shiftKey) && !/^[A-Z0-9=,\-]$/.test(key)) {
    key = fallback ?? punctuationKeys[event.code] ?? key;
  }
  const active = [isMac ? event.metaKey : event.ctrlKey, isMac && event.ctrlKey, event.altKey, event.shiftKey && key !== 'Plus'];
  return canonicalAccelerator([...modifiers.filter((_, index) => active[index]), key].join('+'));
}

export function formatWorkspaceShortcut(value: string, isMac: boolean, forAria = false): string {
  const labels: Record<(typeof modifiers)[number], string> = forAria
    ? { CommandOrControl: isMac ? 'Meta' : 'Control', Control: 'Control', Alt: 'Alt', Shift: 'Shift' }
    : { CommandOrControl: isMac ? '⌘' : 'Ctrl', Control: isMac ? '⌃' : 'Ctrl', Alt: isMac ? '⌥' : 'Alt', Shift: isMac ? '⇧' : 'Shift' };
  const parts = value.split('+');
  const capturedKey = parts.pop();
  const key = capturedKey === 'Plus' ? (forAria ? 'plus' : '+') : capturedKey;
  return [...parts.map((modifier) => labels[modifier as keyof typeof labels]), key].join(forAria || !isMac ? '+' : '');
}
