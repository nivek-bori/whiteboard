import type { Board } from './board';

import type { RegionAnchor, RegionThread } from './region-chat';

export const codexChatIpc = {
  listRegions: 'codex-chat:list-regions',
  openRegion: 'codex-chat:open-region',
  activateRegion: 'codex-chat:activate-region',
  updateRegionAnchor: 'codex-chat:update-region-anchor',
  sendRegion: 'codex-chat:send-region',
  deleteRegion: 'codex-chat:delete-region',
  connect: 'codex-chat:connect',
  chooseBinary: 'codex-chat:choose-binary',
  send: 'codex-chat:send',
  stop: 'codex-chat:stop',
  applyDraft: 'codex-chat:apply-draft',
  discardDraft: 'codex-chat:discard-draft',
} as const;

export const globalDraftColor = 'hsl(201 44% 54%)';
export const maxCodexMessageLength = 8000;

export interface CodexConnection {
  state: 'ready' | 'missing' | 'signed-out' | 'unavailable';
  detail: string;
  custom: boolean;
}

export interface CodexDraft {
  id: string;
  threadId?: string;
  color?: string;
  base: Board;
  candidate: Board;
}

export type CodexDraftResult = { ok: true } | { ok: false; error: string };

export type CodexReply =
  | { kind: 'answer'; text: string; draft?: CodexDraft; thread?: RegionThread }
  | { kind: 'stopped' }
  | { kind: 'error'; detail: string; reconnect?: boolean };

export interface CodexChatBridge {
  listRegions(token: string): Promise<RegionThread[]>;
  deleteRegion(token: string, id: string): Promise<void>;
  openRegion(token: string, anchor: RegionAnchor): Promise<RegionThread>;
  activateRegion(token: string, id: string): Promise<void>;
  updateRegionAnchor(token: string, id: string, anchor: RegionAnchor): Promise<void>;
  sendRegion(token: string, id: string, message: string): Promise<CodexReply>;
  connect(token: string): Promise<CodexConnection>;
  chooseBinary(token: string): Promise<CodexConnection | null>;
  send(token: string, message: string): Promise<CodexReply>;
  stop(token: string, threadId?: string): Promise<void>;
  applyDraft(token: string, id: string, threadId?: string): Promise<CodexDraftResult>;
  discardDraft(token: string, id: string, threadId?: string): Promise<CodexDraftResult>;
}
