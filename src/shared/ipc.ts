import type { TreeLayoutChange, TreeLayoutMode } from './tree-layout-mode';
import type { Board } from './board';

export const ipc = {
  start: 'boards:start',
  setTreeLayout: 'boards:set-tree-layout',
  state: 'boards:state',
  update: 'boards:update',
  reload: 'boards:reload',
  action: 'boards:action',
  editor: 'boards:editor',
  editorResult: 'boards:editor-result',
  edit: 'boards:edit',
  nativeEdit: 'boards:native-edit',
  duplicatePane: 'boards:duplicate-pane',
  focusPane: 'boards:focus-pane',
  closePane: 'boards:close-pane',
  paneReplace: 'boards:pane-replace',
} as const;

export const fileActions = ['new', 'open', 'save', 'save-as', 'close', 'copy', 'retry', 'use-disk'] as const;
export type FileAction = typeof fileActions[number];

export interface DocumentState {
  token: string;
  revision: number;
  generation: number;
  activityVersion: number;
  board: Board;
  loadKind: 'initial' | 'external' | 'use-disk';
  filename: string | null;
  dirty: boolean;
  saving: boolean;
  diskIssue: { kind: 'conflict' | 'unavailable'; message: string } | null;
  saveError: string | null;
}

export interface WindowState extends DocumentState {
  sequence: number;
  canUndo: boolean;
  historyFrame?: number;
  layoutMode: TreeLayoutMode;
}

export const initialPaneId = 'main';

export function isPaneId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
}

export interface PaneReplacement {
  paneId: string;
  state: WindowState;
}

export interface NativeEdit {
  action: 'undo' | 'redo';
  paneId: string | null;
}

export interface EditorUpdate {
  token: string;
  revision: number;
  generation: number;
  activityVersion: number;
  active: boolean;
  board?: Board;
}

export interface ReloadResponse extends EditorUpdate {
  accepted: boolean;
}

export type EditorCommand =
  | { action: 'finish' | 'allow-use-disk' }
  | { action: 'apply-codex' | 'apply-history'; revision: number; generation: number; board: Board };

export type EditorRequest = EditorCommand & { id: number; token: string; expiresAt: number };

export interface EditorResult {
  id: number;
  token: string;
  allowed: boolean;
}

export interface BoardBridge {
  start(): Promise<WindowState>;
  setTreeLayout(change: TreeLayoutChange): Promise<void>;
  action(action: FileAction, token: string): Promise<void | boolean>;
  update(update: EditorUpdate): void;
  acknowledgeReload(response: ReloadResponse): void;
  editorResult(result: EditorResult): void;
  nativeEdit(action: 'undo' | 'redo'): void;
  duplicatePane(sourcePaneId: string, paneId: string): Promise<WindowState>;
  focusPane(paneId: string | null): void;
  closePane(paneId: string): Promise<boolean>;
  onState(callback: (state: WindowState) => void): () => void;
  onPaneReplace(callback: (replacement: PaneReplacement) => void): () => void;
  onEditorRequest(callback: (request: EditorRequest) => void): () => void;
  onEdit(callback: (action: NativeEdit['action'], paneId: NativeEdit['paneId']) => void): () => void;
}
