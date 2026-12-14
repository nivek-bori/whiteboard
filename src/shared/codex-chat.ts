import type { Board } from './board';

import type { RegionAnchor } from './region-chat';

export const codexChatIpc = {
  connect: 'codex-chat:connect',
  chooseBinary: 'codex-chat:choose-binary',
  send: 'codex-chat:send',
  stop: 'codex-chat:stop',
  applyDraft: 'codex-chat:apply-draft',
  discardDraft: 'codex-chat:discard-draft',
} as const;

export const globalDraftColor = 'hsl(272 43% 64%)';
export const maxCodexMessageLength = 8000;

export interface CodexConnection {
  state: 'ready' | 'missing' | 'signed-out' | 'unavailable';
  detail: string;
  custom: boolean;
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
  selection?: RegionAnchor;
  history?: CodexExchange[];
}

export interface CodexChatBridge {
  connect(token: string): Promise<CodexConnection>;
  chooseBinary(token: string): Promise<CodexConnection | null>;
  send(token: string, message: string, options?: CodexSendOptions): Promise<CodexReply>;
  stop(token: string): Promise<void>;
  applyDraft(token: string, id: string): Promise<CodexDraftResult>;
  discardDraft(token: string, id: string): Promise<CodexDraftResult>;
}
