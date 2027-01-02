import type { HistorySession } from './history-session';
import { execFile } from 'node:child_process';
import { createHash, randomUUID, type Hash } from 'node:crypto';
import { constants, fstatSync, linkSync, lstatSync, readdirSync, renameSync, unlinkSync, unwatchFile, watch, watchFile } from 'node:fs';
import type { BigIntStats, FSWatcher } from 'node:fs';
import { access, link, lstat, open, readFile, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { emptyBoard, parseBoard, parseBoardFile, serializeBoard } from '../shared/board';
import type { Board } from '../shared/board';
import { imageIds, imageInfo, MAX_EMBEDDED_BASE64 } from '../shared/board-image';
import { dataUrlPrefix, decodeImages, embeddedSize, lookup, readImage } from './image-store';
import { appOverFile, laterWindow, mergeBoards } from '../shared/board-merge';
import { sameBoard } from '../shared/subboard';
import { macFile } from './mac-file';
import { BoardRevisions, needsRevision, revisionId, stampBoard } from './board-revisions';
import type { DocumentState, EditorUpdate } from '../shared/ipc';
import type { UntitledHistoryIdentity } from '../shared/workspace-session';

export const WATCH_DEBOUNCE_MS = 100;
const STAT_INTERVAL_MS = 1000;
const DARWIN_O_EXLOCK = 0x20;

export interface FileStamp { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }
interface ImageSection { length: number; hash: Hash; finished: Map<string, boolean> }
export type TargetExpectation = { digest: string; stamp?: FileStamp } | { digest: null };
export interface Destination {
  outside?: ReadonlySet<string>;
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
  marker?: string;
  outside?: ReadonlySet<string>;
  digest: string;
  canonical: string;
  board: Board;
  stamp?: FileStamp;
  section?: ImageSection;
}

interface OpenFile {
  path: string;
  revision: Revision;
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
  return { dev: stats.dev, ino: stats.ino, size: stats.size, mtimeNs: stats.mtimeNs, ctimeNs: stats.ctimeNs };
}

function sameStamp(stats: BigIntStats | FileStamp | undefined, stamp: FileStamp | undefined) {
  return !!stats && !!stamp && stats.dev === stamp.dev && stats.ino === stamp.ino &&
    stats.size === stamp.size && stats.mtimeNs === stamp.mtimeNs && stats.ctimeNs === stamp.ctimeNs;
}

async function stampMatches(path: string, stamp: FileStamp | undefined) {
  if (!stamp) return false;
  try { return sameStamp(await lstat(path, { bigint: true }), stamp); } catch { return false; }
}

async function readStamped(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) throw new Error('Choose a whiteboard file.');
    const bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    if (!sameStamp(before, toStamp(after)) || BigInt(bytes.length) !== after.size) throw new TargetChanged(path);
    return { bytes, stamp: toStamp(after) };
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
  for (let attempt = 0; ; attempt++) {
    try {
      const revision = await readRevision(absolute, known);
      if (sameStamp(lstatSync(absolute, { bigint: true }), revision.stamp)) return { path: absolute, revision };
      throw new TargetChanged(absolute);
    } catch (error) {
      if (!(error instanceof TargetChanged) || attempt >= 2) throw error;
    }
  }
}

