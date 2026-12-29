import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { validateBoard } from '../shared/board';
import { isPaneId } from '../shared/ipc';
import type { Box } from '../shared/pane-layout';
import {
  checkedBounds, checkedUntitledHistory, checkedWorkspaceLayout, maxWorkspacePanes, pruneWorkspace, record,
  type UntitledHistoryIdentity, type WorkspaceDocument, type WorkspaceSession,
} from '../shared/workspace-session';
import { writePreference } from './write-preference';
import { BoardFile, errorMessage, preserveLegacyFile, readBoardFile, type OpenFile } from './board-file';
import { HistorySession } from './history-session';
import { migrateLegacyBoard } from '../shared/board-topology';
import { isSameFile } from './pane-documents';

const filename = 'last-workspace.json';
const maxBytes = 32 * 1024 * 1024;

export function isIsolatedV2Profile(profile: string, temporaryRoot = tmpdir()) {
  if (!profile) return false;
  try {
    const absolute = resolve(profile);
    const canonical = lstatSync(absolute, { throwIfNoEntry: false }) ? realpathSync(absolute)
      : join(realpathSync(dirname(absolute)), basename(absolute));
    const location = relative(realpathSync(temporaryRoot), canonical);
    return !!location && !isAbsolute(location) && location !== '..' && !location.startsWith('..' + sep);
  } catch { return false; }
}

