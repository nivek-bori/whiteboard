import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { parseBoard, type Board } from '../shared/board';
import { sameStructure } from '../shared/subboard';
import type { Revision } from './board-file';

export function revisionId(canonical: string, author: 'app' | 'skill' = 'app') {
  return author[0] + createHash('sha256').update(canonical).digest('hex').slice(0, 24);
}

export function stampBoard(canonical: string, marker = revisionId(canonical)) {
  return `{\n  "revision": "${marker}",\n${canonical.slice(2)}`;
}

function pathId(path: string) {
  return createHash('sha256').update(path).digest('base64url').slice(0, 16);
}

function collectChanged(before: Board | undefined, after: Board, changed: Set<string>, prefix = '') {
  for (const [id, box] of Object.entries(after.boxes)) {
    const prior = before?.boxes[id];
    if (sameStructure(prior, box)) continue;
    changed.add(prefix + id);
    if (box.subboard) collectChanged(prior?.subboard, box.subboard, changed, prefix + id + '/');
  }
  for (const [id, arrow] of Object.entries(after.arrows)) {
    if (!sameStructure(before?.arrows[id], arrow)) {
      changed.add(prefix + arrow.from);
      changed.add(prefix + arrow.to);
    }
  }
}

export function needsRevision(revision: Revision) {
  return !!revision.marker && revision.marker.slice(1) !== revisionId(revision.canonical).slice(1);
}

export class BoardRevisions {
  private inherited: ReadonlySet<string>;
  readonly deletions = new Map<string, 'app' | 'file'>();
  private readonly snapshots = new Map<string, Buffer>();
  private size = 0;
  private fallback?: Board;
  private readonly touched = new Map<string, number>();
  editing = new Set<string>();

  constructor(initial?: Revision) {
    this.fallback = initial?.board;
    this.inherited = initial?.outside ?? new Set();
  }

  get outside() {
    const ids = new Set([...this.inherited].filter(id => !id.startsWith('@')));
    for (const [path, author] of this.deletions) {
      if (author === 'file') ids.add(pathId(path));
      else ids.delete(pathId(path));
    }
    return ids;
  }

  trackDeletions(before: Board, after: Board, author: 'app' | 'file', inherited?: ReadonlySet<string>, prefix = '') {
    if (inherited && !prefix) this.inherited = inherited;
    for (const records of ['boxes', 'arrows'] as const) {
      for (const id of Object.keys(before[records])) {
        if (!Object.hasOwn(after[records], id)) this.deletions.set(prefix + id, inherited?.has(pathId(prefix + id)) ? 'file' : author);
      }
      for (const id of Object.keys(after[records])) this.deletions.delete(prefix + id);
    }
    for (const [id, box] of Object.entries(before.boxes)) {
      const next = after.boxes[id]?.subboard;
      if (box.subboard && next !== box.subboard) {
        this.trackDeletions(box.subboard, next ?? { schemaVersion: 1, boxes: {}, arrows: {} }, author, inherited, prefix + id + '/');
      }
    }
  }

  edited(before: Board, after: Board) {
    this.trackDeletions(before, after, 'app');
    const changed = new Set<string>();
    collectChanged(before, after, changed);
    const now = Date.now();
    for (const [id, time] of this.touched) if (time < now - 10_000) this.touched.delete(id);
    for (const id of changed) this.touched.set(id, now);
  }

  protectedIds(outside?: ReadonlySet<string>) {
    const ids = new Set(this.editing);
    for (const [id, time] of this.touched) if (time >= Date.now() - 10_000) ids.add(id);
    if (outside) for (const id of ids) if (!outside.has(pathId(id))) ids.delete(id);
    return ids;
  }

  remember(previous: Revision) {
    const key = revisionId(previous.canonical);
    if (this.snapshots.has(key)) return;
    const saved = deflateRawSync(previous.canonical, { level: 1 });
    this.size += saved.length;
    this.snapshots.set(key, saved);
    while (this.size > 32 * 1024 * 1024 || this.snapshots.size > 8192) {
      const [first, bytes] = this.snapshots.entries().next().value!;
      this.size -= bytes.length;
      this.snapshots.delete(first);
    }
  }

  base(accepted: Revision, incoming: Revision) {
    const parent = !needsRevision(incoming) && incoming.outside
      ? [...incoming.outside].find(id => /^@[as][0-9a-f]{24}$/.test(id))?.slice(1) : undefined;
    const marker = parent ?? incoming.marker;
    if (marker) {
      const key = 'a' + marker.slice(1);
      if (key === revisionId(incoming.canonical) || key === revisionId(accepted.canonical)) return accepted.board;
      const bytes = this.snapshots.get(key);
      if (bytes) return parseBoard(inflateRawSync(bytes).toString('utf8'));
    }
    return this.fallback ?? accepted.board;
  }

  observed(incoming: Revision) {
    this.fallback = incoming.board;
  }
}
