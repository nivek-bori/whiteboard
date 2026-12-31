export const workspaceShellChannels = {
  toggle: 'workspace-shell:toggle',
  getShortcuts: 'workspace-shell:get-shortcuts',
  setShortcut: 'workspace-shell:set-shortcut',
  shortcutsChanged: 'workspace-shell:shortcuts-changed',
  shortcutConsumed: 'workspace-shell:shortcut-consumed',
  setShortcutRecording: 'workspace-shell:set-shortcut-recording',
  nativeEdit: 'workspace-shell:native-edit',
  spellingContext: 'workspace-shell:spelling-context',
  learnSpelling: 'workspace-shell:learn-spelling',
  spellingChanged: 'workspace-shell:spelling-changed',
  setZen: 'workspace-shell:set-zen',
  setTypewriter: 'workspace-shell:set-typewriter',
  setTextWidthState: 'workspace-shell:set-text-width-state',
} as const;

export const shortcutNames = {
  new: 'New',
  sidebar: 'Toggle Sidebar',
  switcher: 'Switch Whiteboard',
  chat: 'Open Chat',
  'add-chat-context': 'Add to Chat Context',
  history: 'Version History',
  'name-version': 'Name Version',
  'local-graph': 'Local Graph',
  'model-picker': 'Choose Model',
  'zoom-in': 'Zoom In',
  'zoom-out': 'Zoom Out',
  zen: 'Zen Mode',
  copy: 'Copy',
  cut: 'Cut',
  paste: 'Paste',
  duplicate: 'Duplicate',
} as const;

export type ShortcutAction = keyof typeof shortcutNames;
export type WorkspaceShortcuts = Record<ShortcutAction, string>;
export type WorkspaceToggle = Exclude<ShortcutAction, 'new'> | 'settings' | 'native-edit' | 'close-pane' | 'prohibit-ai' | 'allow-ai'
  | 'typewriter' | 'fixed-width' | 'flexible-width';
export type TextWidthState = 'fixed' | 'flexible' | 'mixed' | null;

export function getTextWidthState(boxes: readonly { width?: number }[]): TextWidthState {
  if (!boxes.length) return null;
  const fixed = boxes[0].width !== undefined;
  if (boxes.some(({ width }) => (width !== undefined) !== fixed)) return 'mixed';
  return fixed ? 'fixed' : 'flexible';
}
export type ChatShortcutResult = { ok: true } | { ok: false; error: string };
export const clipboardActions = ['copy', 'cut', 'paste'] as const;
export type ClipboardAction = (typeof clipboardActions)[number];
export type NativeEditAction = ClipboardAction;
export type SpellingContext = { word: string; x: number; y: number };

export const shortcutActions = Object.keys(shortcutNames) as ShortcutAction[];
export const defaultShortcuts: Readonly<WorkspaceShortcuts> = {
  new: 'CommandOrControl+N',
  sidebar: 'Control+S',
  switcher: 'CommandOrControl+K',
  chat: 'Control+C',
  'add-chat-context': 'CommandOrControl+Control+Shift+C',
  history: 'CommandOrControl+Shift+H',
  'name-version': 'CommandOrControl+Alt+N',
  'local-graph': 'CommandOrControl+L',
  'model-picker': 'CommandOrControl+/',
  'zoom-in': 'CommandOrControl+=',
  'zoom-out': 'CommandOrControl+-',
  zen: 'CommandOrControl+.',
  copy: 'CommandOrControl+C',
  cut: 'CommandOrControl+X',
  paste: 'CommandOrControl+V',
  duplicate: 'CommandOrControl+D',
};
export function defaultWorkspaceShortcuts(isMac: boolean): Readonly<WorkspaceShortcuts> {
  return isMac ? defaultShortcuts : {
    ...defaultShortcuts, chat: 'CommandOrControl+Shift+J', sidebar: 'CommandOrControl+Alt+S', 'add-chat-context': 'CommandOrControl+Alt+Shift+C',
  };
}
export const settingsShortcut = 'CommandOrControl+,';
export const closeWindowShortcut = 'CommandOrControl+Shift+W';

