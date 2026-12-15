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
  list(token: string): Promise<BoardVersion[]>;
  name(token: string, name: string): Promise<void>;
  preview(token: string, id: number): Promise<Board>;
  restore(token: string, id: number): Promise<boolean>;
  step(token: string, action: HistoryStep): Promise<boolean>;
}
export const historyIpc = {
  list: 'board-history:list', name: 'board-history:name', preview: 'board-history:preview',
  restore: 'board-history:restore', step: 'board-history:step',
} as const;
