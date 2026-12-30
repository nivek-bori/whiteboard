import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { validateBoard } from '../shared/board';
import { isPaneId } from '../shared/ipc';
import type { Box } from '../shared/pane-layout';
import {
  checkedBounds, checkedUntitledHistory, checkedWorkspaceLayout, maxWorkspacePanes, pruneWorkspace, record,
  type WorkspaceDocument, type WorkspaceSession,
} from '../shared/workspace-session';
import { writePreference } from './write-preference';
import { BoardFile, errorMessage, readBoardFile } from './board-file';
import { isSameFile } from './pane-documents';

const filename = 'last-workspace.json';
const maxBytes = 32 * 1024 * 1024;

export function readWorkspaces(userData: string): { sessions: WorkspaceSession[]; notices: string[] } {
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
    const entries = value?.version === 2 && Array.isArray(value.windows) ? value.windows : [value];
    const sessions: WorkspaceSession[] = [];
    const notices: string[] = [];
    for (const entry of entries) {
      try {
        const decoded = decodeWorkspace(entry);
        if (decoded.session) sessions.push(decoded.session);
        notices.push(...decoded.notices);
      } catch { notices.push('A saved workspace could not be read.'); }
    }
    return { sessions, notices };
  } catch (error) {
    return { sessions: [], notices: fd === undefined && (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? [] : ['The last workspace could not be read.'] };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function readWorkspace(userData: string): { session?: WorkspaceSession; notices: string[] } {
  const { sessions, notices } = readWorkspaces(userData);
  return { session: sessions[0], notices };
}

function decodeWorkspace(input: unknown): ReturnType<typeof readWorkspace> {
  const value = record(input);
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
        documents.set(entry.id, { id: entry.id, path: entry.path });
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
  };
}

export function saveWorkspaces(userData: string, sessions: WorkspaceSession[]) {
  const value = sessions.length === 1 ? sessions[0] : { version: 2, windows: sessions };
  if (Buffer.byteLength(JSON.stringify(value)) > maxBytes) {
    throw new Error('The workspaces are too large to restore. Save larger untitled boards as files before closing.');
  }
  writePreference(userData, filename, value);
}

export function saveWorkspace(userData: string, session: WorkspaceSession) {
  if (Buffer.byteLength(JSON.stringify(session)) > maxBytes) {
    throw new Error('The workspace is too large to restore. Save larger untitled boards as files before closing.');
  }
  writePreference(userData, filename, session);
}

export async function reopenWorkspace(
  session: WorkspaceSession,
  openablePath: (path: string) => Promise<string>,
  publish: (source: BoardFile) => void,
  findOpen?: (path: string) => Promise<BoardFile | undefined>,
) {
  const { layout } = session;
  const sources = new Map<string, BoardFile>();
  const named: BoardFile[] = [];
  const notices: string[] = [];
  const used = new Set(layout.panes.map(pane => pane.document));
  for (const document of session.documents) {
    if (!used.has(document.id)) continue;
    if (!('path' in document)) {
      const history = document.board && checkedUntitledHistory(document.history, document.id);
      sources.set(document.id, new BoardFile(null, publish, document.board, history));
      continue;
    }
    try {
      const path = await openablePath(document.path);
      let source = await findOpen?.(path);
      for (const candidate of named) {
        if (await isSameFile(candidate.currentPath!, path)) { source = candidate; break; }
      }
      if (!source) {
        source = new BoardFile(await readBoardFile(path), publish);
        named.push(source);
      }
      sources.set(document.id, source);
    } catch (error) {
      notices.push(`Couldn’t reopen “${basename(document.path)}”. ${errorMessage(error)}`);
    }
  }
  return { layout: pruneWorkspace(layout, layout.panes.filter(pane => sources.has(pane.document))), sources, notices };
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
