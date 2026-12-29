import { HistorySession } from './history-session';
import { execFile } from 'node:child_process';
import { createHash, randomUUID, type Hash } from 'node:crypto';
import { constants, linkSync, lstatSync, readdirSync, unlinkSync, watch } from 'node:fs';
import type { BigIntStats, FSWatcher } from 'node:fs';
import { access, link, lstat, mkdir, mkdtemp, open, readFile, rename, rm, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { emptyBoard, parseBoard, parseBoardFile, serializeBoard, validateActiveBoard } from '../shared/board';
import type { ActiveBoard, Board } from '../shared/board';
import { migrateLegacyBoard, type RemovedLegacyEdge } from '../shared/board-topology';
import { boardAtPath, sameStructure, setBoardAtPath, subboardPaths } from '../shared/subboard';
import { imageIds, imageInfo, MAX_EMBEDDED_BASE64 } from '../shared/board-image';
import { dataUrlPrefix, decodeImages, embeddedSize, lookup, persistImages, readImage } from './image-store';
import { BoardHistory, LayoutHistoryRejection, type StoredCheckpoint } from './board-history';
import { findNamedLayoutRecovery, findUntitledLayoutRecovery, recognizeStagedLayout, retireNamedLayoutRecovery, retireUntitledLayoutRecovery, stageRecoveredTransfer } from './layout-recovery';
import { fingerprint, hasLayoutScope, isEditorTransaction, replaceLayoutScope, wireHead, wireId, wireObject } from './layout-requests';
import type { DocumentState, DurabilityAck, EditorTransactionAck, EditorTransactionRequest, EditorUpdate,
  LayoutBinding, ReloadResponse, SaveTarget, ScopePath, TransactionRejection } from '../shared/ipc';
import type { UntitledHistoryIdentity } from '../shared/workspace-session';

export const WATCH_DEBOUNCE_MS = 100;

export interface FileStamp { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint }
interface ImageSection { length: number; hash: Hash; finished: Map<string, boolean> }
export type TargetExpectation = { digest: string; stamp?: FileStamp } | { digest: null };
export interface Destination {
  path: string;
  expected: TargetExpectation;
}

export class TargetChanged extends Error {
  constructor(path: string) {
    super(`${basename(path)} changed or disappeared after the save started.`);
    this.name = 'TargetChanged';
  }
}

export interface Revision {
  digest: string;
  canonical: string;
  board: Board;
  stamp?: FileStamp;
  section?: ImageSection;
}

export interface OpenFile {
  path: string;
  revision: Revision;
}

async function syncParent(path: string) {
  const handle = await open(dirname(path), 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

interface LegacyBackup {
  source: string;
  digest: string;
  boardFile: string;
  historyFile: string;
}

const activation = Symbol('explicit legacy activation');

async function syncFile(path: string, content?: Buffer) {
  const handle = await open(path, content ? 'wx' : 'r+', 0o600);
  try {
    if (content) await handle.writeFile(content);
    await handle.sync();
  } finally { await handle.close(); }
}

export async function preserveLegacyFile(source: string, sourceDigest: string, historyDirectory: string, name: string): Promise<LegacyBackup> {
  const { bytes } = await readStamped(source);
  if (digest(bytes) !== sourceDigest) throw new TargetChanged(source);

  await mkdir(historyDirectory, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(historyDirectory, 'legacy-'));
  const receipt = {
    source,
    digest: sourceDigest,
    boardFile: join(directory, name),
    historyFile: join(directory, 'board-history.sqlite'),
  };
  try {
    await syncFile(receipt.boardFile, bytes);
    const database = new DatabaseSync(join(historyDirectory, 'board-history.sqlite'));
    try {
      await backup(database, receipt.historyFile);
    } finally { database.close(); }
    await syncFile(receipt.historyFile);
    const current = await captureDestination(source);
    if (current.expected.digest !== receipt.digest) throw new TargetChanged(source);
    await syncFile(join(directory, 'receipt.json'), Buffer.from(JSON.stringify(receipt)));
    for (const path of [directory, historyDirectory]) {
      const handle = await open(path, 'r');
      try { await handle.sync(); } finally { await handle.close(); }
    }
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return receipt;
}

function isErrorCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function whiteboardFilename(value: unknown): string {
  const stem = typeof value === 'string' ? value.trim().replace(/\.whiteboard$/i, '').trim() : '';
  if (!stem || stem === '.' || stem === '..' || /[\\/:]|\p{Cc}/u.test(stem)) {
    throw new Error('Enter a whiteboard name without path separators or control characters.');
  }
  const filename = `${stem}.whiteboard`;
  if (Buffer.byteLength(filename) > 255) throw new Error('This whiteboard name is too long.');
  return filename;
}

function digest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

const sectionOpening = Buffer.from('{\n  "images": {\n');
const sectionClosing = Buffer.from('\n  },\n');

function toStamp(stats: BigIntStats): FileStamp {
  return { dev: stats.dev, ino: stats.ino, size: stats.size, mtimeNs: stats.mtimeNs };
}

function sameStamp(stats: BigIntStats | FileStamp | undefined, stamp: FileStamp | undefined) {
  return !!stats && !!stamp && stats.dev === stamp.dev && stats.ino === stamp.ino &&
    stats.size === stamp.size && stats.mtimeNs === stamp.mtimeNs;
}

async function stampMatches(path: string, stamp: FileStamp | undefined) {
  if (!stamp) return false;
  try { return sameStamp(await lstat(path, { bigint: true }), stamp); } catch { return false; }
}

async function readStamped(path: string) {
  const handle = await open(path, 'r');
  try {
    const before = await handle.stat({ bigint: true });
    const bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    return { bytes, stamp: sameStamp(before, toStamp(after)) ? toStamp(after) : undefined };
  } finally {
    await handle.close();
  }
}

function findSection(bytes: Buffer, canonical: string, finished: Map<string, boolean>): ImageSection | undefined {
  const tail = Buffer.from(canonical.slice(2));
  const length = bytes.length - tail.length;
  if (length < sectionOpening.length + sectionClosing.length ||
      !bytes.subarray(0, sectionOpening.length).equals(sectionOpening) ||
      !bytes.subarray(length - sectionClosing.length, length).equals(sectionClosing) ||
      !bytes.subarray(length).equals(tail)) return undefined;
  return { length, hash: createHash('sha256').update(bytes.subarray(0, length)), finished };
}

export async function readBoardFile(path: string, known?: Revision): Promise<OpenFile> {
  const absolute = resolve(path);
  if (known?.section && await stampMatches(absolute, known.stamp)) return { path: absolute, revision: known };
  const { bytes, stamp } = await readStamped(absolute);
  const fileDigest = digest(bytes);
  if (known && fileDigest === known.digest) return { path: absolute, revision: { ...known, stamp } };
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const { board, images } = parseBoardFile(text);
  const finished = await decodeImages(images);
  for (const id of imageIds(board)) if (!finished.has(id)) lookup(id);
  const canonical = serializeBoard(board);
  const section = finished.size ? findSection(bytes, canonical, finished) : undefined;
  return { path: absolute, revision: { digest: fileDigest, canonical, board, stamp, section } };
}

export function needsImageRewrite(revision: Revision, ids: readonly string[]): boolean {
  const { section } = revision;
  if (!section) return ids.some(id => lookup(id) !== undefined);
  const wanted = new Set(ids);
  for (const id of section.finished.keys()) if (!wanted.has(id)) return true;
  for (const id of ids) {
    const stored = lookup(id);
    if (!stored) continue;
    const held = section.finished.get(id);
    if (held === undefined || (stored.finished && !held)) return true;
  }
  return false;
}

export async function captureDestination(path: string): Promise<Destination> {
  const absolute = resolve(path);
  try {
    return { path: absolute, expected: { digest: digest(await readFile(absolute)) } };
  } catch (error) {
    if (!isErrorCode(error, 'ENOENT')) throw error;
    return { path: absolute, expected: { digest: null } };
  }
}

interface Written { digest: string; stamp?: FileStamp; section?: ImageSection }
type Fill = (temp: string) => Promise<Written>;

export async function replaceBoardFile(destination: Destination, content: Buffer | Fill, beforeReplace?: (written: Written) => void): Promise<Written> {
  const { path, expected } = destination;
  const temp = join(dirname(path), `.whiteboard-${randomUUID()}.tmp`);
  let ownsTemp = false;
  try {
    let written: Written;
    if (typeof content === 'function') {
      ownsTemp = true;
      written = await content(temp);
    } else {
      const handle = await open(temp, 'wx');
      ownsTemp = true;
      try {
        await handle.writeFile(content);
        await handle.sync();
        written = { digest: digest(content), stamp: toStamp(await handle.stat({ bigint: true })) };
      } finally {
        await handle.close();
      }
    }

    beforeReplace?.(written);
    if (expected.digest === null) {
      try {
        await link(temp, path);
      } catch (error) {
        if (isErrorCode(error, 'EEXIST')) throw new TargetChanged(path);
        throw error;
      }
    } else {
      if (!await stampMatches(path, expected.stamp)) {
        const current = await captureDestination(path);
        if (current.expected.digest !== expected.digest) throw new TargetChanged(path);
      }
      await rename(temp, path);
      ownsTemp = false;
    }
    return written;
  } finally {
    if (ownsTemp) await unlink(temp).catch(() => {});
  }
}

function cloneFile(source: string, target: string) {
  return new Promise<void>((resolve, reject) => {
    execFile('/bin/cp', ['-c', source, target], { timeout: 60_000 }, error => error ? reject(error) : resolve());
  });
}

function tailWrite(path: string, section: ImageSection, canonical: string): Fill {
  return async temp => {
    await access(path, constants.W_OK);
    await cloneFile(path, temp);
    const tail = Buffer.from(canonical.slice(2));
    const handle = await open(temp, 'a');
    try {
      await handle.truncate(section.length);
      await handle.writeFile(tail);
      await handle.sync();
      const stamp = toStamp(await handle.stat({ bigint: true }));
      return { digest: section.hash.copy().update(tail).digest('hex'), stamp, section };
    } finally {
      await handle.close();
    }
  };
}

async function writeChunk(handle: FileHandle, hash: Hash, chunk: Buffer) {
  hash.update(chunk);
  await handle.write(chunk);
}

function fullWrite(ids: readonly string[], canonical: string): Fill {
  return async temp => {
    const handle = await open(temp, 'wx');
    try {
      const hash = createHash('sha256');
      const finished = new Map<string, boolean>();
      let length = 0;
      for (const id of ids) {
        const bytes = await readImage(id);
        const info = bytes && imageInfo(bytes);
        if (!bytes || !info) continue;
        const chunk = Buffer.from(`${finished.size ? ',\n' : sectionOpening.toString()}    "${id}": "${dataUrlPrefix(info.type)}${bytes.toString('base64')}"`);
        await writeChunk(handle, hash, chunk);
        length += chunk.length;
        finished.set(id, info.finished);
      }
      let section: ImageSection | undefined;
      const tail = Buffer.from(finished.size ? canonical.slice(2) : canonical);
      if (finished.size) {
        await writeChunk(handle, hash, sectionClosing);
        section = { length: length + sectionClosing.length, hash: hash.copy(), finished };
      }
      await writeChunk(handle, hash, tail);
      await handle.sync();
      return { digest: hash.digest('hex'), stamp: toStamp(await handle.stat({ bigint: true })), section };
    } finally {
      await handle.close();
    }
  };
}

export async function writeBoardFile(destination: Destination, canonical: string, ids: readonly string[], accepted?: Revision, source?: string | null,
  beforeReplace?: (written: Written) => void) {
  if (!ids.length) return replaceBoardFile(destination, Buffer.from(canonical, 'utf8'), beforeReplace);
  if (accepted?.section && destination.path === source &&
      destination.expected.digest === accepted.digest && await stampMatches(destination.path, accepted.stamp) &&
      !needsImageRewrite(accepted, ids)) {
    let staged = false;
    try {
      return await replaceBoardFile(destination, tailWrite(destination.path, accepted.section, canonical), beforeReplace && (written => {
        staged = true;
        beforeReplace(written);
      }));
    } catch (error) {
      if (error instanceof TargetChanged || staged) throw error;
    }
  }
  if (source && ids.some(id => !lookup(id))) {
    try { await decodeImages(parseBoardFile(await readFile(source, 'utf8')).images); } catch {}
  }
  const available = ids.filter(id => lookup(id));
  if (embeddedSize(available) > MAX_EMBEDDED_BASE64) {
    throw new Error('This board’s images are over 256 MB, so it can’t be saved. Remove an image, then save again.');
  }
  return replaceBoardFile(destination, fullWrite(available, canonical), beforeReplace);
}

function nameTaken(path: string) {
  return new Error(`A file named “${basename(path)}” already exists.`);
}

function sameInode(left: BigIntStats | undefined, right: BigIntStats) {
  return left?.dev === right.dev && left.ino === right.ino;
}

function checkRenameDestination(from: string, to: string) {
  const target = lstatSync(to, { bigint: true, throwIfNoEntry: false });
  if (!target) return false;
  const sourceName = basename(from).normalize('NFC');
  const targetName = basename(to).normalize('NFC');
  if (sourceName.toLowerCase() !== targetName.toLowerCase() ||
      !sameInode(lstatSync(from, { bigint: true, throwIfNoEntry: false }), target) ||
      readdirSync(dirname(from)).some(name => name.normalize('NFC') === targetName)) throw nameTaken(to);
  return true;
}

async function moveBoardFile(from: string, to: string, expected: string) {
  const original = await lstat(from, { bigint: true });
  if (!original.isFile() || digest(await readFile(from)) !== expected) throw new TargetChanged(from);

  const sameFile = (path: string) => {
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return current && sameInode(current, original) && current.size === original.size && current.mtimeNs === original.mtimeNs;
  };

  function move(source: string, target: string) {
    if (!sameFile(source)) throw new TargetChanged(source);
    try {
      linkSync(source, target);
    } catch (error) {
      if (isErrorCode(error, 'EEXIST')) throw nameTaken(target);
      throw error;
    }
    try {
      if (!sameFile(source) || !sameFile(target)) throw new TargetChanged(source);
      unlinkSync(source);
    } catch (error) {
      const sourceFile = lstatSync(source, { bigint: true, throwIfNoEntry: false });
      const targetFile = lstatSync(target, { bigint: true, throwIfNoEntry: false });
      if (sameInode(sourceFile, original) && sameInode(targetFile, original)) {
        try { unlinkSync(target); }
        catch { throw new Error(`Couldn’t finish renaming. Check “${basename(source)}” and “${basename(target)}”.`); }
      }
      throw error;
    }
  }

  const recasing = checkRenameDestination(from, to);
  if (lstatSync(from, { bigint: true }).ctimeNs !== original.ctimeNs) throw new TargetChanged(from);
  if (!recasing) { move(from, to); return; }

  const intermediate = join(dirname(from), `.whiteboard-rename-${randomUUID()}.whiteboard`);
  move(from, intermediate);
  try { move(intermediate, to); }
  catch (error) {
    try { move(intermediate, from); }
    catch { throw new Error(`Couldn’t finish renaming. The saved board is at “${intermediate}”.`); }
    throw error;
  }
}

export type WriteResult = 'saved' | 'blocked' | 'failed' | 'destination-changed';

export class BoardFile {
  readonly token = randomUUID();
  history?: HistorySession;
  private path: string | null;
  private accepted: Revision | null;
  private board: Board;
  private revision = 0;
  private generation = 0;
  private savedGeneration = 0;
  private activityVersion = 0;
  private active = false;
  private loadKind: DocumentState['loadKind'] = 'initial';
  private diskIssue: DocumentState['diskIssue'] = null;
  private saveError: string | null = null;
  private failedDestination: Destination | null = null;
  private saving = false;
  private closed = false;
  private watcher: FSWatcher | null = null;
  private watchTimer: ReturnType<typeof setTimeout> | undefined;
  private autosavePauses = 0;
  private autosaveQueued = false;
  private io: Promise<unknown> = Promise.resolve();
  private mutation: Promise<unknown> = Promise.resolve();
  private managedStore?: BoardHistory;
  private managedDirectory?: string;
  private retainedManagedRecovery = false;
  private writingManagedDestination = false;
  private recoveredCheckpoint?: { id: string; token: string; conflict: boolean };
  private unfinishedRequest?: { id: string; fingerprint: string };
  private layoutRestore?: { path: ScopePath; board: Board };
  private layoutText?: { session: string; path: ScopePath };
  private latestTarget?: SaveTarget;
  private readonly checkpointJobs = new Map<string, Promise<DurabilityAck>>();
  private readonly legacyBackup?: LegacyBackup;

  // Track active typing for conflict fencing; every accepted input is journaled.
  private pendingTextEdit: string | null = null;

  // Keep the pre-reload baseline until the editor acknowledges applying a live
  // reload. A local gesture and the notification can cross in transit.
  private pendingReload: { previous: Revision; board: Board; fenced: boolean } | null = null;

  constructor(
    initial: OpenFile | null,
    private readonly onChange: (document: BoardFile) => void,
    recovered?: Board,
    readonly recoveredHistory?: UntitledHistoryIdentity,
    migration?: { mode: typeof activation; board: ActiveBoard; backup?: LegacyBackup },
  ) {
    this.path = initial?.path ?? null;
    this.accepted = initial?.revision ?? null;
    this.board = migration?.board ?? initial?.revision.board ?? recovered ?? emptyBoard();
    this.legacyBackup = migration?.backup;
    if (migration?.mode !== activation) BoardFile.requireEditableFormat(this.board);
    if (!initial && recovered) this.generation = 1;
  }

  static openActive(initial: OpenFile | null, onChange: (document: BoardFile) => void, recovered?: ActiveBoard,
    identity?: UntitledHistoryIdentity) {
    const board = initial?.revision.board ?? recovered ?? emptyBoard(2);
    if (board.schemaVersion !== 2) throw new Error('Select a version 2 whiteboard.');
    return new BoardFile(initial, onChange, recovered, identity, { mode: activation, board });
  }

  static requireEditableFormat(board: Board) {
    if (board.schemaVersion !== 1) throw new Error('Editing this whiteboard format is currently unavailable.');
  }

  static async activateLegacy(source: OpenFile, historyDirectory: string, onChange: (document: BoardFile) => void) {
    if (source.revision.board.schemaVersion !== 1) throw new Error('Select a version 1 whiteboard to migrate.');
    const { board, removedEdges } = migrateLegacyBoard(source.revision.board);
    const backup = await preserveLegacyFile(source.path, source.revision.digest, historyDirectory, 'source.whiteboard');
    const history = new HistorySession(historyDirectory, source.path, board);
    try {
      const stored = history.flush().scopedPaths(source.path);
      for (const path of [...subboardPaths(board), ...stored]) history.scope(path);
      history.flush();
    } catch (error) { history.close(); throw error; }
    const document = new BoardFile(source, onChange, undefined, undefined, { mode: activation, board, backup });
    document.history = history;
    return { document, removedEdges, backup };
  }

  static async reopenManaged(initial: OpenFile, historyDirectory: string, onChange: (document: BoardFile) => void):
    Promise<{ document: BoardFile; backup?: LegacyBackup; removedEdges?: RemovedLegacyEdge[] }> {
    const pending = findNamedLayoutRecovery(historyDirectory, initial.path, initial.revision.digest);
    if (!pending) {
      if (initial.revision.board.schemaVersion === 1) {
        const converted = await BoardFile.activateLegacy(initial, historyDirectory, onChange);
        converted.document.enableManagedLayout(historyDirectory);
        return converted;
      }
      const document = BoardFile.openActive(initial, onChange);
      document.history = new HistorySession(historyDirectory, initial.path, initial.revision.board);
      document.enableManagedLayout(historyDirectory);
      return { document };
    }
    if (pending.transfer && pending.safePredecessor) {
      const raw = initial.revision;
      const canonical = serializeBoard(pending.board);
      let revision = raw;
      if (raw.digest !== pending.targetDigest) {
        const written = await writeBoardFile({ path: initial.path, expected: { digest: raw.digest } }, canonical,
          imageIds(pending.board), raw, initial.path,
          staged => stageRecoveredTransfer(historyDirectory, initial.path, pending.id, raw.digest, staged.digest));
        revision = { ...written, canonical, board: pending.board };
      }
      await syncParent(initial.path);
      BoardHistory.finishRecordedTransfer(historyDirectory, initial.path, pending.id, revision.digest);
      return BoardFile.reopenManaged({ ...initial, revision }, historyDirectory, onChange);
    }
    const backup = initial.revision.board.schemaVersion === 1 && pending.safePredecessor
      ? await preserveLegacyFile(initial.path, initial.revision.digest, historyDirectory, 'source.whiteboard') : undefined;
    const document = new BoardFile(initial, onChange, undefined, undefined, { mode: activation, board: pending.board, backup });
    document.history = new HistorySession(historyDirectory, initial.path, pending.board);
    document.enableManagedLayout(historyDirectory);
    const store = document.managedStore!;
    store.transaction(() => store.sealScope(pending.token));
    document.generation = 1;
    document.recoveredCheckpoint = { id: pending.id, token: pending.token, conflict: !pending.safePredecessor };
    if (pending.safePredecessor) {
      try { await document.resumeRecoveredCheckpoint(); }
      catch (error) { document.reportSaveError(error); }
    } else document.localConflict();
    return { document, backup };
  }

  static recoverManagedUntitled(historyDirectory: string, onChange: (document: BoardFile) => void,
    represented: readonly string[] = []) {
    return findUntitledLayoutRecovery(historyDirectory).filter(record => !represented.includes(record.recovery.track)).map(record => {
      const document = BoardFile.openActive(null, onChange, record.board, record.recovery);
      document.history = new HistorySession(historyDirectory, null, record.board, record.recovery);
      document.enableManagedLayout(historyDirectory);
      const store = document.managedStore!;
      store.transaction(() => store.sealScope(record.token));
      document.history.preserveManagedRecovery();
      if (!record.receipt && imageIds(record.board).every(id => lookup(id))) store.completeCheckpoint(record.id, record.targetDigest);
      else if (!record.receipt) document.reportSaveError('Some images in the recovered whiteboard could not be verified.');
      return document;
    });
  }

  private async resumeRecoveredCheckpoint() {
    const pending = this.recoveredCheckpoint;
    const store = this.managedStore;
    const location = this.path;
    if (!pending || !store || !location || !this.managedDirectory) return;
    if (pending.conflict) throw new Error('The recovered layout conflicts with changed disk bytes.');
    const initial = await readBoardFile(location);
    const evidence = findNamedLayoutRecovery(this.managedDirectory, location, initial.revision.digest);
    const checkpoint = store.checkpointRecord(pending.id);
    if (!checkpoint || (!checkpoint.receipt && (evidence?.id !== pending.id || !evidence.safePredecessor))) {
      pending.conflict = true;
      this.localConflict();
      throw new TargetChanged(location);
    }
    const canonical = serializeBoard(checkpoint.board);
    const raw = initial.revision;
    let saved = raw;
    if (!checkpoint.receipt && raw.digest !== checkpoint.targetDigest) {
      const written = await writeBoardFile({ path: location, expected: { digest: raw.digest } }, canonical, imageIds(checkpoint.board),
        raw, location, staged => store.stageCheckpoint(checkpoint.id, raw.digest, staged.digest));
      saved = { ...written, board: checkpoint.board, canonical };
    }
    if (!checkpoint.receipt) {
      await syncParent(location);
      store.completeCheckpoint(checkpoint.id, saved.digest);
    } else if (raw.digest !== checkpoint.targetDigest) {
      pending.conflict = true;
      this.localConflict();
      throw new TargetChanged(location);
    }
    this.accepted = saved;
    retireNamedLayoutRecovery(this.managedDirectory, location, pending.token);
    this.recoveredCheckpoint = undefined;
    this.savedGeneration = this.generation;
    this.diskIssue = null;
    this.saveError = null;
  }

  private get migrationPending() {
    return this.accepted?.board.schemaVersion === 1 && this.board.schemaVersion === 2;
  }

  get currentPath() { return this.path; }
  get diskFormat() { return this.accepted?.board.schemaVersion; }
  adoptRecoveredBoard(board: Board) {
    if (this.path !== null || !this.recoveredHistory || this.active || this.pendingTextEdit !== null || this.closed) return;
    const restored = parseBoard(JSON.stringify(board));
    if (restored.schemaVersion !== this.board.schemaVersion) return;
    if (serializeBoard(restored) === serializeBoard(this.board)) return;
    this.board = restored;
    this.generation++;
  }
  get retryDestination() { return this.failedDestination; }
  get dirty() { return this.generation !== this.savedGeneration; }
  get blocksCodexEdits() {
    return this.closed || this.active || this.pendingTextEdit !== null || !!this.pendingReload || !!this.diskIssue;
  }
  get hasConflict() { return this.diskIssue?.kind === 'conflict'; }

  snapshot(): DocumentState {
    return {
      token: this.token,
      ...(this.managedStore && { managedLayout: true as const }),
      revision: this.revision,
      generation: this.generation,
      activityVersion: this.activityVersion,
      board: this.board,
      loadKind: this.loadKind,
      filename: this.path === null ? null : basename(this.path),
      dirty: this.dirty,
      saving: this.saving,
      diskIssue: this.diskIssue,
      saveError: this.history?.error ?? this.saveError,
    };
  }

  enableManagedLayout(historyDirectory?: string) {
    if (this.managedStore) return;
    if (this.closed || this.board.schemaVersion !== 2 || !this.history) throw new Error('Managed layout requires active v2 history.');
    for (const path of subboardPaths(this.board)) this.history.scope(path);
    const store = this.history.flush();
    store.initLayoutJournal();
    this.managedStore = store;
    this.managedDirectory = historyDirectory;
  }

  authorizeLayoutRestore(path: ScopePath, board: Board) {
    const authorization = { path, board };
    this.layoutRestore = authorization;
    return () => { if (this.layoutRestore === authorization) this.layoutRestore = undefined; };
  }

  applyTransaction(request: unknown): Promise<EditorTransactionAck> {
    const result = this.mutation.then(() => this.acceptTransaction(request));
    this.mutation = result.catch(() => {});
    return result;
  }

  private acceptTransaction(value: unknown): EditorTransactionAck {
    const requestId = wireObject(value) && wireId(value.requestId) ? value.requestId : '';
    const reject = (code: TransactionRejection['code'], message: string,
      retry: TransactionRejection['retry'] = 'never'): TransactionRejection => ({
      status: 'rejected', requestId, code, message, retry, ...(retry === 'resolve-head' && { state: this.snapshot() }),
    });
    const store = this.managedStore;
    const history = this.history;
    if (!isEditorTransaction(value)) return reject('invalid', 'Invalid editor transaction.');
    const request = value;
    if (this.closed || request.token !== this.token || !store || !history) {
      return reject('identity', 'This board does not have an open managed editor.');
    }
    let signature: string;
    try { signature = fingerprint(request); }
    catch { return reject('invalid', 'Invalid editor transaction payload.'); }

    try {
      const prior = store.journalRequest(this.token, requestId);
      if (prior) return prior.fingerprint === signature ? prior.ack : reject('request-mismatch', 'That request ID has different content.');
      if (this.recoveredCheckpoint) return reject('history-failed', 'Resolve the recovered save before editing again.', 'same-request');
      if (this.writingManagedDestination) return reject('history-failed', 'Wait for the destination change to finish.', 'same-request');
      if (this.unfinishedRequest && this.unfinishedRequest.id !== requestId) {
        return reject('history-failed', 'Retry the previous history request before editing again.', 'same-request');
      }
      if (this.unfinishedRequest && this.unfinishedRequest.fingerprint !== signature) {
        return reject('request-mismatch', 'That request ID has different content.');
      }
      const pending = this.pendingReload;
      if (pending && request.kind !== 'reloadResolution') {
        return reject('reload-pending', 'Resolve the external file revision first.', 'resolve-head');
      }
      if (request.expected.revision !== this.revision || request.expected.generation !== this.generation) {
        return reject('stale-head', 'The document changed before this transaction arrived.', 'resolve-head');
      }
      if (request.kind === 'reloadResolution' && !pending) return reject('invalid', 'No external revision is waiting.');
      const path = request.kind === 'layoutPose' ? request.binding.path : request.kind === 'reloadResolution' ? [] : request.path;
      if (!hasLayoutScope(this.board, path)) return reject('invalid', 'The requested board scope is no longer installed.');

      let next = this.board;
      let accepted = this.accepted;
      let nextText = this.layoutText;
      let changed = false;
      let actionBinding: LayoutBinding | undefined;
      if (request.kind === 'action') {
        try {
          const scope = parseBoard(JSON.stringify(request.board));
          validateActiveBoard(scope);
          if (request.restore && (!this.layoutRestore || !sameStructure(this.layoutRestore.path, path) ||
              !sameStructure(this.layoutRestore.board, scope))) {
            return reject('identity', 'This history restore is no longer authorized.');
          }
          if (!sameStructure(boardAtPath(next, path), scope)) {
            next = request.restore ? setBoardAtPath(next, path, scope) : replaceLayoutScope(next, path, scope);
          }
          validateActiveBoard(next);
        } catch (error) { return reject('invalid', errorMessage(error)); }
        nextText = request.textEdit ? { session: request.textEdit.id, path } : undefined;
      } else if (request.kind === 'textFinish') {
        if (!nextText || nextText.session !== request.session || !sameStructure(nextText.path, path)) {
          return reject('identity', 'This text edit session is no longer active.');
        }
        nextText = undefined;
      } else if (request.kind === 'reloadResolution' && pending && !request.acceptExternal) {
        next = pending.board;
        accepted = pending.previous;
      }

      this.unfinishedRequest = { id: requestId, fingerprint: signature };
      if (!store.claimLayoutRequest(this.token, requestId, signature)) {
        this.unfinishedRequest = undefined;
        return reject('request-mismatch', 'That request ID has different content.');
      }
      const ack = store.transaction(() => {
        if (request.kind === 'action') {
          const result = history.recordAction(request, next);
          changed = result.changed;
          actionBinding = result.binding;
        } else if (request.kind === 'layoutPose') {
          const result = history.amendLayout(request);
          next = result.board;
          changed = result.changed;
        } else if (request.kind === 'layoutSeal') {
          history.sealLayout(request);
        } else if (request.kind === 'textFinish') {
          store.sealScope(this.token, path);
        } else if (request.acceptExternal) {
          changed = history.recordDocument(next, true).changed;
          store.sealScope(this.token);
          nextText = undefined;
        }

        const head = { revision: this.revision, generation: this.generation + Number(changed) };
        const save = { token: this.token, checkpointId: randomUUID(), head };
        const completed = history.layoutCompletions();
        const recovery = this.path === null ? history.prepareRecovery(next) : undefined;
        store.journalCheckpoint({
          id: save.checkpointId, token: this.token, head, board: next, path: this.path,
          predecessor: accepted?.digest ?? null, targetDigest: recovery ? digest(Buffer.from(serializeBoard(next))) : null,
          receipt: null, scopes: completed, recovery,
        });
        const base = { status: 'accepted' as const, requestId, head, save };
        let response: Exclude<EditorTransactionAck, TransactionRejection>;
        if (request.kind === 'action') {
          response = changed ? { ...base, kind: 'action', changed: true, binding: actionBinding }
            : { ...base, kind: 'action', changed: false };
        } else if (request.kind === 'layoutPose') {
          response = { ...base, kind: request.kind, binding: request.binding, sequence: request.sequence, changed };
        } else if (request.kind === 'layoutSeal') {
          response = { ...base, kind: request.kind, path, layout: request.layout, sequence: request.sequence };
        } else response = { ...base, kind: request.kind };
        store.journalAccepted(this.token, requestId, signature, response, completed);
        return response;
      });

      this.unfinishedRequest = undefined;
      this.board = next;
      this.accepted = accepted;
      this.generation = ack.head.generation;
      this.layoutText = nextText;
      this.pendingTextEdit = nextText?.session ?? null;
      if (request.activityVersion >= this.activityVersion) {
        this.activityVersion = request.activityVersion;
        this.active = request.active;
      }
      if (request.kind === 'reloadResolution') {
        this.pendingReload = null;
        if (request.acceptExternal) {
          this.savedGeneration = this.generation;
          this.diskIssue = null;
        } else this.localConflict();
      }
      this.latestTarget = ack.save;
      if (this.path === null) history.preserveManagedRecovery();
      this.scheduleCheckpoint(ack.save);
      this.changed();
      return ack;
    } catch (error) {
      if (error instanceof LayoutHistoryRejection) {
        this.unfinishedRequest = undefined;
        return reject(error.code, error.message);
      }
      this.reportSaveError(error);
      return reject('history-failed', errorMessage(error), 'same-request');
    }
  }

  async awaitDurability(value: unknown): Promise<DurabilityAck> {
    if (!wireObject(value) || !wireId(value.requestId) || !wireObject(value.target) ||
        !wireId(value.target.token) || !wireId(value.target.checkpointId) || !wireHead(value.target.head)) {
      throw new Error('Invalid durability request.');
    }
    const target: SaveTarget = { token: value.target.token, checkpointId: value.target.checkpointId, head: value.target.head };
    const result = await this.scheduleCheckpoint(target);
    return { ...result, requestId: value.requestId };
  }

  private scheduleCheckpoint(target: SaveTarget) {
    const existing = this.checkpointJobs.get(target.checkpointId);
    if (existing && target.token === this.token && sameStructure(this.managedStore?.checkpointRecord(target.checkpointId)?.head, target.head)) {
      return existing;
    }
    if (existing) return Promise.resolve(this.invalidatedTarget(target));
    const task = this.serialize(() => this.writeCheckpoint(target));
    this.checkpointJobs.set(target.checkpointId, task);
    void task.then(() => this.checkpointJobs.delete(target.checkpointId), () => this.checkpointJobs.delete(target.checkpointId));
    return task;
  }

  private invalidatedTarget(target: SaveTarget, message = 'This save target is no longer on the open document.'): DurabilityAck {
    return { status: 'invalidated', requestId: '', target, message };
  }

  private async writeCheckpoint(target: SaveTarget): Promise<DurabilityAck> {
    const store = this.managedStore;
    if (!store || this.closed || target.token !== this.token) return this.invalidatedTarget(target);
    const durable = (receiptId: string, checkpoint: StoredCheckpoint): DurabilityAck => ({
      status: 'durable', requestId: '', target, receiptId, storage: checkpoint.recovery ? 'untitled-recovery' : 'named-file',
    });
    let writing = false;
    try {
      const checkpoint = store.checkpointRecord(target.checkpointId);
      if (!checkpoint || checkpoint.token !== this.token || !sameStructure(checkpoint.head, target.head)) {
        return this.invalidatedTarget(target);
      }
      if (checkpoint.receipt) return durable(checkpoint.receipt, checkpoint);
      if (checkpoint.path !== this.path || checkpoint.head.revision !== this.revision) return this.invalidatedTarget(target);
      if (checkpoint.recovery && !checkpoint.path) {
        const ids = imageIds(checkpoint.board);
        if (ids.some(id => !lookup(id)) || !await persistImages(ids)) throw new Error('Checkpoint images could not be stored.');
        const receipt = store.completeCheckpoint(checkpoint.id, checkpoint.targetDigest!);
        if (this.saveError) {
          this.saveError = null;
          this.changed();
        }
        return durable(receipt, checkpoint);
      }
      let accepted = this.accepted;
      if (!checkpoint.path || !accepted) return this.invalidatedTarget(target);
      if (checkpoint.head.generation < this.savedGeneration) {
        return this.invalidatedTarget(target, 'A later document snapshot was saved before this target could be written.');
      }
      const current = await readBoardFile(checkpoint.path);
      if (this.closed || checkpoint.head.revision !== this.revision || checkpoint.path !== this.path) return this.invalidatedTarget(target);
      const raw = current.revision;
      if (raw.digest === checkpoint.targetDigest) {
        await syncParent(checkpoint.path);
        const receipt = store.completeCheckpoint(checkpoint.id, raw.digest);
        this.accepted = raw;
        this.savedGeneration = checkpoint.head.generation;
        this.saveError = null;
        this.diskIssue = null;
        this.changed();
        return durable(receipt, checkpoint);
      }
      if (raw.digest !== accepted.digest && await this.restoreStagedPredecessor(raw)) accepted = raw;
      if (raw.digest !== accepted.digest) {
        this.localConflict();
        this.changed();
        return { status: 'failed', requestId: '', target, message: this.diskIssue!.message, retryable: true };
      }
      const canonical = serializeBoard(checkpoint.board);
      const ids = imageIds(checkpoint.board);
      if (raw.canonical === canonical && !needsImageRewrite(raw, ids)) {
        store.stageCheckpoint(checkpoint.id, raw.digest, raw.digest);
        const receipt = store.completeCheckpoint(checkpoint.id, raw.digest);
        this.accepted = raw;
        this.savedGeneration = checkpoint.head.generation;
        this.saveError = null;
        this.diskIssue = null;
        this.changed();
        return durable(receipt, checkpoint);
      }
      this.saving = writing = true;
      this.changed();
      const written = await writeBoardFile({ path: checkpoint.path, expected: { digest: raw.digest } }, canonical, ids, raw, checkpoint.path,
        staged => store.stageCheckpoint(checkpoint.id, raw.digest, staged.digest));
      if (this.closed) return this.invalidatedTarget(target);
      await syncParent(checkpoint.path);
      const receipt = store.completeCheckpoint(checkpoint.id, written.digest);
      this.accepted = { ...written, canonical, board: checkpoint.board };
      this.savedGeneration = checkpoint.head.generation;
      this.saveError = null;
      this.diskIssue = null;
      return durable(receipt, checkpoint);
    } catch (error) {
      if (!this.closed) {
        if (error instanceof TargetChanged) this.localConflict();
        this.reportSaveError(error);
      }
      return { status: 'failed', requestId: '', target, message: errorMessage(error), retryable: !this.closed };
    } finally {
      if (writing && !this.closed) {
        this.saving = false;
        this.changed();
      }
    }
  }

  private async restoreStagedPredecessor(raw: Revision) {
    if (!this.managedDirectory || !this.managedStore || !this.path || !this.accepted) return false;
    const known = recognizeStagedLayout(this.managedDirectory, this.token, this.path, raw.digest, this.accepted.digest, this.revision);
    if (!known || known.head.revision !== this.revision) return false;
    await syncParent(this.path);
    this.managedStore.completeCheckpoint(known.id, raw.digest);
    this.accepted = raw;
    this.savedGeneration = Math.max(this.savedGeneration, known.head.generation);
    this.diskIssue = null;
    this.saveError = null;
    return true;
  }

  private changed() {
    if (!this.closed) this.onChange(this);
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.io.then(operation);
    this.io = next.catch(() => {});
    return next;
  }

  startWatching() {
    this.stopWatching();
    const path = this.path;
    if (!path || this.closed) return;
    try {
      const watcher = watch(dirname(path), (_event, filename) => {
        if (this.watcher !== watcher || (filename && filename !== basename(path))) return;
        clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(() => { void this.observe(path); }, WATCH_DEBOUNCE_MS);
      });
      watcher.on('error', () => {
        if (this.watcher !== watcher) return;
        this.stopWatching();
        void this.observe(path);
      });
      this.watcher = watcher;
    } catch {
      // Open, focus, and save still reconcile through the same read path.
    }
  }

  private stopWatching() {
    this.watcher?.close();
    this.watcher = null;
    clearTimeout(this.watchTimer);
  }

  keepManagedRecovery() { this.retainedManagedRecovery = true; }

  close() {
    if (this.closed) return;
    if (this.path === null && this.managedStore && this.managedDirectory && !this.retainedManagedRecovery) {
      retireUntitledLayoutRecovery(this.managedDirectory, this.managedStore.currentTrack);
    }
    this.closed = true;
    this.stopWatching();
    // Normal leave sends an explicit finish. If the editor disappeared, only
    // finalize a board already saved; a discarded generation must stay off disk.
    if (!this.dirty && !this.managedStore) this.finishTextEdit();
    this.history?.close();
  }

  async prepareDestination(path: string) {
    return this.serialize(() => captureDestination(path));
  }

  pauseAutosave() {
    this.autosavePauses += 1;
    let paused = true;
    return () => {
      if (!paused) return;
      paused = false;
      this.autosavePauses -= 1;
      if (this.autosavePauses === 0) this.scheduleSave();
    };
  }

  private imageRewrite(board = this.board) {
    return !!this.accepted && needsImageRewrite(this.accepted, imageIds(board));
  }

  imagesChanged(id: string) {
    if (imageIds(this.board).includes(id)) this.scheduleSave();
  }

  private canAutosave() {
    return !this.managedStore && !this.closed && this.autosavePauses === 0 && this.path !== null && (this.dirty || (!this.migrationPending && this.imageRewrite())) &&
      !this.diskIssue && !this.saveError && !this.history?.error;
  }

  private scheduleSave() {
    if (this.autosaveQueued || !this.canAutosave()) return;
    this.autosaveQueued = true;
    void this.serialize(async () => {
      try {
        await this.saveCurrent(true);
      } finally {
        this.autosaveQueued = false;
        // An edit during the write leaves the next generation dirty. Queue one
        // follow-up using the latest board and the newly accepted disk digest.
        this.scheduleSave();
      }
    });
  }

  private finishTextEdit() {
    if (this.pendingTextEdit === null) return;
    this.pendingTextEdit = null;
    this.history?.record(this.board, false);
  }

  detachEditor() {
    this.active = false;
    if (this.managedStore) return;
    this.finishTextEdit();
    if (this.pendingReload && !this.pendingReload.fenced) this.history?.record(this.board, true);
    this.pendingReload = null;
  }

  private localConflict() {
    this.diskIssue = {
      kind: 'conflict',
      message: 'This file changed on disk while you were editing.',
    };
  }

  private fenceReload() {
    const pending = this.pendingReload;
    if (!pending || pending.fenced) return;
    this.accepted = pending.previous;
    this.board = pending.board;
    pending.fenced = true;
    this.localConflict();
  }

  applyEditorUpdate(update: EditorUpdate) {
    if (this.managedStore) {
      if (!this.closed && update.token === this.token && update.revision === this.revision && update.generation === this.generation &&
          update.board === undefined && update.textEdit === undefined && Number.isSafeInteger(update.activityVersion) &&
          update.activityVersion >= this.activityVersion && typeof update.active === 'boolean') {
        this.active = update.active;
        this.activityVersion = update.activityVersion;
      }
      return;
    }
    if (this.closed || update.token !== this.token || update.revision > this.revision ||
        !Number.isSafeInteger(update.generation) || update.generation < this.generation ||
        !Number.isSafeInteger(update.activityVersion) || update.activityVersion < this.activityVersion ||
        typeof update.active !== 'boolean') return;
    if (update.revision < this.revision && !this.pendingReload) return;

    const newer = update.generation > this.generation;
    const textEdit = update.textEdit;
    if (textEdit !== undefined) {
      if (!textEdit || typeof textEdit.id !== 'string') return;
      if (textEdit.phase === 'update') {
        if (!newer) return;
      } else if (textEdit.phase !== 'finish' || this.pendingTextEdit !== textEdit.id) return;
    }
    if (newer && update.board === undefined) return;
    const board = newer ? parseBoard(JSON.stringify(update.board)) : undefined;
    if (board && board.schemaVersion !== this.board.schemaVersion) return;
    if (update.revision < this.revision && (update.active || update.generation > this.generation ||
        update.activityVersion > this.activityVersion)) {
      this.fenceReload();
    }

    this.active = update.active;
    this.activityVersion = update.activityVersion;
    if (board) {
      if (this.pendingReload && !this.pendingReload.fenced && update.revision === this.revision) {
        this.history?.record(this.board, true);
        this.pendingReload = null;
      }
      if (this.pendingTextEdit !== textEdit?.id) this.finishTextEdit();
      if (textEdit?.phase === 'update') {
        if (this.pendingTextEdit === null) this.history?.cancelPlan();
        this.pendingTextEdit = textEdit.id;
        this.history?.record(board, false);
      } else if (!textEdit) {
        this.history?.record(board, false);
      }
      this.board = board;
      this.generation = update.generation;
    }
    if (textEdit?.phase === 'finish') this.finishTextEdit();
    if (board) this.scheduleSave();
    if (board || textEdit?.phase === 'finish' || this.hasConflict) this.changed();
  }

  acknowledgeReload(response: ReloadResponse) {
    if (this.managedStore) return;
    if (this.closed || response.token !== this.token || response.revision !== this.revision ||
        !this.pendingReload) return;
    if (response.accepted) {
      this.history?.record(this.board, true);
      this.pendingReload = null;
      // The external revision becomes a history frame only after acceptance.
      // Refresh snapshot titles and undo availability with the new cursor.
      if (this.history) this.changed();
      return;
    }
    const board = response.board === undefined ? undefined : parseBoard(JSON.stringify(response.board));
    this.fenceReload();
    this.pendingReload = null;
    if (board && board.schemaVersion === this.board.schemaVersion && Number.isSafeInteger(response.generation) && response.generation >= this.generation) {
      // At the same generation this can echo a text preview already received.
      if (response.generation > this.generation || this.pendingTextEdit === null) {
        this.finishTextEdit();
        this.history?.record(board, false);
      }
      this.board = board;
      this.generation = response.generation;
    }
    if (response.activityVersion >= this.activityVersion) {
      this.active = response.active;
      this.activityVersion = response.activityVersion;
    }
    this.changed();
  }

  private installRevision(revision: Revision, loadKind: 'external' | 'use-disk') {
    this.pendingReload = loadKind === 'external' && this.accepted
      ? this.pendingReload ?? { previous: this.accepted, board: this.board, fenced: false }
      : null;
    if (loadKind === 'use-disk') {
      if (this.managedStore) this.managedStore.transaction(() => {
        this.history!.recordDocument(revision.board, true);
        this.managedStore!.sealScope(this.token);
      });
      else this.history?.record(revision.board, true);
      this.layoutText = undefined;
      this.pendingTextEdit = null;
    }
    this.accepted = revision;
    this.board = revision.board;
    this.savedGeneration = this.generation;
    this.loadKind = loadKind;
    this.revision += 1;
    this.diskIssue = null;
    this.saveError = null;
    this.failedDestination = null;
    this.changed();
  }

  observe(observedPath = this.path) {
    return this.serialize(async () => {
      if (!observedPath || observedPath !== this.path || this.closed) return;
      await this.reconcile();
      if (!this.watcher) this.startWatching();
    });
  }

  private async reconcile(useDisk = false): Promise<boolean> {
    const path = this.path;
    if (this.closed || !path || !this.accepted) return false;

    try {
      const read = await readBoardFile(path, useDisk || this.migrationPending ? undefined : this.accepted);
      if (this.closed) return false;
      const incoming = read.revision;
      if (this.recoveredCheckpoint) {
        if (!useDisk || incoming.board.schemaVersion !== 2) return false;
        const original = this.recoveredCheckpoint;
        this.installRevision(incoming, 'use-disk');
        retireNamedLayoutRecovery(this.managedDirectory!, path, original.token);
        this.recoveredCheckpoint = undefined;
        return true;
      }
      if (!useDisk && incoming.digest !== this.accepted.digest && await this.restoreStagedPredecessor(incoming)) {
        this.changed();
        return true;
      }
      if (this.migrationPending && incoming.board.schemaVersion === 1) {
        if (incoming.digest !== this.legacyBackup?.digest) {
          this.localConflict();
          this.changed();
          return false;
        }
        this.accepted = incoming;
        if (this.diskIssue) {
          this.diskIssue = null;
          this.scheduleSave();
          this.changed();
        }
        return true;
      }
      if (incoming.board.schemaVersion !== this.board.schemaVersion) {
        throw new Error('The disk copy uses a different whiteboard format.');
      }
      if (useDisk) {
        this.active = false;
        this.installRevision(incoming, 'use-disk');
      } else if (incoming.digest === this.accepted.digest || incoming.canonical === this.accepted.canonical) {
        this.accepted = incoming;
        if (this.diskIssue) {
          this.diskIssue = null;
          this.scheduleSave();
          this.changed();
        }
      } else if (this.dirty || this.active || this.pendingTextEdit !== null || this.hasConflict) {
        this.localConflict();
        this.changed();
        return false;
      } else {
        this.installRevision(incoming, 'external');
      }
      return true;
    } catch (error) {
      if (this.closed) return false;
      this.diskIssue = {
        kind: 'unavailable',
        message: isErrorCode(error, 'ENOENT') ? 'The file is missing.' : errorMessage(error),
      };
      this.changed();
      return false;
    }
  }

  useDisk() {
    return this.serialize(() => this.reconcile(true));
  }

  reportSaveError(error: unknown) {
    this.saveError = errorMessage(error);
    this.changed();
  }

  retry() {
    if (this.failedDestination) return this.saveTo(this.failedDestination);
    return this.save();
  }

  save(): Promise<WriteResult> {
    return this.serialize(() => this.saveCurrent(false));
  }

  private async saveCurrent(automatic: boolean): Promise<WriteResult> {
    if (this.closed || !this.path || !this.accepted || (automatic && !this.canAutosave())) return 'blocked';
    if (this.recoveredCheckpoint) {
      try { await this.resumeRecoveredCheckpoint(); }
      catch (error) { this.reportSaveError(error); return 'failed'; }
    }
    if (this.managedStore && this.latestTarget) {
      const status = (await this.writeCheckpoint(this.latestTarget)).status;
      if (status === 'failed') return 'failed';
      if (status !== 'durable') return 'blocked';
    }
    if (!await this.reconcile() || (automatic && !this.canAutosave())) return 'blocked';
    if (!this.dirty && !this.imageRewrite() && !this.migrationPending) {
      try { this.history?.flush(); } catch (error) { this.reportSaveError(error); return 'failed'; }
      this.saveError = null;
      this.changed();
      return 'saved';
    }
    return this.write({ path: this.path, expected: { digest: this.accepted.digest, stamp: this.accepted.stamp } }, false);
  }

  saveTo(destination: Destination): Promise<WriteResult> {
    return this.serialize(async () => {
      if (this.closed) return 'blocked';
      if (destination.path === this.path) {
        const canSave = await this.reconcile();
        if (!canSave || this.accepted?.digest !== destination.expected.digest) {
          return 'destination-changed';
        }
        return this.write(destination, false);
      }
      return this.write(destination, true);
    });
  }

  renameTo(name: string): Promise<void> {
    const requestedPath = this.path;
    const resume = this.pauseAutosave();
    return this.serialize(async () => {
      const path = this.path;
      if (this.closed || !path || path !== requestedPath || !this.accepted) {
        throw new Error('This whiteboard file is no longer available to rename.');
      }
      const destination = join(dirname(path), whiteboardFilename(name));
      if (destination === path) return;
      checkRenameDestination(path, destination);
      if (!await this.reconcile() || this.blocksCodexEdits) {
        throw new Error('Finish the current edit or resolve the file issue before renaming.');
      }
      this.history?.flush();
      if ((this.dirty || this.migrationPending) && await this.write({ path, expected: { digest: this.accepted.digest, stamp: this.accepted.stamp } }, false) !== 'saved') {
        throw new Error(this.snapshot().saveError ?? 'Save this whiteboard before renaming.');
      }
      if (this.blocksCodexEdits || this.dirty) throw new Error('The whiteboard changed during rename. Try again.');
      try {
        await moveBoardFile(path, destination, this.accepted.digest);
      } catch (error) {
        if (error instanceof TargetChanged || isErrorCode(error, 'ENOENT')) await this.reconcile();
        throw error;
      }
      this.path = destination;
      this.history?.movePath(destination);
      this.failedDestination = null;
      this.saveError = null;
      this.startWatching();
      this.changed();
    }).finally(resume);
  }

  private async write(destination: Destination, switchPath: boolean): Promise<WriteResult> {
    const generation = this.generation;
    const board = this.board;
    const transfer = switchPath ? this.managedStore : undefined;
    let landed: Written | undefined;
    let wroteDestination = false;
    try { this.history?.flush(); } catch (error) {
      this.failedDestination = switchPath ? destination : null;
      this.reportSaveError(error);
      return 'failed';
    }
    const canonical = serializeBoard(board);
    const ids = imageIds(board);
    if (!switchPath && canonical === this.accepted?.canonical && !this.imageRewrite(board)) {
      this.savedGeneration = generation;
      this.saveError = null;
      this.failedDestination = null;
      this.changed();
      return 'saved';
    }
    this.saving = true;
    this.writingManagedDestination = !!transfer;
    this.saveError = null;
    this.failedDestination = null;
    this.changed();
    try {
      if (!switchPath && this.migrationPending && (destination.path !== this.legacyBackup?.source ||
          destination.expected.digest !== this.legacyBackup.digest)) throw new TargetChanged(destination.path);
      const target = !switchPath && this.migrationPending
        ? { path: destination.path, expected: { digest: this.legacyBackup!.digest } }
        : destination;
      const checkpointId = transfer ? randomUUID() : undefined;
      if (transfer && checkpointId) transfer.transaction(() => {
        const history = this.history!;
        const origin = history.bindingPath;
        const scopes = history.prepareManagedTransfer(destination.path);
        const recovery = origin === null ? history.prepareRecovery(board) : undefined;
        const tokens = [this.token, ...(this.recoveredCheckpoint ? [this.recoveredCheckpoint.token] : [])];
        transfer.journalCheckpoint({ id: checkpointId, token: this.token, head: { revision: this.revision, generation },
          board, path: destination.path, predecessor: destination.expected.digest, targetDigest: null, receipt: null,
          scopes });
        transfer.journalTransfer(checkpointId, origin, tokens, recovery, scopes);
      });
      if (transfer && this.path === null) this.history!.preserveManagedRecovery();
      landed = await writeBoardFile(target, canonical, ids, switchPath ? undefined : this.accepted ?? undefined, this.path,
        transfer && checkpointId ? written => transfer.stageCheckpoint(checkpointId, target.expected.digest, written.digest) : undefined);
      if (this.closed) return 'blocked';
      if (transfer && checkpointId) {
        await syncParent(destination.path);
        transfer.transaction(() => {
          this.history!.bindManaged(destination.path);
          transfer.completeCheckpoint(checkpointId, landed!.digest);
        });
        this.latestTarget = undefined;
      }
      this.accepted = { ...landed, canonical, board };
      wroteDestination = true;
      this.savedGeneration = generation;
      this.diskIssue = null;
      if (switchPath) {
        const recovery = this.recoveredCheckpoint;
        if (recovery && this.path && this.managedDirectory) {
          if (!transfer) retireNamedLayoutRecovery(this.managedDirectory, this.path, recovery.token);
          this.recoveredCheckpoint = undefined;
        }
        this.path = destination.path;
        if (!transfer) this.history?.bind(destination.path);
        this.pendingReload = null;
        this.startWatching();
        // File bytes can be saved before SQLite binds the journal. Do not let Save-and-close discard it.
        this.history?.flush();
      }
      return 'saved';
    } catch (error) {
      if (this.closed) return 'blocked';
      if (error instanceof TargetChanged) {
        if (switchPath) {
          this.reportSaveError(error);
          return 'destination-changed';
        }
        if (await this.reconcile()) this.scheduleSave();
        return 'blocked';
      }
      this.failedDestination = transfer && landed ? { path: destination.path, expected: { digest: landed.digest, stamp: landed.stamp } }
        : switchPath && !wroteDestination ? destination : null;
      this.reportSaveError(error);
      return 'failed';
    } finally {
      this.saving = false;
      this.writingManagedDestination = false;
      this.changed();
      if (this.generation > generation) this.scheduleSave();
    }
  }
}
