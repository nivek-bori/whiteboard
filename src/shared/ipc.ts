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
  transaction: 'boards:transaction',
  durability: 'boards:durability',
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
  managedLayout?: true;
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
  notice?: string;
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

export type ScopePath = readonly string[];
export type PositionMap = Readonly<Record<string, { x: number; y: number }>>;
export type DocumentHead = { revision: number; generation: number };
export type LayoutIdentity = { epoch: string; transactionId: string };
export type LayoutBinding = LayoutIdentity & {
  path: ScopePath;
  track: string;
  frame: number;
};
export type SaveTarget = {
  token: string;
  checkpointId: string;
  head: DocumentHead;
};
export type TransactionBase = {
  requestId: string;
  token: string;
  expected: DocumentHead;
  activityVersion: number;
  active: boolean;
};
export type ActionRequest = TransactionBase & {
  kind: 'action';
  path: ScopePath;
  board: Board;
  textEdit?: EditorUpdate['textEdit'];
  layout?: LayoutIdentity;
  restore?: true;
};
export type LayoutPoseRequest = TransactionBase & {
  kind: 'layoutPose';
  binding: LayoutBinding;
  sequence: number;
  positions: PositionMap;
};
export type LayoutSealRequest = TransactionBase & {
  kind: 'layoutSeal';
  layout: LayoutIdentity;
  path: ScopePath;
  binding?: LayoutBinding;
  sequence: number;
};
export type TextFinishRequest = TransactionBase & {
  kind: 'textFinish';
  path: ScopePath;
  session: string;
};
export type ReloadResolutionRequest = TransactionBase & {
  kind: 'reloadResolution';
  acceptExternal: boolean;
};
export type EditorTransactionRequest =
  | ActionRequest
  | LayoutPoseRequest
  | LayoutSealRequest
  | TextFinishRequest
  | ReloadResolutionRequest;

export type AcceptedBase = {
  requestId: string;
  head: DocumentHead;
  save: SaveTarget;
};
export type ActionAck = AcceptedBase & (
  | { status: 'accepted'; kind: 'action'; changed: true; binding?: LayoutBinding }
  | { status: 'accepted'; kind: 'action'; changed: false; binding?: never }
);
export type PoseAck = AcceptedBase & {
  status: 'accepted';
  kind: 'layoutPose';
  binding: LayoutBinding;
  sequence: number;
  changed: boolean;
};
export type SealAck = AcceptedBase & {
  status: 'accepted';
  kind: 'layoutSeal';
  layout: LayoutIdentity;
  path: ScopePath;
  sequence: number;
};
export type ControlAck = AcceptedBase & {
  status: 'accepted';
  kind: 'textFinish' | 'reloadResolution';
};
export type TransactionRejection = {
  status: 'rejected';
  requestId: string;
  code: 'invalid' | 'identity' | 'stale-head' | 'reload-pending'
    | 'stale-binding' | 'sequence' | 'request-mismatch' | 'history-failed';
  message: string;
  state?: DocumentState;
  retry: 'same-request' | 'resolve-head' | 'never';
};
export type EditorTransactionAck = ActionAck | PoseAck | SealAck | ControlAck | TransactionRejection;
export type DurabilityRequest = { requestId: string; target: SaveTarget };
export type DurabilityAck =
  | { status: 'durable'; requestId: string; target: SaveTarget; receiptId: string;
      storage: 'named-file' | 'untitled-recovery' }
  | { status: 'pending' | 'failed'; requestId: string; target: SaveTarget;
      message: string; retryable: boolean }
  | { status: 'invalidated'; requestId: string; target: SaveTarget; message: string };

export interface ReloadResponse extends EditorUpdate {
  accepted: boolean;
}

export type EditorCommand =
  | { action: 'finish'; reason?: 'save' | 'save-copy' | 'close' | 'history' | 'next-action' }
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
  update(update: EditorUpdate): void;
  transact(request: EditorTransactionRequest): Promise<EditorTransactionAck>;
  awaitDurability(request: DurabilityRequest): Promise<DurabilityAck>;
  acknowledgeReload(response: ReloadResponse): void;
  editorResult(result: EditorResult): void;
  nativeEdit(action: 'undo' | 'redo', holdId?: string): void;
  duplicatePane(sourcePaneId: string, paneId: string): Promise<WindowState>;
  focusPane(paneId: string | null): void;
  closePane(paneId: string): Promise<boolean>;
  onState(callback: (state: WindowState) => void): () => void;
  onPaneReplace(callback: (replacement: PaneReplacement) => void): () => void;
  onEditorRequest(callback: (request: EditorRequest) => void): () => void;
  onEdit(callback: (action: NativeEdit['action'], paneId: NativeEdit['paneId'], holdId?: string) => void): () => void;
}
