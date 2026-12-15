import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { validateBoard, type Arrow, type Board, type Box, type Tree } from '../shared/board';
import type { BoardVersion, HistoryStep, VersionKind } from '../shared/board-history';

export const CHECKPOINT_EDITS = 200;
export const CHECKPOINT_MS = 24 * 60 * 60 * 1000;
const FULL_EVERY = 100;
type Delta<T> = Record<string, T | null>;
interface Patch {
  boxes: Delta<Box>; arrows: Delta<Arrow>; trees: Delta<Tree>; hasTrees: boolean;
}

function changes<T>(a: Record<string, T>, b: Record<string, T>): Delta<T> {
  const delta: Delta<T> = Object.create(null);
  for (const id of Object.keys(a)) if (!Object.hasOwn(b, id)) delta[id] = null;
  for (const [id, value] of Object.entries(b)) if (!isDeepStrictEqual(a[id], value)) delta[id] = value;
  return delta;
}

function difference(previous: Board, current: Board): Patch | null {
  const patch = {
    boxes: changes(previous.boxes, current.boxes), arrows: changes(previous.arrows, current.arrows),
    trees: changes(previous.trees ?? {}, current.trees ?? {}), hasTrees: !!current.trees,
  };
  return Object.keys(patch.boxes).length || Object.keys(patch.arrows).length ||
    Object.keys(patch.trees).length || !!previous.trees !== !!current.trees ? patch : null;
}

function replaceEntries<T>(next: Record<string, T>, patch: Delta<T>) {
  for (const [id, value] of Object.entries(patch)) {
    if (value === null) delete next[id];
    else Object.defineProperty(next, id, { value, writable: true, enumerable: true, configurable: true });
  }
}

function unpack(bytes: Uint8Array) { return JSON.parse(inflateRawSync(bytes).toString('utf8')); }
function pack(value: unknown) { return deflateRawSync(Buffer.from(JSON.stringify(value)), { level: 1 }); }

function canonicalPath(path: string) {
  try { return realpathSync(path); } catch { return resolve(path); }
}

interface Track { id: string; cursor: number; edits: number; checkpoint: number; time: number; }
interface Frame { id: number; parent: number | null; distance: number; data: Uint8Array; }
export interface Traversal { from: number; to: number; direction: HistoryStep; board: Board; }

/** Revision data is immutable. Save As can fork the chain without duplicating old board snapshots. */
export class BoardHistory {
  private readonly db: DatabaseSync;
  private track!: Track;
  private lastBoard!: Board;
  private path: string | null;
  private closed = false;

