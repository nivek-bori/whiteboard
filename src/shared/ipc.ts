import type { Board } from './board';
import type { WorkspaceLayout, WorkspaceStart } from './workspace-session';

export const ipc = {
  start: 'boards:start',
  startWorkspace: 'boards:start-workspace',
  workspaceReady: 'boards:workspace-ready',
  rememberWorkspace: 'boards:remember-workspace',
  workspaceCaptureCancelled: 'boards:workspace-capture-cancelled',
  state: 'boards:state',
  update: 'boards:update',
  reload: 'boards:reload',
  action: 'boards:action',
  rename: 'boards:rename',
  titleEditing: 'boards:title-editing',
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
  replacedPane?: string;
  replacedState?: WindowState;
  sequence: number;
  canUndo: boolean;
  historyFrame?: number;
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
  holdId?: string;
}

export interface EditorUpdate {
  paneId?: string;
  token: string;
  revision: number;
  generation: number;
  activityVersion: number;
  active: boolean;
  board?: Board;
  /** Save grouped box coordinates without creating a history edit. */
  /** Updates carry a newer board. A matching finish can omit the board at the current generation. */
  textEdit?: { id: string; phase: 'update' | 'finish' };
}

export interface ReloadResponse extends EditorUpdate {
  accepted: boolean;
}

export type EditorCommand =
  | { action: 'finish' }
  | { action: 'allow-use-disk' }
  | { action: 'apply-codex' | 'apply-history'; path: string[]; revision: number; generation: number; board: Board };

export type EditorRequest = (EditorCommand | { action: 'capture-workspace' }) & { id: number; token: string; expiresAt: number };

export interface EditorResult {
  id: number;
  token: string;
  allowed: boolean;
  workspace?: WorkspaceLayout;
}

export interface BoardBridge {
  start(): Promise<WindowState>;
  startWorkspace(): Promise<WorkspaceStart>;
  workspaceReady(): Promise<void>;
  rememberWorkspace(layout: WorkspaceLayout, beforeUnload?: boolean): void;
  onWorkspaceCaptureCancelled(callback: () => void): () => void;
  action(action: FileAction, token: string): Promise<void | boolean>;
  rename(paneId: string, token: string, name: string): Promise<boolean>;
  setTitleEditing(editing: boolean): void;
  update(update: EditorUpdate): WindowState | null;
  acknowledgeReload(response: ReloadResponse): void;
  editorResult(result: EditorResult): void;
  nativeEdit(action: 'undo' | 'redo', holdId?: string): void;
  duplicatePane(sourcePaneId: string, paneId: string): Promise<WindowState>;
  focusPane(paneId: string | null): void;
  closePane(paneId: string): Promise<boolean>;
  onState(callback: (state: WindowState) => void): () => void;
  onFocusPane(callback: (paneId: string) => void): () => void;
  onPaneReplace(callback: (replacement: PaneReplacement) => void): () => void;
  onEditorRequest(callback: (request: EditorRequest) => void): () => void;
  onEdit(callback: (action: NativeEdit['action'], paneId: NativeEdit['paneId'], holdId?: string) => void): () => void;
}
