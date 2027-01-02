import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { validateBoard, type Arrow, type Board, type Box, type Tree } from '../shared/board';
import type { BoardVersion, HistoryStep, VersionKind } from '../shared/board-history';
import { appendRun, sameFormats, type FormatRun } from '../shared/inline-format';
import { sameStructure, stripSubboards } from '../shared/subboard';
import type { UntitledHistoryIdentity } from '../shared/workspace-session';

export const CHECKPOINT_EDITS = 200;
export const CHECKPOINT_MS = 60 * 60 * 1000;
const FULL_EVERY = 100;
type Delta<T> = Record<string, T | null>;
interface Patch {
  boxes: Delta<Box>; arrows: Delta<Arrow>; trees: Delta<Tree>; hasTrees: boolean;
}

function canonicalFormats(formats: Box['formats']): FormatRun[] {
  const result: FormatRun[] = [];
  for (const run of formats ?? []) appendRun(result, run.start, run.end, run);
  return result;
}

function sameHistoryBox(previous: Box | undefined, current: Box): boolean {
  if (previous === current) return true;
  if (previous === undefined) return false;
  const { formats: oldFormats, subboard: oldSubboard, ...oldFields } = previous;
  const { formats: newFormats, subboard: newSubboard, ...newFields } = current;
  if (!sameStructure(oldFields, newFields) ||
      (!sameFormats(oldFormats, newFormats) && !sameFormats(canonicalFormats(oldFormats), canonicalFormats(newFormats)))) return false;
  if (oldSubboard === newSubboard) return true;
  if (oldSubboard === undefined || newSubboard === undefined) return false;
  const { boxes: oldBoxes, ...oldBoard } = oldSubboard;
  const { boxes: newBoxes, ...newBoard } = newSubboard;
  const ids = Object.keys(newBoxes);
  return sameStructure(oldBoard, newBoard) && Object.keys(oldBoxes).length === ids.length &&
    ids.every(id => Object.hasOwn(oldBoxes, id) && sameHistoryBox(oldBoxes[id], newBoxes[id]));
}

function changes<T>(a: Record<string, T>, b: Record<string, T>, equal: (previous: T | undefined, current: T) => boolean = sameStructure): Delta<T> {
  const delta: Delta<T> = Object.create(null);
  for (const id of Object.keys(a)) if (!Object.hasOwn(b, id)) delta[id] = null;
  for (const [id, value] of Object.entries(b)) if (!Object.hasOwn(a, id) || !equal(a[id], value)) delta[id] = value;
  return delta;
}

function difference(previous: Board, current: Board): Patch {
  return {
    boxes: changes(previous.boxes, current.boxes, sameHistoryBox), arrows: changes(previous.arrows, current.arrows),
    trees: changes(previous.trees ?? {}, current.trees ?? {}), hasTrees: !!current.trees,
  };
}

function hasChanges(previous: Board, patch: Patch) {
  return !!(Object.keys(patch.boxes).length || Object.keys(patch.arrows).length ||
    Object.keys(patch.trees).length || patch.hasTrees !== !!previous.trees);
}

function sameFrame(before: Board, after: Board) {
  return !hasChanges(before, difference(before, after));
}

function replaceEntries<T>(next: Record<string, T>, patch: Delta<T>) {
  for (const [id, value] of Object.entries(patch)) {
    if (value === null) delete next[id];
    else Object.defineProperty(next, id, { value, writable: true, enumerable: true, configurable: true });
  }
}

function unpack(bytes: Uint8Array) { return JSON.parse(inflateRawSync(bytes).toString('utf8')); }
function pack(value: unknown) { return deflateRawSync(Buffer.from(JSON.stringify(value)), { level: 1 }); }

function withPose(board: Board, boxes?: Delta<Box>): Board {
  if (!boxes) return board;
  const next = { ...board, boxes: { ...board.boxes } };
  replaceEntries(next.boxes, boxes);
  validateBoard(next);
  return next;
}

function canonicalPath(path: string) {
  try { return realpathSync(path); } catch { return resolve(path); }
}

