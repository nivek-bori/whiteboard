import type { HistorySession } from './history-session';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, lstatSync, readdirSync, unlinkSync, watch } from 'node:fs';
import type { BigIntStats, FSWatcher } from 'node:fs';
import { link, lstat, open, readFile, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { emptyBoard, parseBoard, serializeBoard } from '../shared/board';
import type { Board } from '../shared/board';
import type { DocumentState, EditorUpdate, ReloadResponse } from '../shared/ipc';
import type { UntitledHistoryIdentity } from '../shared/workspace-session';

export const WATCH_DEBOUNCE_MS = 100;

export type TargetExpectation = { digest: string } | { digest: null };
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

interface Revision {
  digest: string;
  canonical: string;
  board: Board;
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

function decode(bytes: Buffer): Revision {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const board = parseBoard(text);
  return { digest: digest(bytes), canonical: serializeBoard(board), board };
}

export async function readBoardFile(path: string): Promise<OpenFile> {
  const absolute = resolve(path);
  return { path: absolute, revision: decode(await readFile(absolute)) };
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

export async function replaceBoardFile(destination: Destination, bytes: Buffer): Promise<string> {
  const { path, expected } = destination;
  const temp = join(dirname(path), `.whiteboard-${randomUUID()}.tmp`);
  let ownsTemp = false;
  try {
    const handle = await open(temp, 'wx');
    ownsTemp = true;
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }

    if (expected.digest === null) {
      try {
        await link(temp, path);
      } catch (error) {
        if (isErrorCode(error, 'EEXIST')) throw new TargetChanged(path);
        throw error;
      }
    } else {
      const current = await captureDestination(path);
      if (current.expected.digest !== expected.digest) throw new TargetChanged(path);
      await rename(temp, path);
      ownsTemp = false;
    }
    return digest(bytes);
  } finally {
    if (ownsTemp) await unlink(temp).catch(() => {});
  }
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

  // Track active typing for conflict fencing; every accepted input is journaled.
  private pendingTextEdit: string | null = null;

  // Keep the pre-reload baseline until the editor acknowledges applying a live
  // reload. A local gesture and the notification can cross in transit.
  private pendingReload: { previous: Revision; fenced: boolean } | null = null;

  constructor(
    initial: OpenFile | null,
    private readonly onChange: (document: BoardFile) => void,
    recovered?: Board,
    readonly recoveredHistory?: UntitledHistoryIdentity,
  ) {
    this.path = initial?.path ?? null;
    this.accepted = initial?.revision ?? null;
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

  private canAutosave() {
    return !this.closed && this.autosavePauses === 0 && this.path !== null && this.dirty &&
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
    this.board = pending.previous.board;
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
    if (board && Number.isSafeInteger(response.generation) && response.generation >= this.generation) {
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
      ? this.pendingReload ?? { previous: this.accepted, fenced: false }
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
      const read = await readBoardFile(path);
      if (this.closed) return false;
      const incoming = read.revision;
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
    if (!this.dirty) {
      try { this.history?.flush(); } catch (error) { this.reportSaveError(error); return 'failed'; }
      this.saveError = null;
      this.changed();
      return 'saved';
    }
    return this.write({ path: this.path, expected: { digest: this.accepted.digest } }, false);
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
      if (this.dirty && await this.write({ path, expected: { digest: this.accepted.digest } }, false) !== 'saved') {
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
    if (!switchPath && canonical === this.accepted?.canonical) {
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
      const digest = await replaceBoardFile(destination, Buffer.from(canonical, 'utf8'));
      if (this.closed) return 'blocked';
      this.accepted = { digest, canonical, board };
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
