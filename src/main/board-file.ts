import type { HistorySession } from './history-session';
import { createHash, randomUUID } from 'node:crypto';
import { watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { link, open, readFile, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { emptyBoard, parseBoard, serializeBoard } from '../shared/board';
import type { Board } from '../shared/board';
import type { DocumentState, EditorUpdate, ReloadResponse } from '../shared/ipc';

export const AUTOSAVE_MS = 350;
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
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private autosavePauses = 0;
  private io: Promise<unknown> = Promise.resolve();

  // Keep the pre-reload baseline until the editor acknowledges applying a live
  // reload. A local gesture and the notification can cross in transit.
  private pendingReload: { previous: Revision; fenced: boolean } | null = null;

  constructor(
    initial: OpenFile | null,
    private readonly onChange: (document: BoardFile) => void,
  ) {
    this.path = initial?.path ?? null;
    this.accepted = initial?.revision ?? null;
    this.board = initial?.revision.board ?? emptyBoard();
  }

  get currentPath() { return this.path; }
  get retryDestination() { return this.failedDestination; }
  get dirty() { return this.generation !== this.savedGeneration; }
  get blocksCodexEdits() { return this.closed || this.active || !!this.pendingReload || !!this.diskIssue; }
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
    this.closed = true;
    clearTimeout(this.saveTimer);
    this.stopWatching();
    this.history?.close();
  }

  async prepareDestination(path: string) {
    return this.serialize(() => captureDestination(path));
  }

  pauseAutosave() {
    this.autosavePauses += 1;
    clearTimeout(this.saveTimer);
    return () => {
      this.autosavePauses -= 1;
      if (this.autosavePauses === 0) this.scheduleSave();
    };
  }

  private scheduleSave(delay = AUTOSAVE_MS) {
    clearTimeout(this.saveTimer);
    if (this.closed || this.autosavePauses > 0 || !this.path || !this.dirty || this.diskIssue || this.saveError || this.history?.error) return;
    this.saveTimer = setTimeout(() => { void this.save(true); }, delay);
  }

  private localConflict() {
    this.diskIssue = {
      kind: 'conflict',
      message: 'This file changed on disk while you were editing.',
    };
    clearTimeout(this.saveTimer);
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

    const board = update.board === undefined ? undefined : parseBoard(JSON.stringify(update.board));
    if (board === undefined && update.generation !== this.generation) return;
    if (update.revision < this.revision && (update.active || update.generation > this.generation ||
        update.activityVersion > this.activityVersion)) {
      this.fenceReload();
    }

    this.active = update.active;
    this.activityVersion = update.activityVersion;
    if (board && update.generation > this.generation) {
      if (this.pendingReload && !this.pendingReload.fenced && update.revision === this.revision) {
        this.history?.record(this.board, true);
        this.pendingReload = null;
      }
      this.history?.record(board, false);
      this.board = board;
      this.generation = update.generation;
      this.scheduleSave();
      this.changed();
    } else if (this.hasConflict) {
      this.changed();
    }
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
      this.history?.record(board, false);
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
    if (loadKind === 'use-disk') this.history?.record(revision.board, true);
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
      } else if (this.dirty || this.active || this.hasConflict) {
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
      clearTimeout(this.saveTimer);
      this.changed();
      return false;
    }
  }

  useDisk() {
    return this.serialize(() => this.reconcile(true));
  }

  reportSaveError(error: unknown) {
    clearTimeout(this.saveTimer);
    this.saveError = errorMessage(error);
    this.changed();
  }

  retry() {
    if (this.failedDestination) return this.saveTo(this.failedDestination);
    return this.save();
  }

  save(automatic = false): Promise<WriteResult> {
    clearTimeout(this.saveTimer);
    return this.serialize(async () => {
      if (this.closed || !this.path || !this.accepted) return 'blocked';
      if (automatic && this.autosavePauses > 0) return 'blocked';
      const canSave = await this.reconcile();
      if (!canSave || (automatic && this.autosavePauses > 0)) return 'blocked';
      if (!this.dirty) {
        try { this.history?.flush(); } catch (error) { this.reportSaveError(error); return 'failed'; }
        this.saveError = null;
        this.changed();
        return 'saved';
      }
      return this.write({ path: this.path, expected: { digest: this.accepted.digest } }, false);
    });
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

  private async write(destination: Destination, switchPath: boolean): Promise<WriteResult> {
    const generation = this.generation;
    const board = this.board;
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
      this.savedGeneration = generation;
      this.diskIssue = null;
      if (switchPath) {
        this.path = destination.path;
        this.history?.bind(destination.path);
        this.pendingReload = null;
        this.startWatching();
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
      this.failedDestination = switchPath ? destination : null;
      this.reportSaveError(error);
      return 'failed';
    } finally {
      this.saving = false;
      this.changed();
      if (this.generation > generation && !this.saveError && !this.diskIssue) this.scheduleSave(0);
    }
  }
}