interface Track { id: string; cursor: number; edits: number; checkpoint: number; time: number; checkpoint_marker: number | null; }
interface Frame { id: number; parent: number | null; distance: number; data: Uint8Array; }
type Marker = BoardVersion & { pose: Uint8Array | null };
export class DivergedHistory extends Error {}

export interface Traversal { from: number; redoFrom?: number; to: number; direction: HistoryStep; board: Board; }

/** Revision data is immutable. Save As can fork the chain without duplicating old board snapshots. */
export class BoardHistory {
  private readonly db: DatabaseSync;
  private track!: Track;
  private lastBoard!: Board;
  private immutableBoard!: Board;
  private pose?: Uint8Array;
  private path: string | null;
  private closed = false;
  private retainedDocument?: string;
  private scopeCursors?: Map<string, number>;
  private awaitingDisk = false;

  constructor(directory: string, path: string | null, board: Board,
    private now: () => number = () => Date.now(), recovered?: UntitledHistoryIdentity, private readonly boardPath?: readonly string[],
    cursorAtOpen?: number | null) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(directory, 'board-history.sqlite'));
    this.path = path && this.trackKey(path);
    try {
      this.db.exec(`PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS frame(id INTEGER PRIMARY KEY, owner TEXT NOT NULL, parent INTEGER, distance INTEGER NOT NULL, data BLOB NOT NULL);
        CREATE INDEX IF NOT EXISTS frame_owner ON frame(owner);
        CREATE TABLE IF NOT EXISTS track(id TEXT PRIMARY KEY, path TEXT UNIQUE, cursor INTEGER NOT NULL, edits INTEGER NOT NULL, checkpoint INTEGER NOT NULL, time INTEGER NOT NULL, checkpoint_marker INTEGER);
        CREATE TABLE IF NOT EXISTS recovery(document TEXT PRIMARY KEY, track TEXT NOT NULL, frame INTEGER, pose BLOB);
        CREATE TABLE IF NOT EXISTS marker(id INTEGER PRIMARY KEY, track TEXT NOT NULL, frame INTEGER NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, time INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS marker_track ON marker(track,time DESC,id DESC);
        CREATE TABLE IF NOT EXISTS marker_alias(track TEXT NOT NULL, prior INTEGER NOT NULL, marker INTEGER NOT NULL, PRIMARY KEY(track,prior));
        CREATE TABLE IF NOT EXISTS redo(id INTEGER PRIMARY KEY, track TEXT NOT NULL, frame INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS redo_track ON redo(track,id DESC);
        CREATE TABLE IF NOT EXISTS pose(track TEXT NOT NULL, frame INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(track,frame));
        `);
      this.atomic(() => {
        if (!this.db.prepare('PRAGMA table_info(marker)').all().some(column => column.name === 'pose')) {
          this.db.exec('ALTER TABLE marker ADD COLUMN pose BLOB');
        }
        if (!this.db.prepare('PRAGMA table_info(track)').all().some(column => column.name === 'checkpoint_marker')) {
          this.db.exec('ALTER TABLE track ADD COLUMN checkpoint_marker INTEGER');
        }
        if (!this.db.prepare('PRAGMA table_info(recovery)').all().some(column => column.name === 'frame')) {
          this.db.exec(`ALTER TABLE recovery RENAME TO prior_recovery;
            CREATE TABLE recovery(document TEXT PRIMARY KEY, track TEXT NOT NULL, frame INTEGER, pose BLOB);
            INSERT INTO recovery(document,track) SELECT document,track FROM prior_recovery;
            DROP TABLE prior_recovery;`);
        }
        this.db.exec('CREATE INDEX IF NOT EXISTS recovery_track ON recovery(track)');
        const row = this.path ? this.db.prepare('SELECT * FROM track WHERE path=?').get(this.path)
          : recovered && this.db.prepare(`SELECT t.*,r.frame AS recovery_frame,r.pose AS recovery_pose
            FROM track t JOIN recovery r ON r.track=t.id
            WHERE t.path IS NULL AND t.id=? AND r.document=?`).get(recovered.track, recovered.document);
        let old = row as unknown as Track | undefined;
        if (old && this.path === null) {
          const savedFrame = row?.recovery_frame;
          const saved = typeof savedFrame === 'number'
            ? this.posedFrame(savedFrame, row?.recovery_pose as Uint8Array | undefined)
            : this.posedFrame(old.cursor, this.framePose(old.cursor, old.id));
          if (!sameFrame(saved, board)) old = undefined;
        }
        if (this.path && this.boardPath?.length === 0) {
          this.scopeCursors = new Map(this.scopedTracks(this.path).map(row => [row.key, row.cursor]));
        }
        if (old) {
          this.track = old;
          this.setCursorBoards(old.cursor);
          if (cursorAtOpen !== undefined && old.cursor !== cursorAtOpen && !sameFrame(this.lastBoard, board)) {
            this.awaitingDisk = true;
            this.lastBoard = board;
            return;
          }
          if (this.path !== null) this.append(board, true);
          this.checkpoint();
        } else {
          const id = randomUUID();
          const cursor = this.insert('INSERT INTO frame(owner,parent,distance,data) VALUES(?,NULL,0,?)', id, pack(board));
          const time = this.now();
          this.run('INSERT INTO track(id,path,cursor,edits,checkpoint,time) VALUES(?,?,?,0,?,?)', id, this.path, cursor, cursor, time);
          this.track = { id, cursor, edits: 0, checkpoint: cursor, time, checkpoint_marker: null };
          this.lastBoard = this.immutableBoard = board;
          this.mark('Initial version', 'initial');
        }
      });
    } catch (error) { this.db.close(); throw error; }
  }

  private run(sql: string, ...args: SQLInputValue[]) { return this.db.prepare(sql).run(...args); }
  private insert(sql: string, ...args: SQLInputValue[]) { return Number(this.run(sql, ...args).lastInsertRowid); }

  private atomic<T>(op: () => T, external?: Board, follow = false): T {
    const previous = this.track && { ...this.track };
    const previousBoard = this.lastBoard;
    const previousImmutable = this.immutableBoard;
    const previousPose = this.pose;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.track) {
        const row = this.db.prepare(`SELECT cursor,path,edits,checkpoint,time,checkpoint_marker,
          (SELECT data FROM pose WHERE track=t.id AND frame=t.cursor) IS ? AS same_pose
          FROM track AS t WHERE id=?`).get(this.pose ?? null, this.track.id);
        const stale = 'History changed in another window. Reopen the board before editing its history.';
        if (!row || row.path !== this.path) throw new DivergedHistory(stale);
        if (this.awaitingDisk || row.cursor !== this.track.cursor || !row.same_pose) {
          if (this.path === null) throw new Error(stale);
          if (!external && !follow) throw new DivergedHistory(stale);
          this.setCursorBoards(Number(row.cursor));
          if (!follow && external && !sameFrame(this.lastBoard, external)) throw new DivergedHistory(stale);
          this.track.cursor = Number(row.cursor);
        }
        const { edits, checkpoint, time, checkpoint_marker } = row as unknown as Track;
        Object.assign(this.track, { edits, checkpoint, time, checkpoint_marker });
      }
      const value = op();
      this.db.exec('COMMIT');
      if (external || follow) this.awaitingDisk = false;
      return value;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      this.track = previous;
      this.lastBoard = previousBoard;
      this.immutableBoard = previousImmutable;
      this.pose = previousPose;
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
    return this.boardPath ? stripSubboards(board) : board;
  }

  private framePose(id: number, track = this.track.id) {
    return this.db.prepare('SELECT data FROM pose WHERE track=? AND frame=?').get(track, id)?.data as Uint8Array | undefined;
  }

  private posedFrame(id: number, pose?: Uint8Array) {
    const board = withPose(this.reconstruct(id), pose && unpack(pose));
    return this.boardPath ? stripSubboards(board) : board;
  }

  private setCursorBoards(id: number) {
    this.pose = this.framePose(id);
    this.immutableBoard = this.reconstruct(id);
    const board = withPose(this.immutableBoard, this.pose && unpack(this.pose));
    this.lastBoard = this.boardPath ? stripSubboards(board) : board;
  }

  private mark(name: string, kind: VersionKind, time = this.now()) {
    const t = this.track;
    t.checkpoint_marker = this.insert('INSERT INTO marker(track,frame,name,kind,time,pose) VALUES(?,?,?,?,?,?)',
      t.id, t.cursor, name, kind, time, this.pose ?? null);
    t.edits = 0;
    t.checkpoint = t.cursor;
    t.time = time;
    this.run('UPDATE track SET edits=0,checkpoint=?,time=?,checkpoint_marker=? WHERE id=?', t.checkpoint, time, t.checkpoint_marker, t.id);
  }

  private append(board: Board, external: boolean) {
    const visible = difference(this.lastBoard, board);
    if (!hasChanges(this.lastBoard, visible)) {
      this.lastBoard = board;
      return;
    }
    // A delta's parent always reconstructs without its mutable overlay.
    const patch = this.pose ? difference(this.immutableBoard, board) : visible;
    const t = this.track;
    const row = this.db.prepare('SELECT distance FROM frame WHERE id=?').get(t.cursor)!;
    const distance = (Number(row.distance) + 1) % FULL_EVERY;
    t.cursor = this.insert('INSERT INTO frame(owner,parent,distance,data) VALUES(?,?,?,?)',
      t.id, t.cursor, distance, pack(distance ? patch : board));
    t.edits++;
    this.run('UPDATE track SET cursor=?,edits=? WHERE id=?', t.cursor, t.edits, t.id);
    this.run('DELETE FROM redo WHERE track=?', t.id);
    this.lastBoard = this.immutableBoard = board;
    this.pose = undefined;
    if (external) this.mark('External edit', 'external');
    else this.checkpoint();
  }

  record(board: Board, external = false, follow = false) {
    const previous = this.awaitingDisk ? 0 : this.track.cursor;
    this.atomic(() => {
      if (external && follow && (this.awaitingDisk || previous !== this.track.cursor)) {
        let cursor = this.track.cursor;
        for (let remaining = FULL_EVERY; cursor > previous && remaining > 0; remaining--) {
          const parent = this.frame(cursor).parent;
          if (!parent || parent <= previous) break;
          if (sameFrame(this.posedFrame(parent, this.framePose(parent)), board)) return;
          cursor = parent;
        }
      }
      this.append(board, external);
    }, external ? board : undefined, follow);
  }

  private checkpointDue(time: number) {
    const { edits, cursor, checkpoint, time: previous } = this.track;
    // Traversal can change the visible revision without increasing the edit count.
    return edits >= CHECKPOINT_EDITS || ((edits > 0 || cursor !== checkpoint) && time - previous >= CHECKPOINT_MS);
  }

  private checkpoint(time = this.now()) {
    if (!this.checkpointDue(time)) return false;
    const { id, checkpoint, checkpoint_marker, time: lastMark } = this.track;
    // Older tracks have no marker pointer. Their marker was written just before the track time.
    const marker = checkpoint_marker === null
      ? this.db.prepare('SELECT pose FROM marker WHERE track=? AND frame=? AND time<=? ORDER BY time DESC,id DESC LIMIT 1').get(id, checkpoint, lastMark)
      : this.db.prepare('SELECT pose FROM marker WHERE id=?').get(checkpoint_marker);
    if (sameFrame(this.lastBoard, this.posedFrame(checkpoint, marker?.pose as Uint8Array | undefined))) return false;
    this.mark('Automatic version', 'automatic', time);
    return true;
  }

  checkpointIfDue() {
    const time = this.now();
    return this.checkpointDue(time) && this.atomic(() => this.checkpoint(time));
  }

  named(name: string) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 160) throw new Error('Use a version name of 1–160 characters.');
    this.atomic(() => this.mark(name.trim(), 'named'));
  }

  list(): BoardVersion[] {
    return this.db.prepare('SELECT id,frame,name,kind,time FROM marker WHERE track=? ORDER BY time DESC,id DESC')
      .all(this.track.id) as unknown as BoardVersion[];
  }

  private marker(id: number) {
    const track = this.track.id;
    return this.db.prepare(`SELECT id,frame,name,kind,time,pose FROM marker WHERE track=? AND
      id IN (?, (SELECT marker FROM marker_alias WHERE track=? AND prior=?))
      ORDER BY (id=?) DESC LIMIT 1`).get(track, id, track, id, id) as unknown as Marker | undefined;
  }

  version(id: number): BoardVersion | undefined {
    const marker = this.marker(id);
    if (!marker) return;
    const { pose: _pose, ...version } = marker;
    return version;
  }

  preview(id: number) {
    const marker = this.marker(id);
    if (!marker) throw new Error('This version is unavailable on the current board.');
    return this.posedFrame(marker.frame, marker.pose ?? undefined);
  }

  get currentFrame() { return this.track.cursor; }
  get currentBoard() { return this.lastBoard; }

  get canUndo() {
    return this.db.prepare('SELECT parent FROM frame WHERE id=?').get(this.track.cursor)?.parent != null;
  }

  plan(direction: HistoryStep, visible = this.lastBoard): Traversal | null {
    const { id, cursor } = this.track;
    let redoFrom = cursor;
    const candidate = (target: number): Traversal | undefined => {
      const board = this.posedFrame(target, this.framePose(target));
      if (!this.boardPath || !sameFrame(visible, board)) return { from: cursor, redoFrom, to: target, direction, board };
      redoFrom = target;
    };
    if (direction === 'undo') {
      const previous = this.db.prepare('SELECT parent FROM frame WHERE id=?');
      let frame = previous.get(cursor)?.parent;
      while (typeof frame === 'number') {
        const step = candidate(frame);
        if (step) return step;
        frame = previous.get(frame)?.parent;
      }
    } else {
      const redo = this.db.prepare('SELECT frame FROM redo WHERE track=? ORDER BY id DESC');
      for (const row of redo.iterate(id)) {
        const step = candidate(Number(row.frame));
        if (step) return step;
      }
    }
    return null;
  }

  move(step: Traversal) {
    this.atomic(() => {
      if (this.track.cursor !== step.from) throw new Error('The board changed during undo or redo.');
      const { id } = this.track;
      if (step.direction === 'undo') this.run('INSERT INTO redo(track,frame) VALUES(?,?)', id, step.redoFrom ?? step.from);
      else this.run('DELETE FROM redo WHERE track=? AND id >= (SELECT max(id) FROM redo WHERE track=? AND frame=?)', id, id, step.to);
      this.run('UPDATE track SET cursor=? WHERE id=?', step.to, id);
      this.track.cursor = step.to;
      this.setCursorBoards(step.to);
    });
  }

  private scopePrefix(file: string) {
    return `scope:[${JSON.stringify(canonicalPath(file))},`;
  }

  private trackKey(file: string) {
    return this.boardPath?.length ? `${this.scopePrefix(file)}${JSON.stringify(this.boardPath)}]` : canonicalPath(file);
  }

  private scopedTracks(file: string) {
    const prefix = this.scopePrefix(file);
    return this.db.prepare('SELECT path, cursor FROM track WHERE path >= ? AND path < ?')
      .all(prefix, prefix + '\uffff').map(row => ({
        key: (row.path as string).slice(prefix.length, -1), cursor: Number(row.cursor),
      }));
  }

  scopeCursorAtOpen(path: readonly string[]) {
    return this.scopeCursors && (this.scopeCursors.get(JSON.stringify(path)) ?? null);
  }

  scopedPaths(file: string): string[][] {
    return this.scopedTracks(file).map(row => JSON.parse(row.key));
  }

  bind(destination: string) {
    const path = this.trackKey(destination);
    if (path === this.path) return;
    this.atomic(() => {
      const t = this.track;
      const old = this.db.prepare('SELECT id,cursor FROM track WHERE path=?').get(path);
      // An explicitly overwritten destination keeps its earlier checkpoints available.
      if (old) {
        this.run(`INSERT INTO marker(track,frame,name,kind,time,pose)
          VALUES(?,?,'Before replacement','automatic',?,(SELECT data FROM pose WHERE track=? AND frame=?))`,
          old.id, old.cursor, this.now(), old.id, old.cursor);
        this.run('UPDATE track SET path=NULL WHERE id=?', old.id);
      }
      if (this.path === null) {
        this.run('DELETE FROM recovery WHERE track=?', t.id);
        this.run('UPDATE track SET path=? WHERE id=?', path, t.id);
      }
      else {
        const id = randomUUID();
        this.run('INSERT INTO track(id,path,cursor,edits,checkpoint,time,checkpoint_marker) VALUES(?,?,?,?,?,?,?)',
          id, path, t.cursor, t.edits, t.checkpoint, t.time, t.checkpoint_marker);
        const copyMarker = this.db.prepare(`INSERT INTO marker(track,frame,name,kind,time,pose)
          SELECT ?,frame,name,kind,time,pose FROM marker WHERE id=?`);
        const alias = this.db.prepare('INSERT INTO marker_alias(track,prior,marker) VALUES(?,?,?)');
        for (const marker of this.db.prepare('SELECT id FROM marker WHERE track=? ORDER BY id').all(t.id)) {
          alias.run(id, marker.id, copyMarker.run(id, marker.id).lastInsertRowid);
        }
        // Resolve IDs held before any earlier Save As directly to the latest copy.
        this.run(`INSERT OR IGNORE INTO marker_alias(track,prior,marker)
          SELECT ?, earlier.prior, copied.marker FROM marker_alias AS earlier
          JOIN marker_alias AS copied ON copied.track=? AND copied.prior=earlier.marker
          WHERE earlier.track=?`, id, id, t.id);
        this.run('INSERT INTO redo(track,frame) SELECT ?,frame FROM redo WHERE track=? ORDER BY id', id, t.id);
        this.run('INSERT INTO pose(track,frame,data) SELECT ?,frame,data FROM pose WHERE track=?', id, t.id);
        this.track = { ...t, id };
      }
      if (old) {
        this.run('UPDATE marker SET track=? WHERE track=?', this.track.id, old.id);
        this.run(`INSERT OR IGNORE INTO marker_alias(track,prior,marker)
          SELECT ?,prior,marker FROM marker_alias WHERE track=?`, this.track.id, old.id);
        this.run('DELETE FROM marker_alias WHERE track=?', old.id);
      }
    });
    this.path = path;
  }

  movePath(destination: string) {
    const path = this.trackKey(destination);
    if (path === this.path) return;
    const visible = this.lastBoard;
    this.atomic(() => {
      if (!sameFrame(this.lastBoard, visible)) this.append(visible, true);
      this.run('DELETE FROM recovery WHERE track=?', this.track.id);
      this.run('UPDATE track SET path=NULL WHERE path=?', path);
      this.run('UPDATE track SET path=? WHERE id=?', path, this.track.id);
    }, undefined, true);
    this.path = path;
  }

  prepareRecovery(board: Board): UntitledHistoryIdentity {
    if (this.path !== null || !sameFrame(this.lastBoard, board)) {
      throw new Error('The untitled board no longer matches its version history. Close the workspace again.');
    }
    return this.atomic(() => {
      const { id: track, cursor } = this.track;
      const document = randomUUID();
      // The previous snapshot's identity stays valid until the workspace file is replaced.
      this.run('INSERT INTO recovery(track,document,frame,pose) VALUES(?,?,?,?)', track, document, cursor, this.pose ?? null);
      return { track, document };
    });
  }

  retainForWorkspace(document: string) { this.retainedDocument = document; }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.path === null) this.atomic(() => {
        const id = this.track.id;
        if (this.retainedDocument) {
          this.run('DELETE FROM recovery WHERE track=? AND document<>?', id, this.retainedDocument);
          return;
        }
        for (const table of ['marker', 'marker_alias', 'redo', 'pose', 'recovery']) this.run('DELETE FROM ' + table + ' WHERE track=?', id);
        this.run('DELETE FROM frame WHERE owner=?', id);
        this.run('DELETE FROM track WHERE id=?', id);
      });
    } finally { this.db.close(); }
  }
}
