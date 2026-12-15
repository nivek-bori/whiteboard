import type { RefObject } from 'react';
import type { Board } from '../shared/board';
import type { CodexDraft } from '../shared/codex-chat';
import type { EditorRequest, EditorUpdate, WindowState } from '../shared/ipc';
import { closeLeaf, firstPane, type Layout } from '../shared/pane-layout';
import type { CanvasHandle } from './components/Canvas';

export interface Snapshot {
  token: string;
  id: number;
  name: string;
  filename: string;
  board: Board;
}

interface DocumentRecord {
  state: WindowState;
  local: EditorUpdate & { board: Board };
  editing: Set<string>;
  draft: CodexDraft | null;
  hidden: boolean;
}

export type Binding = { token: string; snapshot?: Snapshot };
type Port = RefObject<CanvasHandle | null>;

/** Local generations advance synchronously, ahead of IPC acknowledgements.
 * Multiple cameras on one document share just one stream of those generations. */
export class Documents {
  root: Layout = firstPane;
  active = firstPane.id;
  lastLive = firstPane.id;
  bindings = new Map<string,Binding>();
  docs = new Map<string,DocumentRecord>();
  ports = new Map<string,Port>();
  constructor(readonly render: () => void) {}

  get liveId() {
    const view = this.bindings.get(this.active);
    if (!view?.snapshot) return this.active;
    if (this.bindings.get(this.lastLive)?.token === view.token) return this.lastLive;
    return this.ids(view.token)[0] ?? this.lastLive;
  }
  get live() { return this.forPane(this.liveId); }
  forPane(id:string) {
    const pane = this.bindings.get(id);
    return pane ? this.docs.get(pane.token) : undefined;
  }
  editor(id = this.active) { return this.ports.get(id)?.current ?? null; }
  ids(token:string) {
    return [...this.bindings].filter(([,item]) => !item.snapshot && item.token === token).map(([id])=>id);
  }
  private forget(token:string) {
    if (!this.ids(token).length) this.docs.delete(token);
  }

  bind(id:string, state:WindowState) {
    const prior = this.bindings.get(id);
    this.bindings.set(id, {token:state.token});
    if (prior && prior.token !== state.token) {
      this.ports.delete(id);
      this.forget(prior.token);
    }
    if (!this.docs.has(state.token)) {
      const {token,revision,generation,activityVersion,board} = state;
      this.docs.set(token,{state,local:{token,revision,generation,activityVersion,board,active:false},
        editing:new Set(),draft:null,hidden:false});
    } else this.receive(state);
    this.render();
  }

  receive(next:WindowState) {
    const doc = this.docs.get(next.token);
    if (!doc || next.sequence <= doc.state.sequence) return;
    const current = doc.local;
    if (next.revision > current.revision) {
      const keep = next.loadKind === 'external' && (current.active || current.generation > next.generation ||
        current.activityVersion > next.activityVersion);
      current.revision = next.revision;
      if (!keep) {
        current.generation = next.generation;
        current.board = next.board;
        for (const id of this.ids(next.token)) this.editor(id)?.load(next.board,false);
      }
      if (next.loadKind === 'external') window.boards.acknowledgeReload({...current,accepted:!keep});
    }
    doc.state = next;
    this.render();
  }

  focus(id:string, force=false) {
    const binding = this.bindings.get(id);
    if (!binding || (id === this.active && !force)) return;
    this.active = id;
    if (!binding.snapshot) this.lastLive = id;
    window.boards.focusPane(binding.snapshot ? null : id);
    this.render();
  }

  remove(id:string) {
    const old = this.bindings.get(id);
    if (!old) return;
    this.root = closeLeaf(this.root,id);
    this.bindings.delete(id);
    this.ports.delete(id);
    this.forget(old.token);
    if (this.lastLive === id) this.lastLive = [...this.bindings].find(([,p])=> !p.snapshot)![0];
    this.focus(this.active === id ? this.lastLive : this.active,true);
  }

  commit(id:string,token:string,board:Board) {
    const doc = this.docs.get(token);
    if (!doc || this.bindings.get(id)?.token !== token) return;
    doc.local = {...doc.local, board, generation: doc.local.generation + 1};
    window.boards.update(doc.local);
    for (const other of this.ids(token)) if (other !== id) this.editor(other)?.load(board,false);
    this.render();
  }

  activity(id:string,token:string,active:boolean) {
    const doc = this.docs.get(token);
    if (!doc || this.bindings.get(id)?.token !== token) return;
    if (active) doc.editing.add(id);
    else doc.editing.delete(id);
    if (doc.local.active === !!doc.editing.size) return;
    doc.local.active = !!doc.editing.size;
    doc.local.activityVersion++;
    const {board: _board,...update} = doc.local;
    window.boards.update(update);
  }

  handleRequest(request:EditorRequest) {
    const {id,token,action} = request;
    const doc = this.docs.get(token);
    const ids = this.ids(token);
    const editor = this.editor(ids.includes(this.active) ? this.active : ids[0]);
    let allowed = false;
    try {
      if (!doc || !editor || Date.now() >= request.expiresAt) return;
      if (action === 'finish') allowed = ids.every(key => this.editor(key)?.finish());
      else if (action === 'allow-use-disk') allowed = ids.every(key=>!this.editor(key)?.isPointerActive());
      else if (request.action === 'apply-history' || request.action === 'apply-codex') {
        if (doc.local.revision !== request.revision || doc.local.generation !== request.generation || doc.local.active) return;
        allowed = request.action === 'apply-history' ? editor.applyHistoryEdit(request.board) : editor.applyCodexEdit(request.board);
      }
    } catch { allowed = false; }
    finally { window.boards.editorResult({id,token,allowed}); }
  }
}