async function readRevision(absolute: string, known?: Revision): Promise<Revision> {
  if (known?.section && await stampMatches(absolute, known.stamp)) return known;
  const { bytes, stamp } = await readStamped(absolute);
  const fileDigest = digest(bytes);
  if (known && fileDigest === known.digest) return { ...known, stamp };
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const { board, images, revision: marker } = parseBoardFile(text);
  const finished = await decodeImages(images);
  for (const id of imageIds(board)) if (!finished.has(id)) lookup(id);
  const canonical = serializeBoard(board);
  const section = finished.size ? findSection(bytes, marker ? stampBoard(canonical, marker) : canonical, finished) : undefined;
  const outside = marker && macFile ? macFile.outsideDeletions(absolute) : undefined;
  return { digest: fileDigest, canonical, board, stamp, section, marker, outside };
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

async function lockCurrentFile(path: string, stamp: FileStamp) {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  for (let attempt = 0; ; attempt++) {
    try {
      return await open(path, process.platform === 'darwin' ? flags | DARWIN_O_EXLOCK : flags);
    } catch (error) {
      if (isErrorCode(error, 'ENOENT')) throw new TargetChanged(path);
      if (!isErrorCode(error, 'EAGAIN')) throw error;
      if (attempt === 3) throw new Error('Another app is using this file. Retry the save when it finishes.');
      await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1)));
      if (!await stampMatches(path, stamp)) throw new TargetChanged(path);
    }
  }
}

async function withCurrentFile(path: string, stamp: FileStamp, publish: (lock: FileHandle) => void | Promise<void>) {
  const lock = await lockCurrentFile(path, stamp);
  try {
    if (!sameStamp(fstatSync(lock.fd, { bigint: true }), stamp) ||
        !sameStamp(lstatSync(path, { bigint: true, throwIfNoEntry: false }), stamp)) throw new TargetChanged(path);
    await publish(lock);
  } finally {
    await lock.close();
  }
}