export const shortcutGroups: readonly { title: string; actions: readonly ShortcutAction[] }[] = [
  { title: 'Workspace', actions: ['new', 'sidebar', 'switcher', 'history', 'name-version'] },
  { title: 'View', actions: ['zoom-in', 'zoom-out', 'local-graph', 'zen'] },
  { title: 'Edit', actions: ['copy', 'cut', 'paste', 'duplicate'] },
  { title: 'AI', actions: ['chat', 'add-chat-context', 'model-picker'] },
];

export function matchesSettingsQuery(query: string, texts: readonly string[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = texts.join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export interface WorkspaceShellBridge {
  onToggle(callback: (value: WorkspaceToggle, nativeEdit?: NativeEditAction) => void): () => void;
  onShortcutConsumed(callback: () => void): () => void;
  getShortcuts(): Promise<WorkspaceShortcuts>;
  setShortcut(action: ShortcutAction, accelerator: string): Promise<ChatShortcutResult>;
  onShortcuts(callback: (shortcuts: WorkspaceShortcuts) => void): () => void;
  setShortcutRecording(recording: boolean): Promise<void>;
  nativeEdit(action: NativeEditAction): Promise<void>;
  onSpellingContext(callback: (context: SpellingContext) => void): () => void;
  onSpellingChanged(callback: (word: string) => void): () => void;
  checkSpelling(words: string[]): boolean[];
  learnSpelling(word: string): Promise<void>;
  setZen(zen: boolean): Promise<void>;
  setTypewriter(enabled: boolean): Promise<void>;
  setTextWidthState(state: TextWidthState): Promise<void>;
}

declare global {
  interface Window {
    workspaceShell: WorkspaceShellBridge;
  }
}

const modifiers = ['CommandOrControl', 'Control', 'Alt', 'Shift'] as const;
const primary = 'CommandOrControl+';
const zoomInAlias = primary + 'Plus';
export function isPaneShortcut(chord: string): boolean {
  return /^CommandOrControl\+[1-9]$/.test(chord);
}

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
  ['CommandOrControl+Shift+N', 'New Window'],
  [settingsShortcut, 'Settings'],
  [primary + 'O', 'Open'],
  [primary + 'S', 'Save'],
  [primary + 'Shift+S', 'Save As'],
  [primary + 'W', 'Close'],
  [closeWindowShortcut, 'Close Window'],
  [primary + 'Z', 'Undo'],
  [primary + 'Shift+Z', 'Redo'],
  ['Control+Z', 'Fit Selection'],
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
    !/^(?:CommandOrControl\+)?(?:Control\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9=,.\/\-]|Plus)$/.test(value) ||
    !/^(?:CommandOrControl|Control|Alt)\+/.test(value) ||
    (!isMac && value.split('+').includes('Control'))) {
    const modifierHint = isMac ? 'Command, Control, or Option' : 'Ctrl or Alt';
    return { ok: false, error: `Use ${modifierHint} with a letter, number, +, =, −, comma, period, or slash.` };
  }
  const nativeEdit = nativeEditForChord(value);
  const reservedFor = isMac && isPaneShortcut(value) ? 'Switch Pane' :
    nativeEdit && !isClipboardAction(action) ? shortcutNames[nativeEdit] : reservedShortcuts.get(value);
  if (reservedFor) return { ok: false, error: `That shortcut is reserved for ${reservedFor}.` };

  const conflict = shortcutActions.find((other) => other !== action && (
    matchesShortcut(other, shortcuts[other], value) || matchesShortcut(action, value, shortcuts[other])
  ));
  return conflict ? { ok: false, error: `That shortcut is already assigned to ${shortcutNames[conflict]}.` } : { ok: true };
}

type ShortcutKey = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;

const punctuationKeys: Record<string, string> = { Equal: '=', Minus: '-', Comma: ',', Period: '.', Slash: '/' };

export function shortcutFromKey(event: ShortcutKey, isMac: boolean): string {
  const fallback = /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1];
  let key = event.key.toUpperCase();
  // Option and Shift can change the glyph delivered for a physical key.
  if (key === '+') key = 'Plus';
  else if ((event.altKey || event.shiftKey) && !/^[A-Z0-9=,.\/\-]$/.test(key)) {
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
