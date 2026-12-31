import { SUBBOARD_MAX_DEPTH, type Board } from './board';
import type { ChatProvider } from './chat-provider';

export function chatScopeKey(token: string, boardPath: readonly string[] = []) {
  return JSON.stringify([token, boardPath]);
}

export function isChatBoardPath(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= SUBBOARD_MAX_DEPTH &&
    Array.from(value).every(id => typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id));
}

export const codexChatIpc = {
  connect: 'codex-chat:connect',
  chooseBinary: 'codex-chat:choose-binary',
  send: 'codex-chat:send',
  webProgress: 'codex-chat:web-progress',
  stop: 'codex-chat:stop',
  applyDraft: 'codex-chat:apply-draft',
  discardDraft: 'codex-chat:discard-draft',
} as const;

export const globalDraftColor = 'hsl(272 43% 64%)';
export const maxCodexMessageLength = 8000;
export const maxCodexAnswerLength = 32_768;
export const maxCodexContextObjects = 100;
export const maxCodexWebItems = 100;
export const maxCodexWebDetail = 500;

export interface CodexWebProgressItem {
  id: string;
  action: 'search' | 'open_page' | 'find_in_page' | 'other';
  status: 'in_progress' | 'completed' | 'failed';
  detail?: string;
}

export type CodexWebItem = Omit<CodexWebProgressItem, 'status'> & {
  status: CodexWebProgressItem['status'] | 'interrupted';
};

export interface CodexWebActivity {
  items: CodexWebItem[];
  truncated?: true;
}

export type CodexWebUpdate = { item: CodexWebProgressItem } | { truncated: true } | { answer: string };
export type CodexWebProgress = { token: string; requestId: string } & CodexWebUpdate;

export function codexWebDetail(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > maxCodexWebDetail ?
    text.slice(0, maxCodexWebDetail - 1).replace(/[\uD800-\uDBFF]$/, '') + '…' : text || undefined;
}

export function isCodexWebItemId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
}

export interface CodexConnection {
  state: 'ready' | 'missing' | 'signed-out' | 'unavailable';
  detail: string;
  custom: boolean;
  provider?: ChatProvider;
}

export interface CodexDraft {
  id: string;
  color?: string;
  base: Board;
  candidate: Board;
}

export type CodexDraftResult = { ok: true } | { ok: false; error: string };

export type CodexReply =
  | { kind: 'answer'; text: string; draft?: CodexDraft }
  | { kind: 'stopped' }
  | { kind: 'error'; detail: string; reconnect?: boolean };

export interface CodexExchange {
  question: string;
  answer: string;
}

export interface CodexSendOptions {
  provider?: ChatProvider;
  branch?: number;
  history?: CodexExchange[];
  context?: string[];
  boardPath?: string[];
  authoredText?: string;
  requestId?: string;
}

export interface CodexChatBridge {
  connect(token: string): Promise<CodexConnection>;
  chooseBinary(token: string): Promise<CodexConnection | null>;
  send(token: string, message: string, options?: CodexSendOptions): Promise<CodexReply>;
  onWebProgress(listener: (progress: CodexWebProgress) => void): () => void;
  stop(token: string, boardPath?: string[]): Promise<void>;
  applyDraft(token: string, id: string, boardPath?: string[]): Promise<CodexDraftResult>;
  discardDraft(token: string, id: string, boardPath?: string[]): Promise<CodexDraftResult>;
}
