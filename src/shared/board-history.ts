import type { Board } from './board';

export type HistoryStep = 'undo' | 'redo';
export type VersionKind = 'initial' | 'automatic' | 'named' | 'external';
export interface BoardVersion {
  id: number;
  frame: number;
  name: string;
  kind: VersionKind;
  time: number;
}
export interface HistoryBridge {
  list(token: string, path?: readonly string[]): Promise<BoardVersion[]>;
  name(token: string, name: string, path?: readonly string[]): Promise<void>;
  preview(token: string, id: number, path?: readonly string[]): Promise<Board>;
  restore(token: string, id: number, path?: readonly string[]): Promise<boolean>;
  step(token: string, action: HistoryStep, path?: readonly string[], holdId?: string): Promise<boolean>;
}
export const historyIpc = {
  list: 'board-history:list', name: 'board-history:name', preview: 'board-history:preview',
  restore: 'board-history:restore', step: 'board-history:step',
} as const;
