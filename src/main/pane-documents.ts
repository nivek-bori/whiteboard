import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { BoardFile } from './board-file';

export async function canonicalDestination(path: string) {
  const absolute = resolve(path);
  return realpath(absolute).catch(async (error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return join(await realpath(dirname(absolute)), basename(absolute));
  });
}

export async function isSameFile(left: string, right: string) {
  if (resolve(left) === resolve(right)) return true;
  try {
    const [first, second] = await Promise.all([stat(left, { bigint: true }), stat(right, { bigint: true })]);
    return first.dev === second.dev && first.ino === second.ino;
  } catch {
    return false;
  }
}

export class PaneDocuments {
  private readonly panes = new Map<string, BoardFile>();
  private focused: string | null = null;
  private lastLive: string | undefined;

  constructor(private readonly onRelease: (source: BoardFile) => void) {}

  get focusedPaneId() { return this.focused; }
  get replacementPaneId() { return this.lastLive; }
  get size() { return this.panes.size; }

  entries() { return this.panes.entries(); }
  pane(id: string) { return this.panes.get(id); }
  active() { return this.focused === null ? undefined : this.pane(this.focused); }
  all() { return [...new Set(this.panes.values())]; }
  document(token: unknown) { return this.all().find(source => source.token === token); }
  isLastView(source: BoardFile) {
    return [...this.panes.values()].filter(document => document === source).length === 1;
  }

  async findPath(path: string, except?: BoardFile) {
    for (const source of this.all()) {
      if (source !== except && source.currentPath && await isSameFile(source.currentPath, path)) return source;
    }
    return undefined;
  }

  focus(id: string | null) {
    if (id !== null && !this.panes.has(id)) return false;
    this.focused = id;
    if (id !== null) this.lastLive = id;
    return true;
  }

  bind(id: string, source: BoardFile) {
    const previous = this.panes.get(id);
    this.panes.set(id, source);
    if (!this.lastLive) this.focus(id);
    if (previous && previous !== source) this.releaseIfUnbound(previous);
  }

  close(id: string) {
    const source = this.panes.get(id);
    if (!source || this.size <= 1) return false;
    this.panes.delete(id);
    if (this.lastLive === id) this.lastLive = this.panes.keys().next().value;
    if (this.focused === id) this.focus(this.lastLive ?? null);
    this.releaseIfUnbound(source);
    return true;
  }

  clear() {
    const sources = this.all();
    this.panes.clear();
    this.focused = null;
    this.lastLive = undefined;
    for (const source of sources) this.onRelease(source);
  }

  private releaseIfUnbound(source: BoardFile) {
    if (![...this.panes.values()].includes(source)) this.onRelease(source);
  }
}
