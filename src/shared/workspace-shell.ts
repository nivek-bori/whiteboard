export const workspaceShellChannels = {
  toggle: 'workspace-shell:toggle',
  getShortcuts: 'workspace-shell:get-shortcuts',
  setShortcut: 'workspace-shell:set-shortcut',
  shortcutsChanged: 'workspace-shell:shortcuts-changed',
  setShortcutRecording: 'workspace-shell:set-shortcut-recording',
  nativeEdit: 'workspace-shell:native-edit',
} as const;

export const shortcutNames = {
  new: 'New',
  sidebar: 'Toggle Sidebar',
  switcher: 'Switch Whiteboard',
  chat: 'Open Chat',
  history: 'Version History',
  'name-version': 'Name Version',
  tree: 'Tree / Untree',
  'local-graph': 'Local Graph',
  'model-picker': 'Choose Model',
  'zoom-in': 'Zoom In',
  'zoom-out': 'Zoom Out',
  copy: 'Copy',
  'plain-copy': 'Plain Copy',
  cut: 'Cut',
  paste: 'Paste',
} as const;

export type ShortcutAction = keyof typeof shortcutNames;
export type WorkspaceShortcuts = Record<ShortcutAction, string>;
export type WorkspaceToggle = Exclude<ShortcutAction, 'new'> | 'settings' | 'native-edit' | 'close-pane';
export type ChatShortcutResult = { ok: true } | { ok: false; error: string };
export const clipboardActions = ['copy', 'plain-copy', 'cut', 'paste'] as const;
export type ClipboardAction = (typeof clipboardActions)[number];
export type NativeEditAction = Exclude<ClipboardAction, 'plain-copy'>;

export const shortcutActions = Object.keys(shortcutNames) as ShortcutAction[];
export const defaultShortcuts: Readonly<WorkspaceShortcuts> = {
  new: 'CommandOrControl+N',
  sidebar: 'Control+S',
  switcher: 'CommandOrControl+K',
  chat: 'CommandOrControl+Shift+J',
  history: 'CommandOrControl+Shift+H',
  'name-version': 'CommandOrControl+Alt+N',
  tree: 'CommandOrControl+T',
  'local-graph': 'CommandOrControl+L',
  'model-picker': 'CommandOrControl+/',
  'zoom-in': 'CommandOrControl+=',
  'zoom-out': 'CommandOrControl+-',
  copy: 'CommandOrControl+C',
  'plain-copy': 'CommandOrControl+Shift+C',
  cut: 'CommandOrControl+X',
  paste: 'CommandOrControl+V',
};
export function defaultWorkspaceShortcuts(isMac: boolean): Readonly<WorkspaceShortcuts> {
  return isMac ? defaultShortcuts : { ...defaultShortcuts, sidebar: 'CommandOrControl+Alt+S' };
}
export const settingsShortcut = 'CommandOrControl+,';

export interface WorkspaceShellBridge {
  onToggle(callback: (value: WorkspaceToggle, nativeEdit?: NativeEditAction) => void): () => void;
  getShortcuts(): Promise<WorkspaceShortcuts>;
  setShortcut(action: ShortcutAction, accelerator: string): Promise<ChatShortcutResult>;
  onShortcuts(callback: (shortcuts: WorkspaceShortcuts) => void): () => void;
  setShortcutRecording(recording: boolean): Promise<void>;
  nativeEdit(action: NativeEditAction): Promise<void>;
}

declare global {
  interface Window {
    workspaceShell: WorkspaceShellBridge;
  }
}

const modifiers = ['CommandOrControl', 'Control', 'Alt', 'Shift'] as const;
const primary = 'CommandOrControl+';
const zoomInAlias = primary + 'Plus';
const nativeEditChords = new Map<string, NativeEditAction>([
  [defaultShortcuts.copy, 'copy'],
  [defaultShortcuts.cut, 'cut'],
  [defaultShortcuts.paste, 'paste'],
]);

export function nativeEditForChord(chord: string): NativeEditAction | undefined {
  return nativeEditChords.get(chord);
}

export function isClipboardAction(value: string): value is ClipboardAction {
  return clipboardActions.some((action) => action === value);
}

export function isNativeEditAction(value: unknown): value is NativeEditAction {
  return value === 'copy' || value === 'cut' || value === 'paste';
}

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
    !/^(?:CommandOrControl\+)?(?:Control\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9=,\/\-]|Plus)$/.test(value) ||
    !/^(?:CommandOrControl|Control|Alt)\+/.test(value) ||
    (!isMac && value.split('+').includes('Control'))) {
    const modifierHint = isMac ? 'Command, Control, or Option' : 'Ctrl or Alt';
    return { ok: false, error: `Use ${modifierHint} with a letter, number, +, =, −, comma, or slash.` };
  }
  const nativeEdit = nativeEditForChord(value);
  const reservedFor = nativeEdit && !isClipboardAction(action) ? shortcutNames[nativeEdit] : reservedShortcuts.get(value);
  if (reservedFor) return { ok: false, error: `That shortcut is reserved for ${reservedFor}.` };

  const conflict = shortcutActions.find((other) => other !== action && (
    matchesShortcut(other, shortcuts[other], value) || matchesShortcut(action, value, shortcuts[other])
  ));
  return conflict ? { ok: false, error: `That shortcut is already assigned to ${shortcutNames[conflict]}.` } : { ok: true };
}

type ShortcutKey = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;

const punctuationKeys: Record<string, string> = { Equal: '=', Minus: '-', Comma: ',', Slash: '/' };

export function shortcutFromKey(event: ShortcutKey, isMac: boolean): string {
  const fallback = /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1];
  let key = event.key.toUpperCase();
  // Option and Shift can change the glyph delivered for a physical key.
  if (key === '+') key = 'Plus';
  else if ((event.altKey || event.shiftKey) && !/^[A-Z0-9=,\/\-]$/.test(key)) {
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