async function publishReplacement(path: string, temp: string, expected: { digest: string; stamp?: FileStamp }, release: () => void) {
  let stamp = expected.stamp;
  if (!stamp || !await stampMatches(path, stamp)) {
    const current = await readStamped(path).catch(error => {
      if (isErrorCode(error, 'ENOENT')) throw new TargetChanged(path);
      throw error;
    });
    if (digest(current.bytes) !== expected.digest) throw new TargetChanged(path);
    stamp = current.stamp;
  }
  const original = stamp;
  const exchange = macFile?.exchange;
  if (!exchange) return withCurrentFile(path, original, () => renameSync(temp, path));
  const replacement = toStamp(lstatSync(temp, { bigint: true }));
  await withCurrentFile(temp, replacement, () => withCurrentFile(path, original, async lock => {
    exchange(temp, path);
    release();
    const observed = await lock.stat({ bigint: true });
    const displaced = lstatSync(temp, { bigint: true });
    if (sameInode(displaced, original) && observed.size === original.size && observed.mtimeNs === original.mtimeNs &&
        displaced.size === original.size && displaced.mtimeNs === original.mtimeNs) {
      unlinkSync(temp);
      return;
    }
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!current || !sameInode(current, replacement) || current.size !== replacement.size || current.mtimeNs !== replacement.mtimeNs) {
      throw new Error(`Several programs replaced this board at once. Another version is preserved at ${temp}.`);
    }
    exchange(temp, path);
    const restored = lstatSync(temp, { bigint: true });
    if (!sameInode(restored, replacement) || restored.size !== replacement.size || restored.mtimeNs !== replacement.mtimeNs) {
      throw new Error(`Another write arrived during recovery. Its contents are preserved at ${temp}.`);
    }
    unlinkSync(temp);
    throw new TargetChanged(path);
  }));
}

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

    if (destination.outside?.size) macFile?.storeDeletions(temp, destination.outside);
    if (expected.digest === null) {
      try {
        await link(temp, path);
      } catch (error) {
        if (isErrorCode(error, 'EEXIST')) throw new TargetChanged(path);
        throw error;
      }
    } else {
      await publishReplacement(path, temp, expected, () => { ownsTemp = false; });
      ownsTemp = false;
    }
    if (written.stamp) {
      const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      if (current && sameInode(current, written.stamp) && current.size === written.stamp.size &&
          current.mtimeNs === written.stamp.mtimeNs) written.stamp = toStamp(current);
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

function sameInode(left: BigIntStats | undefined, right: FileStamp) {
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
  const { bytes, stamp } = await readStamped(from);
  if (digest(bytes) !== expected) throw new TargetChanged(from);
  await withCurrentFile(from, stamp, () => moveCurrentFile(from, to, stamp));
}

function moveCurrentFile(from: string, to: string, original: FileStamp) {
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
  private savedGeneration: number | null = 0;
  private activityVersion = 0;
  private active = false;
  private loadKind: DocumentState['loadKind'] = 'initial';
  private diskIssue: DocumentState['diskIssue'] = null;
  private saveError: string | null = null;
  private failedDestination: Destination | null = null;
  private saving = false;
  private closed = false;
  private stopWatch?: () => void;
  private autosavePauses = 0;
  private autosaveQueued = false;
  private io: Promise<unknown> = Promise.resolve();

  private pendingTextEdit: string | null = null;
  private versions: BoardRevisions;

  constructor(
    initial: OpenFile | null,
    private readonly onChange: (document: BoardFile) => void,
    recovered?: Board,
    readonly recoveredHistory?: UntitledHistoryIdentity,
  ) {
    this.path = initial?.path ?? null;
    this.accepted = initial?.revision ?? null;
    this.versions = new BoardRevisions(initial?.revision);
    this.board = initial?.revision.board ?? recovered ?? emptyBoard();
    if (!initial && recovered) this.generation = 1;
  }

  get currentPath() { return this.path; }
  adoptRecoveredBoard(board: Board) {
    if (this.path !== null || !this.recoveredHistory || this.active || this.pendingTextEdit !== null || this.closed) return;
    const restored = parseBoard(JSON.stringify(board));
    if (serializeBoard(restored) === serializeBoard(this.board)) return;
    this.board = restored;
    this.generation++;
  }
  get retryDestination() { return this.failedDestination; }
  get dirty() { return this.generation !== this.savedGeneration; }
  get blocksCodexEdits() {
    return this.closed || this.active || this.pendingTextEdit !== null || !!this.diskIssue;
  }
  get deletions() { return this.versions.deletions; }
  setEditing(paths: Set<string>) { this.versions.editing = paths; }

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
    let timer: ReturnType<typeof setTimeout> | undefined;
    let watcher: FSWatcher | undefined;
    let checking = false;
    let pending = false;
    const schedule = () => {
      if (this.stopWatch !== stop) return;
      if (checking) { pending = true; return; }
      if (timer) return;
      timer = setTimeout(async () => {
        timer = undefined;
        checking = true;
        try {
          if (this.diskIssue || !await stampMatches(path, this.accepted?.stamp)) await this.observe(path);
        } finally {
          checking = false;
          if (pending) { pending = false; schedule(); }
        }
      }, WATCH_DEBOUNCE_MS);
    };
    const stop = () => {
      clearTimeout(timer);
      watcher?.close();
      unwatchFile(path, schedule);
    };
    this.stopWatch = stop;
    watchFile(path, { interval: STAT_INTERVAL_MS, persistent: false }, schedule);
    try {
      const name = basename(path).normalize('NFC');
      watcher = watch(dirname(path), (_event, filename) => {
        if (!filename || filename.normalize('NFC') === name) schedule();
      });
      watcher.on('error', () => { watcher?.close(); schedule(); });
    } catch {
      watcher = undefined;
    }
    schedule();
  }

  private stopWatching() {
    this.stopWatch?.();
    this.stopWatch = undefined;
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
    return !this.closed && this.autosavePauses === 0 && this.path !== null && (this.dirty || this.imageRewrite()) &&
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
  }

  applyEditorUpdate(update: EditorUpdate) {
    if (this.closed || update.token !== this.token || update.revision !== this.revision ||
        !Number.isSafeInteger(update.generation) || update.generation < this.generation ||
        !Number.isSafeInteger(update.activityVersion) || update.activityVersion < this.activityVersion ||
        typeof update.active !== 'boolean') return;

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

    this.active = update.active;
    this.activityVersion = update.activityVersion;
    if (board) {
      this.versions.edited(this.board, board);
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
    if (board || textEdit?.phase === 'finish') this.changed();
  }

  private acceptIncoming(incoming: Revision) {
    const accepted = this.accepted!;
    const peer = incoming.marker === revisionId(incoming.canonical);
    const base = this.versions.base(accepted, incoming);
    const policy = peer ? { ...laterWindow, prefer: 'ours' as const, editing: this.versions.protectedIds(incoming.outside ?? new Set()) }
      : { ...appOverFile, editing: this.versions.protectedIds(), deletions: incoming.marker ? undefined : this.deletions };
    const merged = mergeBoards(base, this.board, incoming.board, policy);
    this.versions.remember(accepted);
    if (!peer) this.versions.observed(incoming);
    this.accepted = incoming;
    this.revision++;
    if (!sameBoard(merged, this.board)) {
      this.versions.trackDeletions(this.board, merged, peer ? 'app' : 'file', incoming.outside);
      this.board = merged;
      this.loadKind = 'external';
      this.history?.record(merged, true);
    }
    this.savedGeneration = sameBoard(merged, incoming.board) && !needsRevision(incoming) ? this.generation : null;
    this.diskIssue = null;
    this.saveError = null;
    this.scheduleSave();
    this.changed();
  }

  observe(observedPath = this.path) {
    return this.serialize(async () => {
      if (!observedPath || observedPath !== this.path || this.closed) return;
      await this.reconcile();
      if (!this.stopWatch) this.startWatching();
    });
  }

  private async reconcile(): Promise<boolean> {
    const path = this.path;
    if (this.closed || !path || !this.accepted) return false;

    try {
      const read = await readBoardFile(path, this.accepted);
      if (this.closed) return false;
      const incoming = read.revision;
      if (incoming.digest === this.accepted.digest || incoming.canonical === this.accepted.canonical) {
        this.accepted = incoming;
        if (this.diskIssue) {
          this.diskIssue = null;
          this.scheduleSave();
          this.changed();
        }
      } else this.acceptIncoming(incoming);
      return true;
    } catch (error) {
      if (this.closed) return false;
      if (this.active || this.pendingTextEdit !== null) this.savedGeneration = null;
      this.diskIssue = {
        kind: 'unavailable',
        message: isErrorCode(error, 'ENOENT') ? 'The file is missing.' : errorMessage(error),
      };
      this.changed();
      return false;
    }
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
    if (!this.dirty && !this.imageRewrite()) {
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
      if (this.dirty && await this.write({ path, expected: { digest: this.accepted.digest, stamp: this.accepted.stamp } }, false) !== 'saved') {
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
      this.startWatching();
      this.history?.flush();
      this.failedDestination = null;
      this.saveError = null;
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
    if (!switchPath && canonical === this.accepted?.canonical && !needsRevision(this.accepted) && !this.imageRewrite(board)) {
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
      const restamp = !switchPath && this.accepted?.canonical === canonical && needsRevision(this.accepted);
      const marker = revisionId(canonical, restamp ? 'skill' : 'app');
      const outside = switchPath ? undefined : this.versions.outside;
      if (outside && this.accepted && needsRevision(this.accepted)) outside.add('@' + this.accepted.marker);
      const { digest, stamp, section } = await writeBoardFile({ ...destination, outside }, stampBoard(canonical, marker), ids, switchPath ? undefined : this.accepted ?? undefined, this.path);
      if (this.closed) return 'blocked';
      if (this.accepted && !switchPath) this.versions.remember(this.accepted);
      this.accepted = { digest, canonical, board, stamp, section, marker, outside };
      wroteDestination = true;
      this.savedGeneration = generation;
      this.diskIssue = null;
      if (switchPath) {
        this.path = destination.path;
        this.history?.bind(destination.path);
        this.versions = new BoardRevisions(this.accepted);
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
