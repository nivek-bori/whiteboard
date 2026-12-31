import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { BOARD_COORDINATE_LIMIT, validateBoard, type ActiveComponent, type Arrow, type Board, type Box, type Tree, type BoardVersion as FormatVersion } from '../shared/board';
import type { BoardVersion, HistoryStep, VersionKind } from '../shared/board-history';
import { appendRun, sameFormats, type FormatRun } from '../shared/inline-format';
import { sameStructure, stripSubboards } from '../shared/subboard';
import type { DocumentHead, EditorTransactionAck, LayoutBinding, LayoutIdentity, PositionMap, ScopePath } from '../shared/ipc';
import type { UntitledHistoryIdentity } from '../shared/workspace-session';

export const CHECKPOINT_EDITS = 200;
export const CHECKPOINT_MS = 60 * 60 * 1000;
const FULL_EVERY = 100;
type Delta<T> = Record<string, T | null>;
interface Patch {
  boxes: Delta<Box>; arrows: Delta<Arrow>; trees: Delta<Tree | ActiveComponent>; hasTrees: boolean;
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
    trees: changes<Tree | ActiveComponent>(previous.trees ?? {}, current.trees ?? {}), hasTrees: !!current.trees,
  };
}

function hasChanges(previous: Board, patch: Patch) {
  return !!(Object.keys(patch.boxes).length || Object.keys(patch.arrows).length ||
    Object.keys(patch.trees).length || patch.hasTrees !== !!previous.trees);
}

