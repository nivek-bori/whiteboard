import { parseBoard } from '../shared/board';
import { sameBoard } from '../shared/subboard';
import type { EditorUpdate, ReloadResponse } from '../shared/ipc';
import type { BoardFile } from './board-file';

export class WindowEditors {
  private readonly clients = new Map<BoardFile, Map<number, boolean>>();

  update(source: BoardFile, client: number, update: EditorUpdate): boolean {
    const before = source.snapshot();
    if (update.token !== source.token || typeof update.active !== 'boolean' ||
        !Number.isSafeInteger(update.revision) || update.revision < 0 || update.revision > before.revision ||
        !Number.isSafeInteger(update.generation) || update.generation < 0 ||
        !Number.isSafeInteger(update.activityVersion) || update.activityVersion < 0) {
      throw new Error('Invalid editor update.');
    }
    const board = update.board === undefined ? undefined : parseBoard(JSON.stringify(update.board));
    if (board && (update.generation <= before.generation || update.revision !== before.revision)) {
      if (!sameBoard(board, before.board)) return false;
    }
    this.activity(source, client, update.active);
    const current = source.snapshot();
    source.applyEditorUpdate({ ...update, board,
      generation: board && update.generation > before.generation ? before.generation + 1 : before.generation,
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

  acknowledgeReload(source: BoardFile, response: ReloadResponse) {
    source.acknowledgeReload({ ...response, active: this.active(source), activityVersion: source.snapshot().activityVersion });
  }

  active(source: BoardFile, except?: number) {
    return [...(this.clients.get(source) ?? [])].some(([client, active]) => client !== except && active);
  }

  private activity(source: BoardFile, client: number, active: boolean) {
    let clients = this.clients.get(source);
    if (!clients) { clients = new Map(); this.clients.set(source, clients); }
    const previous = clients.get(client) ?? false;
    clients.set(client, active);
    if (previous === active) return;
    const state = source.snapshot();
    source.applyEditorUpdate({ token: state.token, revision: state.revision, generation: state.generation,
      activityVersion: state.activityVersion + 1, active: this.active(source) });
  }
}
