export type ChatProvider = 'codex' | 'blob';
export const chatProviderNames: Record<ChatProvider, string> = { codex: 'Codex', blob: 'Blob' };
export const chatProviderIpc = { get: 'chat-provider:get', set: 'chat-provider:set', changed: 'chat-provider:changed' } as const;

export function isChatProvider(value: unknown): value is ChatProvider {
  return value === 'codex' || value === 'blob';
}

export interface ChatProviderBridge {
  get(): Promise<ChatProvider>;
  set(provider: ChatProvider): Promise<void>;
  onChange(listener: (provider: ChatProvider) => void): () => void;
}

declare global {
  interface Window {
    chatProvider: ChatProviderBridge;
  }
}
