export const codexChatIpc = {
  connect: 'codex-chat:connect',
  chooseBinary: 'codex-chat:choose-binary',
  useDefault: 'codex-chat:use-default',
  send: 'codex-chat:send',
  stop: 'codex-chat:stop',
} as const;

export const maxCodexMessageLength = 8000;

export interface CodexConnection {
  state: 'ready' | 'missing' | 'signed-out' | 'unavailable';
  detail: string;
  custom: boolean;
}

export type CodexReply =
  | { kind: 'answer'; text: string }
  | { kind: 'stopped' }
  | { kind: 'error'; detail: string; reconnect?: boolean };

export interface CodexChatBridge {
  connect(token: string): Promise<CodexConnection>;
  chooseBinary(token: string): Promise<CodexConnection | null>;
  useDefault(token: string): Promise<CodexConnection>;
  send(token: string, message: string): Promise<CodexReply>;
  stop(token: string): Promise<void>;
}