export function readWorkspace(userData: string, keepDigest = false): { session?: WorkspaceSession; notices: string[]; digest?: string } {
  let fd: number | undefined;
  try {
    fd = openSync(join(userData, filename), constants.O_RDONLY | constants.O_NONBLOCK);
    const file = fstatSync(fd);
    const { size } = file;
    if (!file.isFile() || size > maxBytes) throw new Error('Invalid workspace file.');
    const bytes = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const count = readSync(fd, bytes, offset, size - offset, null);
      if (!count) throw new Error('Incomplete workspace.');
      offset += count;
    }
    const value = record(JSON.parse(bytes.toString('utf8')));
    const savedLayout = record(value?.layout);
    const layout = value?.version === 1 && checkedWorkspaceLayout(savedLayout);
    if (!layout || !Array.isArray(savedLayout?.panes) || !Array.isArray(value.documents)) throw new Error('Invalid workspace.');

    const documents = new Map<string, WorkspaceDocument>();
    const notices: string[] = [];
    if (!record(savedLayout.root) || layout.panes.length !== savedLayout.panes.length) {
      notices.push('Some saved pane layout information was invalid.');
    }
    for (const input of value.documents.slice(0, maxWorkspacePanes)) {
      const entry = record(input);
      if (!entry || !isPaneId(entry.id) || documents.has(entry.id)) continue;
      if ('path' in entry) {
        if (typeof entry.path === 'string' && entry.path.length <= 4096 && !entry.path.includes('\0') && isAbsolute(entry.path)) {
          documents.set(entry.id, { id: entry.id, path: entry.path, ...(entry.boardFormat === 2 && { boardFormat: 2 }) });
        }
      } else {
        try {
          if (entry.board !== undefined) validateBoard(entry.board);
          const history = entry.board && checkedUntitledHistory(entry.history, entry.id);
          documents.set(entry.id, { id: entry.id, board: entry.board, ...(history && { history }) });
        } catch { notices.push('An untitled whiteboard could not be recovered.'); }
      }
    }
    const available = pruneWorkspace(layout, layout.panes.filter(pane => documents.has(pane.document)));
    if (available?.panes.length !== layout.panes.length) notices.push('Some saved panes had invalid document information.');
    return {
      session: available && { version: 1, layout: available, documents: [...documents.values()], bounds: checkedBounds(value.bounds) },
      notices,
      ...(keepDigest && { digest: createHash('sha256').update(bytes).digest('hex') }),
    };
  } catch (error) {
    return { notices: fd === undefined && (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? [] : ['The last workspace could not be read.'] };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function saveWorkspace(userData: string, session: WorkspaceSession, expectedDigest?: string) {
  if (Buffer.byteLength(JSON.stringify(session)) > maxBytes) {
    throw new Error('The workspace is too large to restore. Save larger untitled boards as files before closing.');
  }
  if (expectedDigest && createHash('sha256').update(readFileSync(join(userData, filename))).digest('hex') !== expectedDigest) {
    throw new Error('The saved workspace changed after its migration backup was created.');
  }
  writePreference(userData, filename, session);
}

export async function reopenWorkspace(
  session: WorkspaceSession,
  openablePath: (path: string) => Promise<string>,
  publish: (source: BoardFile) => void,
  active?: {
    userData: string;
    digest?: string;
    open: (file: OpenFile) => Promise<BoardFile>;
    notice: (source: BoardFile, removed: ReturnType<typeof migrateLegacyBoard>['removedEdges'], backup?: string) => string;
  },
) {
  const { layout } = session;
  const sources = new Map<string, BoardFile>();
  const named: BoardFile[] = [];
  const notices: string[] = [];
  const used = new Set(layout.panes.map(pane => pane.document));
  if (!active && session.documents.some(document => used.has(document.id) && !('path' in document) &&
    document.board?.schemaVersion === 2)) {
    notices.push('The saved workspace contains an untitled version 2 whiteboard. Its recovery snapshot is preserved.');
    return { layout: undefined, sources, notices, preserveSnapshot: true, migrationDigest: undefined };
  }
  const historyDirectory = active && join(active.userData, 'history');
  const converting = session.documents.some(document => used.has(document.id) && !('path' in document) &&
    document.board?.schemaVersion === 1);
  let workspaceBackup: Awaited<ReturnType<typeof preserveLegacyFile>> | undefined;
  if (active && historyDirectory && converting) {
    if (!active.digest) throw new Error('The original workspace snapshot is unavailable.');
    workspaceBackup = await preserveLegacyFile(join(active.userData, filename), active.digest, historyDirectory, filename);
  }
  for (const document of session.documents) {
    if (!used.has(document.id)) continue;
    if (!('path' in document)) {
      try {
        const history = document.board && checkedUntitledHistory(document.history, document.id);
        if (!active || !historyDirectory) {
          sources.set(document.id, new BoardFile(null, publish, document.board, history));
          continue;
        }
        const board = document.board;
        if (!board || board.schemaVersion === 2) {
          sources.set(document.id, BoardFile.openActive(null, publish, board, history));
          continue;
        }
        if (!workspaceBackup) throw new Error('The original workspace snapshot is unavailable.');
        let legacy: UntitledHistoryIdentity | undefined;
        let restored = board;
        if (history) {
          const archive = new HistorySession(historyDirectory, null, board, history, [], undefined, true);
          try {
            const latest = archive.recoverBoard();
            if (latest.schemaVersion === 1) {
              restored = latest;
              legacy = history;
            }
          } catch {
            notices.push('An untitled whiteboard was recovered from its workspace snapshot.');
          } finally { archive.close(); }
        }
        const { board: converted, removedEdges } = migrateLegacyBoard(restored);
        const source = BoardFile.openActive(null, publish, converted);
        const journal = new HistorySession(historyDirectory, null, converted, undefined, [], legacy);
        try { journal.flush(); } catch (error) { journal.close(); throw error; }
        source.history = journal;
        sources.set(document.id, source);
        notices.push(active.notice(source, removedEdges, workspaceBackup.boardFile));
      } catch (error) {
        notices.push(`Couldn’t reopen an untitled whiteboard. ${errorMessage(error)}`);
      }
      continue;
    }
    try {
      const path = await openablePath(document.path);
      let source: BoardFile | undefined;
      for (const candidate of named) {
        if (await isSameFile(candidate.currentPath!, path)) { source = candidate; break; }
      }
      if (!source) {
        const raw = await readBoardFile(path);
        if (document.boardFormat === 2 && raw.revision.board.schemaVersion !== 2) {
          throw new Error('This workspace expected a version 2 whiteboard. The disk copy uses a different whiteboard format.');
        }
        source = active ? await active.open(raw) : new BoardFile(raw, publish);
        named.push(source);
      } else if (document.boardFormat === 2 && source.diskFormat !== 2) {
        throw new Error('This workspace expected a version 2 whiteboard. The disk copy uses a different whiteboard format.');
      }
      sources.set(document.id, source);
    } catch (error) {
      notices.push(`Couldn’t reopen “${basename(document.path)}”. ${errorMessage(error)}`);
    }
  }
  return { layout: pruneWorkspace(layout, layout.panes.filter(pane => sources.has(pane.document))), sources, notices,
    preserveSnapshot: false, migrationDigest: workspaceBackup?.digest };
}

export function clampWorkspaceBounds(bounds: Box, display: Box): Box {
  const w = Math.min(display.w, Math.max(580, bounds.w));
  const h = Math.min(display.h, bounds.h);
  return {
    x: Math.max(display.x, Math.min(bounds.x, display.x + display.w - w)),
    y: Math.max(display.y, Math.min(bounds.y, display.y + display.h - h)),
    w, h,
  };
}