  constructor(directory: string, path: string | null, board: Board, private now: () => number = Date.now) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(directory, 'board-history.sqlite'));
    this.path = path && canonicalPath(path);
    try {
      this.db.exec(`PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS frame(id INTEGER PRIMARY KEY, owner TEXT NOT NULL, parent INTEGER, distance INTEGER NOT NULL, data BLOB NOT NULL);
        CREATE INDEX IF NOT EXISTS frame_owner ON frame(owner);
        CREATE TABLE IF NOT EXISTS track(id TEXT PRIMARY KEY, path TEXT UNIQUE, cursor INTEGER NOT NULL, edits INTEGER NOT NULL, checkpoint INTEGER NOT NULL, time INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS marker(id INTEGER PRIMARY KEY, track TEXT NOT NULL, frame INTEGER NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, time INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS marker_track ON marker(track,time DESC,id DESC);
        CREATE TABLE IF NOT EXISTS redo(id INTEGER PRIMARY KEY, track TEXT NOT NULL, frame INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS redo_track ON redo(track,id DESC);`);
      this.atomic(() => {
        const old = this.path ? this.db.prepare('SELECT * FROM track WHERE path=?').get(this.path) as unknown as Track | undefined : undefined;
        if (old) {
          this.track = old;
          this.lastBoard = this.reconstruct(old.cursor);
          this.append(board, true);
        } else {
          const id = randomUUID();
          const cursor = this.insert('INSERT INTO frame(owner,parent,distance,data) VALUES(?,NULL,0,?)', id, pack(board));
          const time = this.now();
          this.run('INSERT INTO track VALUES(?,?,?,0,?,?)', id, this.path, cursor, cursor, time);
          this.track = { id, cursor, edits: 0, checkpoint: cursor, time };
          this.lastBoard = board;
          this.mark('Initial version', 'initial');
        }
      });
    } catch (error) { this.db.close(); throw error; }
  }

  private run(sql: string, ...args: SQLInputValue[]) { return this.db.prepare(sql).run(...args); }
  private insert(sql: string, ...args: SQLInputValue[]) { return Number(this.run(sql, ...args).lastInsertRowid); }

  private atomic<T>(op: () => T): T {
    const previous = this.track && { ...this.track };
    const previousBoard = this.lastBoard;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.track) {
        const row = this.db.prepare('SELECT cursor,path FROM track WHERE id=?').get(this.track.id);
        if (row?.cursor !== this.track.cursor || row.path !== this.path) throw new Error('History changed in another window. Reopen the board before editing its history.');
      }
      const value = op();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      this.track = previous;
      this.lastBoard = previousBoard;
      throw error;
    }
  }

  private frame(id: number): Frame {
    const value = this.db.prepare('SELECT id,parent,distance,data FROM frame WHERE id=?').get(id);
    if (!value) throw new Error('A stored history revision is missing.');
    return value as unknown as Frame;
  }

  private reconstruct(id: number): Board {
    const patches: Patch[] = [];
    let frame = this.frame(id);
    while (frame.distance !== 0) {
      if (frame.parent === null || frame.parent >= frame.id || patches.length >= FULL_EVERY) throw new Error('Invalid history revision chain.');
      patches.push(unpack(frame.data));
      frame = this.frame(frame.parent);
    }
    const board = unpack(frame.data) as Board;
    for (const patch of patches.reverse()) {
      replaceEntries(board.boxes, patch.boxes);
      replaceEntries(board.arrows, patch.arrows);
      if (patch.hasTrees) { board.trees ??= {}; replaceEntries(board.trees, patch.trees); }
      else delete board.trees;
    }
    validateBoard(board);
    return board;
  }

  private mark(name: string, kind: VersionKind) {
    const t = this.track;
    this.run('INSERT INTO marker(track,frame,name,kind,time) VALUES(?,?,?,?,?)', t.id, t.cursor, name, kind, this.now());
    t.edits = 0;
    t.checkpoint = t.cursor;
    t.time = this.now();
    this.run('UPDATE track SET edits=0,checkpoint=?,time=? WHERE id=?', t.checkpoint, t.time, t.id);
  }

  private append(board: Board, external: boolean) {
    const patch = difference(this.lastBoard, board);
    if (!patch) return;
    const t = this.track;
    const row = this.db.prepare('SELECT distance FROM frame WHERE id=?').get(t.cursor)!;
    const distance = (Number(row.distance) + 1) % FULL_EVERY;
    t.cursor = this.insert('INSERT INTO frame(owner,parent,distance,data) VALUES(?,?,?,?)',
      t.id, t.cursor, distance, pack(distance ? patch : board));
    t.edits++;
    this.run('UPDATE track SET cursor=?,edits=? WHERE id=?', t.cursor, t.edits, t.id);
    this.run('DELETE FROM redo WHERE track=?', t.id);
    this.lastBoard = board;
    if (external) this.mark('External edit', 'external');
    else if (t.edits >= CHECKPOINT_EDITS || this.now() - t.time >= CHECKPOINT_MS) this.mark('Automatic version', 'automatic');
  }

  record(board: Board, external = false) { this.atomic(() => this.append(board, external)); }

  checkpointIfDue() {
    if (!this.track.edits || this.track.checkpoint === this.track.cursor || this.now() - this.track.time < CHECKPOINT_MS) return false;
    this.atomic(() => this.mark('Automatic version', 'automatic'));
    return true;
  }

  named(name: string) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 160) throw new Error('Use a version name of 1–160 characters.');
    this.atomic(() => this.mark(name.trim(), 'named'));
  }

  list(): BoardVersion[] {
    return this.db.prepare('SELECT id,frame,name,kind,time FROM marker WHERE track=? ORDER BY time DESC,id DESC')
      .all(this.track.id) as unknown as BoardVersion[];
  }

  preview(id: number) {
    const row = this.db.prepare('SELECT frame FROM marker WHERE id=? AND track=?').get(id, this.track.id);
    if (!row) throw new Error('This version is unavailable on the current board.');
    return this.reconstruct(Number(row.frame));
  }

  get currentFrame() { return this.track.cursor; }

  get canUndo() {
    return this.db.prepare('SELECT parent FROM frame WHERE id=?').get(this.track.cursor)?.parent != null;
  }

  plan(direction: HistoryStep): Traversal | null {
    const { id, cursor } = this.track;
    const target = direction === 'undo'
      ? this.db.prepare('SELECT parent AS value FROM frame WHERE id=?').get(cursor)?.value
      : this.db.prepare('SELECT frame AS value FROM redo WHERE track=? ORDER BY id DESC LIMIT 1').get(id)?.value;
    return typeof target === 'number' ? { from: cursor, to: target, direction, board: this.reconstruct(target) } : null;
  }

  move(step: Traversal) {
    this.atomic(() => {
      if (this.track.cursor !== step.from) throw new Error('The board changed during undo or redo.');
      const { id } = this.track;
      if (step.direction === 'undo') this.run('INSERT INTO redo(track,frame) VALUES(?,?)', id, step.from);
      else this.run('DELETE FROM redo WHERE id=(SELECT id FROM redo WHERE track=? ORDER BY id DESC LIMIT 1)', id);
      this.run('UPDATE track SET cursor=? WHERE id=?', step.to, id);
      this.track.cursor = step.to;
      this.lastBoard = step.board;
    });
  }

  bind(destination: string) {
    const path = canonicalPath(destination);
    if (path === this.path) return;
    this.atomic(() => {
      const t = this.track;
      const old = this.db.prepare('SELECT id,cursor FROM track WHERE path=?').get(path);
      // An explicitly overwritten destination keeps its earlier checkpoints available.
      if (old) {
        this.run("INSERT INTO marker(track,frame,name,kind,time) VALUES(?,?,'Before replacement','automatic',?)", old.id, old.cursor, this.now());
        this.run('UPDATE track SET path=NULL WHERE id=?', old.id);
      }
      if (this.path === null) this.run('UPDATE track SET path=? WHERE id=?', path, t.id);
      else {
        const id = randomUUID();
        this.run('INSERT INTO track VALUES(?,?,?,?,?,?)', id, path, t.cursor, t.edits, t.checkpoint, t.time);
        this.run('INSERT INTO marker(track,frame,name,kind,time) SELECT ?,frame,name,kind,time FROM marker WHERE track=? ORDER BY id', id, t.id);
        this.run('INSERT INTO redo(track,frame) SELECT ?,frame FROM redo WHERE track=? ORDER BY id', id, t.id);
        this.track = { ...t, id };
      }
      if (old) this.run('UPDATE marker SET track=? WHERE track=?', this.track.id, old.id);
    });
    this.path = path;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.path === null) this.atomic(() => {
        const id = this.track.id;
        for (const table of ['marker', 'redo']) this.run('DELETE FROM ' + table + ' WHERE track=?', id);
        this.run('DELETE FROM frame WHERE owner=?', id);
        this.run('DELETE FROM track WHERE id=?', id);
      });
    } finally { this.db.close(); }
  }
}
