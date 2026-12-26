export const maxChatInstructionsLength = 4000;
export const chatInstructionsIpc = { get: 'chat-instructions:get', set: 'chat-instructions:set' } as const;

export interface ChatInstructionsBridge {
  get(): Promise<string>;
  set(instructions: string): Promise<void>;
}

declare global {
  interface Window {
    chatInstructions: ChatInstructionsBridge;
  }
}
