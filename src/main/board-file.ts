import { HistorySession } from './history-session';
import { execFile } from 'node:child_process';
import { createHash, randomUUID, type Hash } from 'node:crypto';
import { constants, linkSync, lstatSync, readdirSync, unlinkSync, watch } from 'node:fs';
import type { BigIntStats, FSWatcher } from 'node:fs';
import { access, link, lstat, mkdir, mkdtemp, open, readFile, rename, rm, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { emptyBoard, parseBoard, parseBoardFile, serializeBoard } from '../shared/board';
import type { ActiveBoard, Board } from '../shared/board';
import { migrateLegacyBoard } from '../shared/board-topology';
import { subboardPaths } from '../shared/subboard';
import { imageIds, imageInfo, MAX_EMBEDDED_BASE64 } from '../shared/board-image';
import { dataUrlPrefix, decodeImages, embeddedSize, lookup, readImage } from './image-store';
import type { DocumentState, EditorUpdate, ReloadResponse } from '../shared/ipc';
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

export async function replaceBoardFile(destination: Destination, content: Buffer | Fill): Promise<Written> {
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

export async function writeBoardFile(destination: Destination, canonical: string, ids: readonly string[], accepted?: Revision, source?: string | null) {
  if (!ids.length) return replaceBoardFile(destination, Buffer.from(canonical, 'utf8'));
  if (accepted?.section && destination.path === source &&
      destination.expected.digest === accepted.digest && await stampMatches(destination.path, accepted.stamp) &&
      !needsImageRewrite(accepted, ids)) {
    try {
      return await replaceBoardFile(destination, tailWrite(destination.path, accepted.section, canonical));
    } catch (error) {
      if (error instanceof TargetChanged) throw error;
    }
  }
  if (source && ids.some(id => !lookup(id))) {
    try { await decodeImages(parseBoardFile(await readFile(source, 'utf8')).images); } catch {}
  }
  const available = ids.filter(id => lookup(id));
  if (embeddedSize(available) > MAX_EMBEDDED_BASE64) {
    throw new Error('This board’s images are over 256 MB, so it can’t be saved. Remove an image, then save again.');
  }
  return replaceBoardFile(destination, fullWrite(available, canonical));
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

  close() {
    if (this.closed) return;
    this.closed = true;
    this.stopWatching();
    // Normal leave sends an explicit finish. If the editor disappeared, only
    // finalize a board already saved; a discarded generation must stay off disk.
    if (!this.dirty) this.finishTextEdit();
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
    return !this.closed && this.autosavePauses === 0 && this.path !== null && (this.dirty || (!this.migrationPending && this.imageRewrite())) &&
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
      this.pendingTextEdit = null;
      this.history?.record(revision.board, true);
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
    this.saveError = null;
    this.failedDestination = null;
    this.changed();
    try {
      if (!switchPath && this.migrationPending && (destination.path !== this.legacyBackup?.source ||
          destination.expected.digest !== this.legacyBackup.digest)) throw new TargetChanged(destination.path);
      const target = !switchPath && this.migrationPending
        ? { path: destination.path, expected: { digest: this.legacyBackup!.digest } }
        : destination;
      const { digest, stamp, section } = await writeBoardFile(target, canonical, ids, switchPath ? undefined : this.accepted ?? undefined, this.path);
      if (this.closed) return 'blocked';
      this.accepted = { digest, canonical, board, stamp, section };
      wroteDestination = true;
      this.savedGeneration = generation;
      this.diskIssue = null;
      if (switchPath) {
        this.path = destination.path;
        this.history?.bind(destination.path);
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
      this.failedDestination = switchPath && !wroteDestination ? destination : null;
      this.reportSaveError(error);
      return 'failed';
    } finally {
      this.saving = false;
      this.changed();
      if (this.generation > generation) this.scheduleSave();
    }
  }
}
