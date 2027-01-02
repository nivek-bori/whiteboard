import { parseBoard } from '../shared/board';
import { laterWindow, mergeBoards } from '../shared/board-merge';
import { sameBoard } from '../shared/subboard';
import type { EditorUpdate } from '../shared/ipc';
import type { BoardFile } from './board-file';

export class WindowEditors {
  private readonly clients = new Map<BoardFile, Map<number, string[]>>();

  update(source: BoardFile, client: number, update: EditorUpdate): boolean {
    const before = source.snapshot();
    if (update.token !== source.token || typeof update.active !== 'boolean' ||
        !Number.isSafeInteger(update.revision) || update.revision < 0 || update.revision > before.revision ||
        !Number.isSafeInteger(update.generation) || update.generation < 0 ||
        !Number.isSafeInteger(update.activityVersion) || update.activityVersion < 0) {
      throw new Error('Invalid editor update.');
    }
    let board = update.board === undefined ? undefined : parseBoard(JSON.stringify(update.board));
    if (board && (update.generation <= before.generation || update.revision !== before.revision)) {
      if (!update.base) throw new Error('Missing base for a concurrent edit.');
      const base = parseBoard(JSON.stringify(update.base));
      board = mergeBoards(base, before.board, board, { ...laterWindow, deletions: source.deletions });
    }
    if (update.editing && (!Array.isArray(update.editing) || !update.editing.every(id => typeof id === 'string'))) {
      throw new Error('Invalid editor selection.');
    }
    this.activity(source, client, update.active, update.editing);
    const current = source.snapshot();
    const changed = board && !sameBoard(board, current.board);
    source.applyEditorUpdate({ ...update, board,
      revision: current.revision,
      generation: current.generation + Number(!!changed),
      activityVersion: current.activityVersion,
      active: this.active(source),
    });
    return true;
  }

  detach(source: BoardFile, client: number) {
    this.activity(source, client, false);
    const clients = this.clients.get(source);
    clients?.delete(client);
    if (!clients?.size) this.clients.delete(source);
    if (!this.active(source)) source.detachEditor();
  }

  active(source: BoardFile, except?: number) {
    return [...(this.clients.get(source)?.keys() ?? [])].some(client => client !== except);
  }

  private activity(source: BoardFile, client: number, active: boolean, editing?: string[]) {
    let clients = this.clients.get(source);
    if (!clients) { clients = new Map(); this.clients.set(source, clients); }
    const previous = clients.has(client);
    if (active) clients.set(client, editing ?? clients.get(client) ?? []);
    else clients.delete(client);
    source.setEditing(new Set([...clients.values()].flat()));
    if (previous === active) return;
    const state = source.snapshot();
    source.applyEditorUpdate({ token: state.token, revision: state.revision, generation: state.generation,
      activityVersion: state.activityVersion + 1, active: this.active(source) });
  }
}