function sameFrame(before: Board, after: Board) {
  return before.schemaVersion === after.schemaVersion && !hasChanges(before, difference(before, after));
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

function copyTrackMarkers(db: DatabaseSync, source: string, destination: string, archiveLegacy?: (frame: number) => number) {
  const copy = db.prepare(`INSERT INTO marker(track,frame,name,kind,time,pose)
    SELECT ?,frame,name,kind,time,pose FROM marker WHERE id=?`);
  const alias = db.prepare('INSERT INTO marker_alias(track,prior,marker) VALUES(?,?,?)');
  const exists = db.prepare('SELECT 1 FROM marker_alias WHERE track=? AND prior=?');
  const archive = db.prepare('INSERT INTO marker_archive(marker,frame) VALUES(?,?)');
  for (const marker of db.prepare(`SELECT m.id,m.frame,a.frame AS archived FROM marker m
    LEFT JOIN marker_archive a ON a.marker=m.id WHERE m.track=? ORDER BY m.id`).all(source)) {
    if (!exists.get(destination, marker.id)) {
      const copied = copy.run(destination, marker.id).lastInsertRowid;
      alias.run(destination, marker.id, copied);
      const frame = marker.archived ?? archiveLegacy?.(Number(marker.frame));
      if (frame !== undefined) archive.run(copied, frame);
    }
  }
  db.prepare(`INSERT OR IGNORE INTO marker_alias(track,prior,marker)
    SELECT ?,earlier.prior,copied.marker FROM marker_alias AS earlier
    JOIN marker_alias AS copied ON copied.track=? AND copied.prior=earlier.marker
    WHERE earlier.track=?`).run(destination, destination, source);
}


interface Track { id: string; cursor: number; edits: number; checkpoint: number; time: number; checkpoint_marker: number | null; }
interface Frame { id: number; parent: number | null; distance: number; data: Uint8Array; }
type Accepted = Exclude<EditorTransactionAck, { status: 'rejected' }>;

export interface StoredBinding extends LayoutIdentity {
  path: ScopePath;
  track: string | null;
  frame: number | null;
  sequence: number;
  sealed: boolean;
}

export interface ScopeCompletion {
  path: ScopePath;
  track: string;
  frame: number;
  pose?: string;
}

export interface StoredCheckpoint {
  id: string;
  token: string;
  head: DocumentHead;
  board: Board;
  path: string | null;
  predecessor: string | null;
  targetDigest: string | null;
  receipt: string | null;
  scopes: ScopeCompletion[];
  recovery?: UntitledHistoryIdentity;
}

type TransferScope = ScopeCompletion & {
  cache: Omit<Track, 'id' | 'cursor'>;
  markers: (BoardVersion & { pose: string | null; archiveFrame?: number | null })[];
  aliases: { prior: number; marker: number }[];
  redo: number[];
  poses: { frame: number; data: string }[];
};

function retainTransferFrames(db: DatabaseSync, checkpoint: string, scope: TransferScope) {
  const frames = [scope.frame, scope.cache.checkpoint, ...scope.redo,
    ...scope.markers.map(marker => marker.archiveFrame ?? marker.frame), ...scope.poses.map(pose => pose.frame)];
  db.prepare(`WITH RECURSIVE dependencies(id) AS (
    SELECT CAST(value AS INTEGER) FROM json_each(?)
    UNION SELECT frame.parent FROM frame JOIN dependencies ON frame.id=dependencies.id WHERE frame.parent IS NOT NULL
  )
  UPDATE frame SET owner=? WHERE owner=? AND id IN (SELECT id FROM dependencies)`)
    .run(JSON.stringify(frames), `transfer:${checkpoint}`, scope.track);
}

function transferPath(file: string, path: ScopePath, format: FormatVersion) {
  const prefix = format === 2 ? 'v2:' : '';
  const absolute = canonicalPath(file);
  return path.length ? `${prefix}scope:[${JSON.stringify(absolute)},${JSON.stringify(path)}]` : prefix + absolute;
}

export class LayoutHistoryRejection extends Error {
  constructor(readonly code: 'stale-binding' | 'sequence' | 'invalid', message: string) { super(message); }
}

type Marker = BoardVersion & { pose: Uint8Array | null };
export interface Traversal { from: number; to: number; direction: HistoryStep; board: Board; }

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
  private managedRecovery = false;
  private readonly format: FormatVersion;
  private readonly owner: BoardHistory;
  private rollback?: (() => void)[];

  constructor(directory: string, path: string | null, board: Board,
    private now: () => number = () => Date.now(), recovered?: UntitledHistoryIdentity, private readonly boardPath?: readonly string[], private readonly legacyRecovery?: UntitledHistoryIdentity,
    private readonly preserveRecovery = false, parent?: BoardHistory) {
    this.format = board.schemaVersion;
    this.owner = parent?.owner ?? this;
    if (parent) this.db = parent.db;
    else {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      this.db = new DatabaseSync(join(directory, 'board-history.sqlite'));
    }
    this.path = path && this.trackKey(path);
    try {
      if (!parent) this.db.exec(`PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS frame(id INTEGER PRIMARY KEY, owner TEXT NOT NULL, parent INTEGER, distance INTEGER NOT NULL, data BLOB NOT NULL);
        CREATE INDEX IF NOT EXISTS frame_owner ON frame(owner);
        CREATE TABLE IF NOT EXISTS track(id TEXT PRIMARY KEY, path TEXT UNIQUE, cursor INTEGER NOT NULL, edits INTEGER NOT NULL, checkpoint INTEGER NOT NULL, time INTEGER NOT NULL, checkpoint_marker INTEGER);
        CREATE TABLE IF NOT EXISTS recovery(document TEXT PRIMARY KEY, track TEXT NOT NULL, frame INTEGER, pose BLOB);
        CREATE TABLE IF NOT EXISTS marker(id INTEGER PRIMARY KEY, track TEXT NOT NULL, frame INTEGER NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, time INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS marker_track ON marker(track,time DESC,id DESC);
        CREATE TABLE IF NOT EXISTS marker_alias(track TEXT NOT NULL, prior INTEGER NOT NULL, marker INTEGER NOT NULL, PRIMARY KEY(track,prior));
        CREATE TABLE IF NOT EXISTS marker_archive(marker INTEGER PRIMARY KEY, frame INTEGER NOT NULL);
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
        if (old) {
          this.track = old;
          this.setCursorBoards(old.cursor);
          if (this.path !== null) {
            this.append(board, true);
          }
          if (!this.preserveRecovery) this.checkpoint();
        } else {
          if (this.preserveRecovery) throw new Error('The archived workspace history is unavailable.');
          const id = randomUUID();
          const cursor = this.insert('INSERT INTO frame(owner,parent,distance,data) VALUES(?,NULL,0,?)', id, pack(board));
          const time = this.now();
          this.run('INSERT INTO track(id,path,cursor,edits,checkpoint,time) VALUES(?,?,?,0,?,?)', id, this.path, cursor, cursor, time);
          this.track = { id, cursor, edits: 0, checkpoint: cursor, time, checkpoint_marker: null };
          this.lastBoard = this.immutableBoard = board;
          this.mark('Initial version', 'initial');
          if (this.format === 2) {
            const legacy = path !== null
              ? this.db.prepare('SELECT id FROM track WHERE path=?').get(this.trackKey(path, 1))
              : this.legacyRecovery && this.db.prepare(`SELECT t.id FROM track t JOIN recovery r ON r.track=t.id
                  WHERE t.path IS NULL AND t.id=? AND r.document=?`).get(this.legacyRecovery.track, this.legacyRecovery.document);
            if (typeof legacy?.id === 'string') {
              const copies = new Map<number, number>();
              copyTrackMarkers(this.db, legacy.id, id, path === null ? frame => {
                let archived = copies.get(frame);
                if (archived === undefined) {
                  archived = this.insert('INSERT INTO frame(owner,parent,distance,data) VALUES(?,NULL,0,?)',
                    'archive:legacy', pack(this.reconstruct(frame)));
                  copies.set(frame, archived);
                }
                return archived;
              } : undefined);
            }
          }
        }
      });
    } catch (error) { if (!parent) this.db.close(); throw error; }
  }

  private run(sql: string, ...args: SQLInputValue[]) { return this.db.prepare(sql).run(...args); }
  private insert(sql: string, ...args: SQLInputValue[]) { return Number(this.run(sql, ...args).lastInsertRowid); }

  private atomic<T>(op: () => T): T {
    const owner = this.owner;
    const outer = !owner.rollback;
    if (outer) {
      this.db.exec('BEGIN IMMEDIATE');
      owner.rollback = [];
    }
    const previous = this.track && { ...this.track };
    const previousBoard = this.lastBoard;
    const previousImmutable = this.immutableBoard;
    const previousPose = this.pose;
    const previousPath = this.path;
    owner.rollback!.push(() => {
      this.track = previous;
      this.lastBoard = previousBoard;
      this.immutableBoard = previousImmutable;
      this.pose = previousPose;
      this.path = previousPath;
    });
    try {
      if (this.track) {
        const row = this.db.prepare(`SELECT cursor,path,edits,checkpoint,time,checkpoint_marker FROM track AS t WHERE id=? AND
          (SELECT data FROM pose WHERE track=t.id AND frame=t.cursor) IS ?`).get(this.track.id, this.pose ?? null);
        if (row?.cursor !== this.track.cursor || row.path !== this.path) throw new Error('History changed in another window. Reopen the board before editing its history.');
        const { edits, checkpoint, time, checkpoint_marker } = row as unknown as Track;
        Object.assign(this.track, { edits, checkpoint, time, checkpoint_marker });
      }
      const value = op();
      if (outer) this.db.exec('COMMIT');
      return value;
    } catch (error) {
      if (outer) {
        if (this.db.isTransaction) this.db.exec('ROLLBACK');
        for (const undo of owner.rollback!.reverse()) undo();
      }
      throw error;
    } finally {
      if (outer) owner.rollback = undefined;
    }
  }

  transaction<T>(op: () => T): T { return this.atomic(op); }

  onRollback(undo: () => void) { this.owner.rollback?.push(undo); }

  initLayoutJournal() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS layout_binding(
        token TEXT NOT NULL, path TEXT NOT NULL, epoch TEXT NOT NULL, transaction_id TEXT NOT NULL,
        track TEXT, frame INTEGER, sequence INTEGER NOT NULL DEFAULT 0, sealed INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(token, epoch, transaction_id)
      );
      CREATE INDEX IF NOT EXISTS layout_binding_scope ON layout_binding(token,path,sealed);
      CREATE INDEX IF NOT EXISTS layout_binding_frame ON layout_binding(frame);
      CREATE TABLE IF NOT EXISTS layout_checkpoint(
        id TEXT PRIMARY KEY, token TEXT NOT NULL, head TEXT NOT NULL, board BLOB NOT NULL,
        path TEXT, predecessor TEXT, target_digest TEXT, receipt TEXT,
        scopes TEXT NOT NULL, recovery TEXT
      );
      CREATE INDEX IF NOT EXISTS layout_checkpoint_path ON layout_checkpoint(path,token);
      CREATE TABLE IF NOT EXISTS layout_recovery_resolution(path TEXT NOT NULL, token TEXT NOT NULL, PRIMARY KEY(path,token));
      CREATE TABLE IF NOT EXISTS layout_transfer(
        checkpoint TEXT PRIMARY KEY, origin TEXT, origin_tokens TEXT NOT NULL, recovery TEXT
      );
      CREATE TABLE IF NOT EXISTS layout_transfer_coverage(
        transfer TEXT NOT NULL, origin_checkpoint TEXT NOT NULL, PRIMARY KEY(transfer,origin_checkpoint)
      );
      CREATE INDEX IF NOT EXISTS layout_transfer_origin ON layout_transfer_coverage(origin_checkpoint);
      CREATE TABLE IF NOT EXISTS layout_transfer_scope(
        transfer TEXT NOT NULL, path TEXT NOT NULL, snapshot BLOB NOT NULL, PRIMARY KEY(transfer,path)
      );
      CREATE TABLE IF NOT EXISTS layout_attempt(
        token TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(token,id)
      );
      CREATE TABLE IF NOT EXISTS layout_request(
        token TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL,
        acknowledgement TEXT NOT NULL, completion TEXT NOT NULL, PRIMARY KEY(token,id)
      );
    `);
  }

  journalRequest(token: string, id: string) {
    const row = this.db.prepare('SELECT fingerprint,acknowledgement FROM layout_request WHERE token=? AND id=?').get(token, id);
    return row && { fingerprint: String(row.fingerprint), ack: JSON.parse(String(row.acknowledgement)) as Accepted };
  }

  claimLayoutRequest(token: string, id: string, fingerprint: string) {
    return this.atomic(() => {
      this.run('INSERT OR IGNORE INTO layout_attempt VALUES(?,?,?)', token, id, fingerprint);
      return this.db.prepare('SELECT fingerprint FROM layout_attempt WHERE token=? AND id=?').get(token, id)?.fingerprint === fingerprint;
    });
  }

  journalAccepted(token: string, id: string, fingerprint: string, ack: Accepted, completion: ScopeCompletion[]) {
    this.run('INSERT INTO layout_request VALUES(?,?,?,?,?)', token, id, fingerprint, JSON.stringify(ack), JSON.stringify(completion));
    this.run('DELETE FROM layout_attempt WHERE token=? AND id=?', token, id);
  }

  journalCheckpoint(record: StoredCheckpoint) {
    this.run(`INSERT INTO layout_checkpoint(id,token,head,board,path,predecessor,target_digest,receipt,scopes,recovery)
      VALUES(?,?,?,?,?,?,?,?,?,?)`, record.id, record.token, JSON.stringify(record.head), pack(record.board), record.path,
      record.predecessor, record.targetDigest, record.receipt, JSON.stringify(record.scopes),
      record.recovery ? JSON.stringify(record.recovery) : null);
  }

  checkpointRecord(id: string): StoredCheckpoint | undefined {
    const row = this.db.prepare('SELECT * FROM layout_checkpoint WHERE id=?').get(id);
    if (!row) return;
    return {
      id, token: String(row.token), head: JSON.parse(String(row.head)), board: unpack(row.board as Uint8Array),
      path: row.path as string | null, predecessor: row.predecessor as string | null, targetDigest: row.target_digest as string | null,
      receipt: row.receipt as string | null, scopes: JSON.parse(String(row.scopes)),
      recovery: row.recovery ? JSON.parse(String(row.recovery)) : undefined,
    };
  }

  journalTransfer(checkpoint: string, origin: string | null, tokens: readonly string[],
    recovery: UntitledHistoryIdentity | undefined, scopes: ScopeCompletion[]) {
    this.run('INSERT INTO layout_transfer VALUES(?,?,?,?)',
      checkpoint, origin, JSON.stringify(tokens), recovery ? JSON.stringify(recovery) : null);
    this.run(`INSERT INTO layout_transfer_coverage(transfer,origin_checkpoint)
      SELECT ?,cp.id FROM layout_checkpoint cp JOIN json_each(?) origin ON origin.value=cp.token
      WHERE cp.path IS ? AND cp.receipt IS NULL`, checkpoint, JSON.stringify([...new Set(tokens)]), origin);
    for (const scope of scopes) {
      const track = this.db.prepare('SELECT edits,checkpoint,time,checkpoint_marker FROM track WHERE id=?').get(scope.track);
      if (!track) throw new Error('The source scope no longer exists.');
      const cache = track as unknown as TransferScope['cache'];
      const markerRows = this.db.prepare(`SELECT m.id,m.frame,m.name,m.kind,m.time,m.pose,a.frame AS archiveFrame
        FROM marker m LEFT JOIN marker_archive a ON a.marker=m.id WHERE m.track=? ORDER BY m.id`).all(scope.track);
      const markers = (markerRows as unknown as (Omit<TransferScope['markers'][number], 'pose'> & { pose: Uint8Array | null })[])
        .map(row => ({ ...row, pose: row.pose ? Buffer.from(row.pose).toString('base64') : null }));
      const aliases = this.db.prepare('SELECT prior,marker FROM marker_alias WHERE track=?').all(scope.track) as unknown as TransferScope['aliases'];
      const redo = this.db.prepare('SELECT frame FROM redo WHERE track=? ORDER BY id').all(scope.track).map(row => Number(row.frame));
      const poses = this.db.prepare('SELECT frame,data FROM pose WHERE track=?').all(scope.track)
        .map(row => ({ frame: Number(row.frame), data: Buffer.from(row.data as Uint8Array).toString('base64') }));
      const snapshot: TransferScope = { ...scope, cache, markers, aliases, redo, poses };
      if (origin === null) retainTransferFrames(this.db, checkpoint, snapshot);
      this.run('INSERT INTO layout_transfer_scope VALUES(?,?,?)', checkpoint, JSON.stringify(scope.path), pack(snapshot));
    }
  }

  stageCheckpoint(id: string, predecessor: string | null, targetDigest: string) {
    this.atomic(() => {
      const updated = this.run(`UPDATE layout_checkpoint SET predecessor=?,target_digest=? WHERE id=? AND receipt IS NULL`,
        predecessor, targetDigest, id);
      if (!updated.changes) throw new Error('The accepted save target is unavailable.');
    });
  }

  completeCheckpoint(id: string, digest: string) {
    return this.atomic(() => {
      const target = this.checkpointRecord(id);
      if (!target || target.targetDigest !== digest) throw new Error('The saved bytes do not match the accepted checkpoint.');
      if (target.receipt) return target.receipt;
      const receipt = randomUUID();
      this.run('UPDATE layout_checkpoint SET receipt=? WHERE id=?', receipt, id);
      return receipt;
    });
  }

  binding(token: string, id: LayoutIdentity): StoredBinding | undefined {
    const row = this.db.prepare('SELECT * FROM layout_binding WHERE token=? AND epoch=? AND transaction_id=?')
      .get(token, id.epoch, id.transactionId);
    if (!row) return;
    return { epoch: id.epoch, transactionId: id.transactionId, path: JSON.parse(String(row.path)), track: row.track as string | null,
      frame: row.frame as number | null, sequence: Number(row.sequence), sealed: !!row.sealed };
  }

  releaseBinding(token: string, path: ScopePath, layout: LayoutIdentity, changed: boolean): LayoutBinding | undefined {
    const existing = this.binding(token, layout);
    if (existing && (existing.sealed || existing.track || !sameStructure(existing.path, path))) {
      throw new LayoutHistoryRejection('stale-binding', 'This layout transaction is already bound or sealed.');
    }
    const track = changed ? this.currentTrack : null;
    const frame = changed ? this.currentFrame : null;
    this.run(`INSERT INTO layout_binding(token,path,epoch,transaction_id,track,frame) VALUES(?,?,?,?,?,?)
      ON CONFLICT(token,epoch,transaction_id) DO UPDATE SET track=excluded.track,frame=excluded.frame`,
      token, JSON.stringify(path), layout.epoch, layout.transactionId, track, frame);
    return track !== null && frame !== null ? { ...layout, path, track, frame } : undefined;
  }

  sealScope(token: string, path?: ScopePath, except?: LayoutIdentity) {
    this.run(`UPDATE layout_binding SET sealed=1 WHERE token=? AND (? IS NULL OR path=?) AND
      (? IS NULL OR epoch<>? OR transaction_id<>?)`, token, path ? JSON.stringify(path) : null,
      path ? JSON.stringify(path) : null, except?.epoch ?? null, except?.epoch ?? null, except?.transactionId ?? null);
  }

  sealBinding(token: string, path: ScopePath, identity: LayoutIdentity, sequence: number, expected?: LayoutBinding) {
    const current = this.binding(token, identity);
    if (!current || current.sealed || !sameStructure(path, current.path) ||
        (current.track !== null && (!expected || current.track !== this.currentTrack || current.frame !== this.currentFrame ||
          expected.track !== current.track || expected.frame !== current.frame ||
          !sameStructure(expected.path, current.path) || expected.epoch !== current.epoch || expected.transactionId !== current.transactionId)) ||
        (current.track === null && expected)) {
      throw new LayoutHistoryRejection('stale-binding', 'This layout transaction has no matching open binding.');
    }
    if (sequence !== current.sequence) throw new LayoutHistoryRejection('sequence', 'Seal the latest accepted layout sequence.');
    this.run('UPDATE layout_binding SET sealed=1 WHERE token=? AND epoch=? AND transaction_id=?',
      token, current.epoch, current.transactionId);
  }

  amendBinding(token: string, request: LayoutBinding, sequence: number, positions: PositionMap) {
    return this.atomic(() => {
      const current = this.binding(token, request);
      if (!current || current.sealed || current.track !== request.track || current.frame !== request.frame ||
          current.track !== this.currentTrack || current.frame !== this.currentFrame || !sameStructure(request.path, current.path)) {
        throw new LayoutHistoryRejection('stale-binding', 'The layout binding no longer matches this scope and frame.');
      }
      if (sequence <= current.sequence) throw new LayoutHistoryRejection('sequence', 'A pose must advance the layout sequence.');
      const boxes: Delta<Box> = Object.create(null);
      for (const [id, point] of Object.entries(positions)) {
        const original = this.immutableBoard.boxes[id];
        if (!Object.hasOwn(this.immutableBoard.boxes, id) || !point || Object.keys(point).length !== 2 ||
            !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
            Math.abs(point.x) > BOARD_COORDINATE_LIMIT || Math.abs(point.y) > BOARD_COORDINATE_LIMIT) {
          throw new LayoutHistoryRejection('invalid', 'A pose may change only legal positions of live boxes.');
        }
        if (original.x !== point.x || original.y !== point.y) boxes[id] = { ...original, x: point.x, y: point.y };
      }
      const next = Object.keys(boxes).length ? withPose(this.immutableBoard, boxes) : this.immutableBoard;
      const changed = !sameFrame(this.lastBoard, next);
      if (changed) {
        if (Object.keys(boxes).length) {
          this.pose = pack(boxes);
          this.run(`INSERT INTO pose(track,frame,data) VALUES(?,?,?) ON CONFLICT(track,frame) DO UPDATE SET data=excluded.data`,
            current.track, current.frame, this.pose);
        } else {
          this.run('DELETE FROM pose WHERE track=? AND frame=?', current.track, current.frame);
          this.pose = undefined;
        }
        this.lastBoard = next;
      }
      this.run('UPDATE layout_binding SET sequence=? WHERE token=? AND epoch=? AND transaction_id=?',
        sequence, token, current.epoch, current.transactionId);
      return { board: this.lastBoard, changed };
    });
  }

  completion(path: ScopePath): ScopeCompletion {
    return { path, track: this.currentTrack, frame: this.currentFrame,
      ...(this.pose && { pose: Buffer.from(this.pose).toString('base64') }) };
  }

  static finishRecordedTransfer(directory: string, destination: string, checkpoint: string, digest: string) {
    const db = new DatabaseSync(join(directory, 'board-history.sqlite'));
    try {
      db.exec('PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
      const target = db.prepare('SELECT path,target_digest,receipt FROM layout_checkpoint WHERE id=?').get(checkpoint);
      if (!target || target.path !== destination || target.target_digest !== digest) throw new Error('The destination transfer bytes do not match.');
      if (!target.receipt) {
        const rows = db.prepare('SELECT snapshot FROM layout_transfer_scope WHERE transfer=? ORDER BY path').all(checkpoint);
        if (!rows.length) throw new Error('The destination transfer scopes are unavailable.');
        const transfer = db.prepare('SELECT origin FROM layout_transfer WHERE checkpoint=?').get(checkpoint);
        if (!transfer) throw new Error('The destination transfer is unavailable.');
        for (const row of rows) {
          const scope: TransferScope = unpack(row.snapshot as Uint8Array);
          if (transfer.origin === null) retainTransferFrames(db, checkpoint, scope);
          BoardHistory.forkRecordedScope(db, destination, scope);
        }
        db.prepare('UPDATE layout_checkpoint SET receipt=? WHERE id=?').run(randomUUID(), checkpoint);
      }
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    } finally { db.close(); }
  }

  private static forkRecordedScope(db: DatabaseSync, destination: string, scope: TransferScope) {
    const path = transferPath(destination, scope.path, 2);
    const previous = db.prepare('SELECT id,cursor FROM track WHERE path=?').get(path);
    const legacy = db.prepare('SELECT id,cursor FROM track WHERE path=?').get(transferPath(destination, scope.path, 1));
    const id = randomUUID();
    const now = Date.now();
    if (previous) db.prepare('UPDATE track SET path=NULL WHERE id=?').run(previous.id);
    db.prepare('INSERT INTO track(id,path,cursor,edits,checkpoint,time) VALUES(?,?,?,?,?,?)')
      .run(id, path, scope.frame, scope.cache.edits, scope.cache.checkpoint, scope.cache.time);

    const insertMarker = db.prepare('INSERT INTO marker(id,track,frame,name,kind,time,pose) VALUES(?,?,?,?,?,?,?)');
    const archive = db.prepare('INSERT INTO marker_archive(marker,frame) VALUES(?,?)');
    const alias = db.prepare('INSERT OR IGNORE INTO marker_alias(track,prior,marker) VALUES(?,?,?)');
    const copied = new Map<number, number>();
    let markerId = Number(db.prepare('SELECT max(id) AS highest FROM marker').get()?.highest ?? 0);
    for (const marker of scope.markers) markerId = Math.max(markerId, marker.id);
    for (const entry of scope.aliases) markerId = Math.max(markerId, entry.prior);
    for (const marker of scope.markers) {
      const pose = marker.pose ? Buffer.from(marker.pose, 'base64') : null;
      markerId++;
      insertMarker.run(markerId, id, marker.frame, marker.name, marker.kind, marker.time, pose);
      if (marker.archiveFrame != null) archive.run(markerId, marker.archiveFrame);
      copied.set(marker.id, markerId);
      alias.run(id, marker.id, markerId);
    }
    for (const entry of scope.aliases) {
      const markerId = copied.get(entry.marker);
      if (markerId !== undefined) alias.run(id, entry.prior, markerId);
    }
    const mark = scope.cache.checkpoint_marker;
    if (mark !== null) {
      const inherited = scope.aliases.find(entry => entry.prior === mark)?.marker;
      const local = copied.get(mark) ?? (inherited === undefined ? undefined : copied.get(inherited));
      if (local !== undefined) db.prepare('UPDATE track SET checkpoint_marker=? WHERE id=?').run(local, id);
    }
    const insertRedo = db.prepare('INSERT INTO redo(track,frame) VALUES(?,?)');
    for (const frame of scope.redo) insertRedo.run(id, frame);
    const insertPose = db.prepare('INSERT INTO pose(track,frame,data) VALUES(?,?,?)');
    for (const pose of scope.poses) {
      if (pose.frame !== scope.frame) insertPose.run(id, pose.frame, Buffer.from(pose.data, 'base64'));
    }
    if (scope.pose) insertPose.run(id, scope.frame, Buffer.from(scope.pose, 'base64'));

    if (typeof previous?.id === 'string') copyTrackMarkers(db, previous.id, id);
    if (typeof legacy?.id === 'string') copyTrackMarkers(db, legacy.id, id);
    const replaced = previous ?? legacy;
    if (replaced) {
      db.prepare(`INSERT INTO marker(track,frame,name,kind,time,pose)
        VALUES(?,?,'Before replacement','automatic',?,(SELECT data FROM pose WHERE track=? AND frame=?))`)
        .run(id, replaced.cursor, now, replaced.id, replaced.cursor);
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
      if (patch.hasTrees) { board.trees ??= {}; replaceEntries<Tree | ActiveComponent>(board.trees, patch.trees); }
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
    this.requireFormat(this.immutableBoard);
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

  private requireFormat(board: Board) {
    if (board.schemaVersion !== this.format) throw new Error('This revision uses a different whiteboard format.');
  }

  private append(board: Board, external: boolean) {
    this.requireFormat(board);
    const visible = difference(this.lastBoard, board);
    if (!hasChanges(this.lastBoard, visible)) {
      this.lastBoard = board;
      return false;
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
    return true;
  }

  record(board: Board, external = false) { return this.atomic(() => this.append(board, external)); }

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
    const archive = this.db.prepare('SELECT frame FROM marker_archive WHERE marker=?').get(marker.id)?.frame;
    return this.posedFrame(typeof archive === 'number' ? archive : marker.frame, marker.pose ?? undefined);
  }

  get currentTrack() { return this.track.id; }
  get currentFrame() { return this.track.cursor; }
  get currentBoard() { return this.lastBoard; }

  get canUndo() {
    return this.db.prepare('SELECT parent FROM frame WHERE id=?').get(this.track.cursor)?.parent != null;
  }

  plan(direction: HistoryStep, includeLayoutFrames = false): Traversal | null {
    const { id, cursor } = this.track;
    const candidate = (target: number): Traversal | undefined => {
      const board = this.posedFrame(target, this.framePose(target));
      this.requireFormat(board);
      const layout = includeLayoutFrames && this.db.prepare('SELECT 1 FROM layout_binding WHERE frame=? LIMIT 1')
        .get(direction === 'undo' ? cursor : target);
      if (layout || !this.boardPath || !sameFrame(this.lastBoard, board)) return { from: cursor, to: target, direction, board };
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
      if (step.direction === 'undo') this.run('INSERT INTO redo(track,frame) VALUES(?,?)', id, step.from);
      else this.run('DELETE FROM redo WHERE track=? AND id >= (SELECT max(id) FROM redo WHERE track=? AND frame=?)', id, id, step.to);
      this.run('UPDATE track SET cursor=? WHERE id=?', step.to, id);
      this.track.cursor = step.to;
      this.setCursorBoards(step.to);
    });
  }

  private scopePrefix(file: string, format = this.format) {
    return `${format === 2 ? 'v2:' : ''}scope:[${JSON.stringify(canonicalPath(file))},`;
  }

  private trackKey(file: string, format = this.format) {
    if (this.boardPath?.length) return `${this.scopePrefix(file, format)}${JSON.stringify(this.boardPath)}]`;
    return (format === 2 ? 'v2:' : '') + canonicalPath(file);
  }

  scopedPaths(file: string): string[][] {
    const read = (format: FormatVersion): string[][] => {
      const prefix = this.scopePrefix(file, format);
      return this.db.prepare('SELECT path FROM track WHERE substr(path, 1, length(?)) = ?')
        .all(prefix, prefix).map(row => JSON.parse((row.path as string).slice(prefix.length, -1)));
    };
    return this.format === 2 ? [...read(2), ...read(1)] : read(1);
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
        copyTrackMarkers(this.db, t.id, id);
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
      if (this.format === 2) {
        const legacy = this.db.prepare('SELECT id,cursor FROM track WHERE path=?').get(this.trackKey(destination, 1));
        if (typeof legacy?.id === 'string') {
          copyTrackMarkers(this.db, legacy.id, this.track.id);
          if (!old) {
            this.run(`INSERT INTO marker(track,frame,name,kind,time,pose)
              VALUES(?,?,'Before replacement','automatic',?,(SELECT data FROM pose WHERE track=? AND frame=?))`,
              this.track.id, legacy.cursor, this.now(), legacy.id, legacy.cursor);
          }
        }
      }
    });
    this.path = path;
  }

  movePath(destination: string) {
    const path = this.trackKey(destination);
    if (path === this.path) return;
    this.atomic(() => {
      this.run('DELETE FROM recovery WHERE track=?', this.track.id);
      this.run('UPDATE track SET path=NULL WHERE path=?', path);
      this.run('UPDATE track SET path=? WHERE id=?', path, this.track.id);
    });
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

  preserveManagedRecovery() { this.managedRecovery = true; }

  retainForWorkspace(document: string) { this.retainedDocument = document; }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.path === null && !this.preserveRecovery && !this.managedRecovery) this.atomic(() => {
        const id = this.track.id;
        if (this.retainedDocument) {
          this.run('DELETE FROM recovery WHERE track=? AND document<>?', id, this.retainedDocument);
          return;
        }
        this.run('DELETE FROM marker_archive WHERE marker IN (SELECT id FROM marker WHERE track=?)', id);
        for (const table of ['marker', 'marker_alias', 'redo', 'pose', 'recovery']) this.run('DELETE FROM ' + table + ' WHERE track=?', id);
        this.run('DELETE FROM frame WHERE owner=?', id);
        this.run('DELETE FROM track WHERE id=?', id);
      });
    } finally { if (this.owner === this) this.db.close(); }
  }
}
