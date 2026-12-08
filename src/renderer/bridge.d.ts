import type { BoardBridge } from '../shared/ipc';

declare global {
  interface Window {
    boards: BoardBridge;
  }
}

export {};
