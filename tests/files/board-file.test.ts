import { chmod, link, lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { constants, renameSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardFile, captureDestination, readBoardFile, replaceBoardFile, TargetChanged } from '../../src/main/board-file';
import { HistorySession } from '../../src/main/history-session';
import { BoardHistory } from '../../src/main/board-history';
import { parseBoard, parseBoardFile, serializeBoard } from '../../src/shared/board';
import * as imageStore from '../../src/main/image-store';
import { addImage, putBytes, readImage, useImageFolder } from '../../src/main/image-store';
import { jpegHeader, png } from '../fixtures/image-bytes';
import type { Board } from '../../src/shared/board';
import type { EditorUpdate } from '../../src/shared/ipc';

const clone = vi.hoisted(() => ({ fail: false, before: undefined as undefined | (() => Promise<void>) }));
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFile: ((file: string, args: string[], options: object, callback: (error: Error | null) => void) => {
      if (file !== '/bin/cp') return actual.execFile(file, args, options, callback);
      if (clone.fail) { callback(new Error('clone failed')); return; }
      void (clone.before?.() ?? Promise.resolve()).then(() => actual.execFile(file, args, options, callback));
    }) as typeof actual.execFile,
  };
});

function board(text: string): Board {
  return parseBoard(JSON.stringify({
    schemaVersion: 1,
    boxes: { claim: { x: 20, y: 40, text } },
    arrows: {},
  }));
}

function bytes(text: string) {
  return serializeBoard(board(text));
}

describe('board file lifecycle', () => {
  let directory: string;
  let original: string;
  let documents: BoardFile[];

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'whiteboard-files-'));
    original = join(directory, 'original.whiteboard');
    await writeFile(original, bytes('Initial'));
    documents = [];
  });

  afterEach(async () => {
    for (const document of documents) document.close();
    await rm(directory, { recursive: true, force: true });
  });

  async function openDocument(path: string | null = original, onChange = (_source: BoardFile) => {}) {
    const source = new BoardFile(path === null ? null : await readBoardFile(path), onChange);
    documents.push(source);
    return source;
  }

  function edit(source: BoardFile, text: string, active = false, textEdit?: EditorUpdate['textEdit']) {
    const { token, revision, generation, activityVersion } = source.snapshot();
    source.applyEditorUpdate({
      token, revision, generation: generation + 1, activityVersion, active, board: board(text), textEdit,
    });
  }

  async function replaceExternally(path: string, value: string) {
    const temporary = join(directory, 'external.tmp');
    await writeFile(temporary, value);
    await rename(temporary, path);
  }

  it('journals each live input and finishes without a duplicate frame when the renderer reloads', async () => {
    const source = await openDocument();
    const history = new HistorySession(join(directory, 'history'), original, source.snapshot().board);
    source.history = history;
    const textEdit = { id: 'active-text', phase: 'update' as const };
    edit(source, 'First preview', true, textEdit);
    edit(source, 'Latest typing', true, textEdit);
    const { generation, activityVersion } = source.snapshot();
    expect(source.blocksCodexEdits).toBe(true);
    source.detachEditor();
    source.detachEditor();

    expect(source.blocksCodexEdits).toBe(false);
    expect(source.snapshot()).toMatchObject({ generation, activityVersion, board: board('Latest typing') });
    expect(history.prepare('undo')).toEqual(board('First preview'));
    expect(await source.save()).toBe('saved');
    expect(await readFile(original, 'utf8')).toBe(bytes('Latest typing'));
  });

  it('catches an external save between the original read and watcher attachment', async () => {
    const source = await openDocument();
    await replaceExternally(original, bytes('During open'));
    source.startWatching();
    await vi.waitFor(() => expect(source.snapshot().board).toEqual(board('During open')), { timeout: 2000 });
  });

  it('survives a replaced parent directory without needing a focus event', async () => {
    const folder = join(directory, 'folder');
    const path = join(folder, 'board.whiteboard');
    await mkdir(folder);
    await writeFile(path, bytes('Initial'));
    const source = await openDocument(path);
    source.startWatching();
    await rename(folder, join(directory, 'old'));
    await mkdir(folder);
    await writeFile(path, bytes('Initial'));
    await source.observe();
    await writeFile(path, bytes('New directory'));
    await vi.waitFor(() => expect(source.snapshot().board).toEqual(board('New directory')), { timeout: 3000 });
  });

  it('publishes one of two simultaneous saves from the same disk revision', async () => {
    const destination = await captureDestination(original);
    const writes = ['Left', 'Right'].map(text => replaceBoardFile(destination, Buffer.from(bytes(text))));
    const results = await Promise.allSettled(writes);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')?.reason).toBeInstanceOf(TargetChanged);
    expect([bytes('Left'), bytes('Right')]).toContain(await readFile(original, 'utf8'));
    expect(await readdir(directory)).toEqual(['original.whiteboard']);
  });

  it.runIf(process.platform === 'darwin')('continues autosaving after a short-lived file lock', async () => {
    const source = await openDocument();
    const lock = await open(original, constants.O_RDONLY | constants.O_NONBLOCK | 0x20);
    edit(source, 'During a brief lock');
    await new Promise(resolve => setTimeout(resolve, 75));
    await lock.close();
    await vi.waitFor(() => expect(source.dirty).toBe(false));
    expect(await readFile(original, 'utf8')).toBe(bytes('During a brief lock'));
    edit(source, 'After the lock');
    await source.observe();
    expect(source.snapshot().saveError).toBeNull();
    expect(await readFile(original, 'utf8')).toBe(bytes('After the lock'));
  });

  it.runIf(process.platform === 'darwin')('leaves a locked file untouched with a retryable error instead of an autosave loop', async () => {
    const source = await openDocument();
    const lock = await open(original, constants.O_RDONLY | constants.O_NONBLOCK | 0x20);
    try {
      edit(source, 'Waiting for lock');
      await vi.waitFor(() => expect(source.snapshot().saveError).toMatch(/using this file/));
      expect(source.dirty).toBe(true);
      expect(await readFile(original, 'utf8')).toBe(bytes('Initial'));
    } finally {
      await lock.close();
    }
    expect(await source.retry()).toBe('saved');
    expect(await readFile(original, 'utf8')).toBe(bytes('Waiting for lock'));
  });

  it('publishes only the latest version if the file changes while images are decoding', async () => {
    const seen: string[] = [];
    const source = await openDocument(original, file => seen.push(file.snapshot().board.boxes.claim.text));
    await replaceExternally(original, bytes('Out of date'));
    const decode = vi.spyOn(imageStore, 'decodeImages').mockImplementationOnce(async () => {
      await replaceExternally(original, bytes('Latest save'));
      return new Map();
    });
    try {
      await source.observe();
      expect(seen).toEqual(['Latest save']);
      expect(source.snapshot().revision).toBe(1);
    } finally {
      decode.mockRestore();
    }
  });

  it('watches successive rename replacements without writing a normalized copy', async () => {
    const source = await openDocument();
    source.startWatching();
    for (const [index, text] of ['First change', 'Second change'].entries()) {
      const external = JSON.stringify(board(text));
      await replaceExternally(original, external);
      await vi.waitFor(() => {
        const state = source.snapshot();
        expect(state.revision).toBe(index + 1);
        expect(state.board.boxes.claim.text).toBe(text);
        source.acknowledgeReload({ ...state, active: false, accepted: true });
      }, { timeout: 3000 });
      expect(source.dirty).toBe(false);
      expect(await readFile(original, 'utf8')).toBe(external);
    }
  });

  it('preserves 1000 live character inputs across close and supports redo after another reopen', async () => {
    const journal = join(directory, 'history');
    const source = await openDocument();
    source.history = new HistorySession(journal, original, source.snapshot().board);
    const resume = source.pauseAutosave();
    const marker = { id: 'typing', phase: 'update' as const };
    for (let i = 1; i <= 1000; i++) edit(source, 'Initial' + 'x'.repeat(i), true, marker);
    resume();
    expect(await source.save()).toBe('saved');
    source.close();

    const restored = await openDocument();
    restored.history = new HistorySession(journal, original, restored.snapshot().board);
    restored.history.flush();
    for (let i = 999; i >= 0; i--) {
      const target = restored.history.prepare('undo')!;
      expect(target.boxes.claim.text).toBe('Initial' + 'x'.repeat(i));
      edit(restored, target.boxes.claim.text);
    }
    expect(restored.history.prepare('undo')).toBeUndefined();
    expect(await restored.save()).toBe('saved');
    restored.close();

    const again = await openDocument();
    again.history = new HistorySession(journal, original, again.snapshot().board);
    expect(again.history.prepare('redo')?.boxes.claim.text).toBe('Initialx');
  });

  it('does not report a successful first Save until its history binding succeeds', async () => {
    const source = await openDocument(null);
    const journal = join(directory, 'history');
    source.history = new HistorySession(journal, null, source.snapshot().board);
    edit(source, 'First input', true, { id: 'typing', phase: 'update' });
    edit(source, 'Second input', true, { id: 'typing', phase: 'update' });
    const destination = join(directory, 'First save.whiteboard');
    const failure = vi.spyOn(BoardHistory.prototype, 'bind').mockImplementation(() => { throw new Error('Disk history busy'); });
    try {
      expect(await source.saveTo(await captureDestination(destination))).toBe('failed');
      expect(source.currentPath).toBe(destination);
      expect(source.retryDestination).toBeNull();
      expect(await readFile(destination, 'utf8')).toBe(bytes('Second input'));
      expect(source.history.error).toContain('Disk history busy');
    } finally { failure.mockRestore(); }
    expect(await source.save()).toBe('saved');
    expect(source.history.error).toBeNull();
    source.close();
    const reopened = await openDocument(destination);
    reopened.history = new HistorySession(journal, destination, reopened.snapshot().board);
    expect(reopened.history.prepare('undo')).toEqual(board('First input'));
  });

  it('renames a dirty board, preserving version identity, redo, and live reload at the new path', async () => {
    const source = await openDocument();
    const historyPath = join(directory, 'history');
    source.history = new HistorySession(historyPath, original, source.snapshot().board);
    edit(source, 'Saved before the rename');
    source.history.flush().named('Named before rename');
    expect(await source.save()).toBe('saved');
    const versions = source.history.flush().list();
    const initial = source.history.prepare('undo');
    expect(initial).toBeTruthy();
    edit(source, 'Initial');
    const token = source.token;
    const destination = join(directory, 'Renamed whiteboard.whiteboard');

    await source.renameTo('  Renamed whiteboard.whiteboard  ');
    expect(source.currentPath).toBe(destination);
    expect(source.snapshot()).toMatchObject({ token, filename: 'Renamed whiteboard.whiteboard', dirty: false });
    expect(await readFile(destination, 'utf8')).toBe(bytes('Initial'));
    await expect(readFile(original)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(source.history.flush().list()).toEqual(versions);
    expect(source.history.prepare('redo')?.boxes.claim.text).toBe('Saved before the rename');
    source.history.cancelPlan();

    const reopened = await openDocument(destination);
    reopened.history = new HistorySession(historyPath, destination, reopened.snapshot().board);
    expect(reopened.history.flush().list()).toEqual(versions);
    expect(reopened.history.prepare('redo')?.boxes.claim.text).toBe('Saved before the rename');
    reopened.close();
    await replaceExternally(destination, bytes('External edit after rename'));
    await vi.waitFor(() => expect(source.snapshot().board.boxes.claim.text).toBe('External edit after rename'));

    await writeFile(original, bytes('A different board'));
    const reused = await openDocument(original);
    reused.history = new HistorySession(historyPath, original, reused.snapshot().board);
    expect(reused.history.flush().list().map(version => version.name)).toEqual(['Initial version']);
  });

  it('does not move a board to a taken or invalid filename or abandon a local edit in conflict', async () => {
    const source = await openDocument();
    const taken = join(directory, 'taken.whiteboard');
    await writeFile(taken, bytes('Keep existing destination'));
    const resume = source.pauseAutosave();
    edit(source, 'Local changes');
    await expect(source.renameTo('taken')).rejects.toThrow(/already exists/);
    for (const invalid of ['', '.whiteboard', '../escape', 'folder\\escape', 'Invalid:Name']) {
      await expect(source.renameTo(invalid)).rejects.toThrow(/Enter a whiteboard name/);
    }
    expect(await readFile(taken, 'utf8')).toBe(bytes('Keep existing destination'));
    expect(await readFile(original, 'utf8')).toBe(bytes('Initial'));
    await replaceExternally(original, bytes('External changes'));
    await expect(source.renameTo('other')).rejects.toThrow(/resolve the file issue/);
    expect(source.currentPath).toBe(original);
    expect(source.snapshot()).toMatchObject({ dirty: true, diskIssue: { kind: 'conflict' } });
    expect(await readFile(original, 'utf8')).toBe(bytes('External changes'));
    await expect(readFile(join(directory, 'other.whiteboard'))).rejects.toMatchObject({ code: 'ENOENT' });
    resume();
  });

  it('changes the on-disk capitalization without treating a distinct hard link as an alias', async () => {
    const source = await openDocument();
    const destination = join(directory, 'Original.whiteboard');
    const before = await lstat(original);
    const caseSensitive = !await lstat(destination).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (caseSensitive) {
      await link(original, destination);
      await expect(source.renameTo('Original')).rejects.toThrow(/already exists/);
      expect(await readdir(directory)).toEqual(expect.arrayContaining(['original.whiteboard', 'Original.whiteboard']));
      await unlink(destination);
    }

    await source.renameTo('Original');
    expect(await readdir(directory)).toEqual(['Original.whiteboard']);
    expect((await lstat(destination)).ino).toBe(before.ino);
    expect(await readFile(destination, 'utf8')).toBe(bytes('Initial'));
    expect(source.currentPath).toBe(destination);
    expect(source.snapshot().filename).toBe('Original.whiteboard');
  });

  it.each([
    ['partial JSON', '{"schemaVersion":', /line 1, column/],
    ['unsupported version', '{"schemaVersion":2,"boxes":{},"arrows":{}}', /unsupported version/],
    ['dangling endpoint', '{"schemaVersion":1,"boxes":{"a":{"x":0,"y":0,"text":"A"}},"arrows":{"edge":{"from":"a","to":"b"}}}', /arrows\.edge\.to/],
    ['duplicate key', '{"schemaVersion":1,"boxes":{},"arrows":{},"arrows":{}}', /duplicate key/],
  ])('holds the last good model during %s and recovers', async (_name, invalid, message) => {
    const source = await openDocument();
    await writeFile(original, invalid);
    await source.observe();
    expect(source.snapshot().diskIssue?.kind).toBe('unavailable');
    expect(source.snapshot().diskIssue?.message).toMatch(message);
    expect(source.snapshot().board.boxes.claim.text).toBe('Initial');
    expect(await source.save()).toBe('blocked');
    expect(await readFile(original, 'utf8')).toBe(invalid);

    await replaceExternally(original, bytes('Repaired'));
    await source.observe();
    expect(source.snapshot().diskIssue).toBeNull();
    expect(source.snapshot().board.boxes.claim.text).toBe('Repaired');
  });

  it('accepts formatting-only revisions during a draft without resetting the graph', async () => {
    const source = await openDocument();
    const start = source.snapshot();
    source.applyEditorUpdate({ ...start, active: true, activityVersion: 1, board: undefined });
    edit(source, 'Committed edit', true);

    await replaceExternally(original, JSON.stringify(start.board));
    await source.observe();
    expect(source.snapshot().revision).toBe(start.revision);
    expect(source.snapshot().diskIssue).toBeNull();
    expect(source.snapshot().board.boxes.claim.text).toBe('Committed edit');

    expect(await source.save()).toBe('saved');
    expect(await readFile(original, 'utf8')).toBe(bytes('Committed edit'));
  });

  it('keeps a draft during a semantic conflict and writes only its finalized copy', async () => {
    const source = await openDocument();
    const start = source.snapshot();
    source.applyEditorUpdate({ ...start, active: true, activityVersion: 1, board: undefined });
    await replaceExternally(original, bytes('External'));
    await source.observe();
    expect(source.hasConflict).toBe(true);
    expect(source.snapshot().board.boxes.claim.text).toBe('Initial');
    expect(await source.save()).toBe('blocked');

    edit(source, 'Finalized local draft');
    const copy = join(directory, 'copy.whiteboard');
    expect(await source.saveTo(await source.prepareDestination(copy))).toBe('saved');
    expect(source.currentPath).toBe(copy);
    expect(source.snapshot().diskIssue).toBeNull();
    expect(await readFile(copy, 'utf8')).toBe(bytes('Finalized local draft'));
    expect(await readFile(original, 'utf8')).toBe(bytes('External'));
  });

  it('preserves an edit whose activity and commit cross a live reload notification', async () => {
    const source = await openDocument();
    const old = source.snapshot();
    await replaceExternally(original, bytes('External'));
    await source.observe();
    const offered = source.snapshot();
    expect(offered.revision).toBe(old.revision + 1);

    source.applyEditorUpdate({ ...old, active: true, activityVersion: 1, board: undefined });
    source.applyEditorUpdate({ ...old, generation: 1, active: true, activityVersion: 1, board: board('Late edit') });
    source.acknowledgeReload({
      ...offered, generation: 1, active: true, activityVersion: 1, board: board('Late edit'), accepted: false,
    });

    expect(source.hasConflict).toBe(true);
    expect(source.snapshot().board.boxes.claim.text).toBe('Late edit');
    expect(await source.save()).toBe('blocked');
    expect(await readFile(original, 'utf8')).toBe(bytes('External'));
  });

  it('keeps a conflict through a partial replacement and never closes an overwritten preview as clean', async () => {
    const source = await openDocument();
    edit(source, 'Autosaved preview', true);
    await source.observe();
    expect(source.dirty).toBe(false);
    await replaceExternally(original, bytes('First change'));
    await source.observe();
    source.applyEditorUpdate({ ...source.snapshot(), active: false, activityVersion: 2, board: undefined });
    await writeFile(original, '{');
    await source.observe();
    expect(source.snapshot().diskIssue?.kind).toBe('unavailable');
    await writeFile(original, bytes('Complete change'));
    await source.observe();
    expect(source.snapshot()).toMatchObject({ dirty: true, diskIssue: { kind: 'conflict' }, board: board('Autosaved preview') });
    expect(await source.save()).toBe('blocked');
    expect(await readFile(original, 'utf8')).toBe(bytes('Complete change'));
  });

  it('keeps edits made after the use-disk confirmation opened', async () => {
    const source = await openDocument();
    const resume = source.pauseAutosave();
    edit(source, 'Local change');
    await replaceExternally(original, bytes('Other window'));
    await source.observe();
    const confirmed = source.snapshot();
    edit(source, 'Newer local change');
    expect(await source.useDisk(confirmed)).toBe(false);
    expect(source.hasConflict).toBe(true);
    expect(source.snapshot().board).toEqual(board('Newer local change'));
    resume();
  });

  it('uses the latest validated disk revision only when explicitly requested', async () => {
    const source = await openDocument();
    edit(source, 'Local changes', true);
    await replaceExternally(original, bytes('First external'));
    await source.observe();
    expect(source.hasConflict).toBe(true);

    await replaceExternally(original, '{"schemaVersion":');
    expect(await source.useDisk()).toBe(false);
    expect(source.snapshot().board.boxes.claim.text).toBe('Local changes');

    await replaceExternally(original, bytes('Latest external'));
    expect(await source.useDisk()).toBe(true);
    expect(source.snapshot().loadKind).toBe('use-disk');
    expect(source.snapshot().board.boxes.claim.text).toBe('Latest external');
    expect(source.dirty).toBe(false);
  });

  it('rejects late work for a closed document and stale committed generations', async () => {
    const previous = await openDocument();
    const earlier = previous.snapshot();
    await replaceExternally(original, bytes('Updated first document'));
    const pending = previous.observe();
    previous.close();

    const other = join(directory, 'other.whiteboard');
    await writeFile(other, bytes('Second document'));
    const current = await openDocument(other);
    current.applyEditorUpdate({ ...earlier, generation: 1, active: false, board: board('Stale') });
    edit(current, 'Current local edit');
    const newest = current.snapshot();
    current.applyEditorUpdate({ ...newest, generation: 0, active: false, board: board('Old generation') });

    await pending;
    expect(previous.snapshot().board.boxes.claim.text).toBe('Initial');
    expect(current.snapshot().board.boxes.claim.text).toBe('Current local edit');
  });

  it('retains local changes and the old path when Save As fails', async () => {
    const source = await openDocument();
    const resume = source.pauseAutosave();
    edit(source, 'Keep this');
    const failed = await source.prepareDestination(join(directory, 'missing', 'copy.whiteboard'));
    expect(await source.saveTo(failed)).toBe('failed');
    expect(source.currentPath).toBe(original);
    expect(source.snapshot().board.boxes.claim.text).toBe('Keep this');
    expect(source.snapshot().saveError).toMatch(/ENOENT/);
    expect(source.retryDestination).toEqual(failed);
    expect(source.dirty).toBe(true);
    expect(await readFile(original, 'utf8')).toBe(bytes('Initial'));
    resume();
  });

  it('never clobbers a competing first save and removes only its own temporary file', async () => {
    const source = await openDocument(null);
    edit(source, 'My unsaved file');
    const path = join(directory, 'first.whiteboard');
    const chosen = await source.prepareDestination(path);
    const unrelated = join(directory, '.whiteboard-unrelated.tmp');
    await writeFile(unrelated, 'leave this');
    await writeFile(path, bytes('Competing writer'));

    expect(await source.saveTo(chosen)).toBe('destination-changed');
    expect(await readFile(path, 'utf8')).toBe(bytes('Competing writer'));
    expect(source.currentPath).toBeNull();
    expect(source.dirty).toBe(true);
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual(['.whiteboard-unrelated.tmp']);
  });

  it('checks the chosen digest immediately before publication', async () => {
    const expected = await captureDestination(original);
    await replaceExternally(original, bytes('Competitive replacement'));
    await expect(replaceBoardFile(expected, Buffer.from(bytes('Stale write')))).rejects.toBeInstanceOf(TargetChanged);
    expect(await readFile(original, 'utf8')).toBe(bytes('Competitive replacement'));
  });

  it('keeps the last good snapshot when the file disappears, then handles recreation', async () => {
    const source = await openDocument();
    edit(source, 'Local');
    await unlink(original);
    await source.observe();
    expect(source.snapshot().diskIssue).toEqual({ kind: 'unavailable', message: 'The file is missing.' });
    expect(await source.save()).toBe('blocked');
    await expect(readFile(original)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(source.snapshot().board.boxes.claim.text).toBe('Local');

    await writeFile(original, bytes('Recreated'));
    await source.observe();
    expect(source.hasConflict).toBe(true);
    expect(source.snapshot().board.boxes.claim.text).toBe('Local');
  });

  it('coalesces in-flight updates, keeping the newest generation dirty until its own write', async () => {
    let writing = false;
    const generations: number[] = [];
    const settled: Array<[number, boolean]> = [];
    const source = await openDocument(original, (current) => {
      const { saving, generation, dirty } = current.snapshot();
      if (saving === writing) return;
      writing = saving;
      if (!saving) {
        settled.push([generation, dirty]);
      } else {
        generations.push(generation);
        if (generation === 1) {
          edit(current, 'Second generation');
          edit(current, 'Third generation');
          edit(current, 'Final generation');
        }
      }
    });
    edit(source, 'First generation');
    await source.observe();
    await vi.waitFor(async () => {
      expect(source.dirty).toBe(false);
      expect(await readFile(original, 'utf8')).toBe(bytes('Final generation'));
    });
    expect(generations).toEqual([1, 4]);
    expect(settled).toEqual([[4, true], [4, false]]);
  });

  it('preserves an external replacement during an autosave with newer typing queued', async () => {
    let replaced = false;
    const marker = { id: 'typing', phase: 'update' } as const;
    const source = await openDocument(original, (current) => {
      if (replaced || !current.snapshot().saving) return;
      replaced = true;
      edit(current, 'Newest text', true, marker);
      const temporary = join(directory, 'external.tmp');
      writeFileSync(temporary, bytes('External replacement'));
      renameSync(temporary, original);
    });
    edit(source, 'First text', true, marker);
    await source.observe();
    expect(source.hasConflict).toBe(true);
    expect(source.dirty).toBe(true);
    expect(source.snapshot().board.boxes.claim.text).toBe('Newest text');
    expect(await readFile(original, 'utf8')).toBe(bytes('External replacement'));
  });

  it('keeps autosaved text in conflict if the renderer is idle before its finish marker', async () => {
    const source = await openDocument();
    edit(source, 'Saved preview', true, { id: 'typing', phase: 'update' });
    await source.observe();
    expect(source.dirty).toBe(false);
    const state = source.snapshot();
    source.applyEditorUpdate({ ...state, active: false, activityVersion: state.activityVersion + 1, board: undefined });
    await replaceExternally(original, bytes('External replacement'));
    await source.observe();
    expect(source.hasConflict).toBe(true);
    expect(source.snapshot().board.boxes.claim.text).toBe('Saved preview');
  });

  it('pauses queued writes during leave confirmation and resumes after both pauses release', async () => {
    const source = await openDocument();
    edit(source, 'Queued before pause');
    const resume = source.pauseAutosave();
    const resumeOther = source.pauseAutosave();
    edit(source, 'Pending decision', true, { id: 'typing', phase: 'update' });
    await source.observe();
    expect(source.dirty).toBe(true);
    expect(await readFile(original, 'utf8')).toBe(bytes('Initial'));

    resume();
    await source.observe();
    expect(source.dirty).toBe(true);
    resumeOther();
    await source.observe();
    expect(source.dirty).toBe(false);
    expect(await readFile(original, 'utf8')).toBe(bytes('Pending decision'));
  });

  it('allows an in-flight save to settle but holds newer text through a pause', async () => {
    let resume: (() => void) | undefined;
    const marker = { id: 'typing', phase: 'update' } as const;
    const source = await openDocument(original, (current) => {
      if (resume || !current.snapshot().saving) return;
      resume = current.pauseAutosave();
      edit(current, 'Queued text', true, marker);
    });
    edit(source, 'In-flight text', true, marker);
    await source.observe();
    expect(source.dirty).toBe(true);
    expect(await readFile(original, 'utf8')).toBe(bytes('In-flight text'));
    expect(await source.save()).toBe('saved');
    expect(source.dirty).toBe(false);
    expect(await readFile(original, 'utf8')).toBe(bytes('Queued text'));
    resume!();
  });
});

describe('board file subwindows', () => {
  let directory: string;
  let original: string;
  let documents: BoardFile[];

  function owned(inner: string, extra: Record<string, unknown> = {}): Board {
    return parseBoard(JSON.stringify({
      schemaVersion: 1,
      boxes: {
        owner: { x: 0, y: 0, text: 'Owner', subboard: {
          schemaVersion: 1,
          boxes: { note: { x: 5, y: 6, text: inner, formats: [{ start: 0, end: 1, bold: true }] }, other: { x: 9, y: 9, text: 'Other' } },
          arrows: { link: { from: 'note', to: 'other' } },
          trees: { grove: { members: ['note', 'other'], x: 1, y: 2 } },
        }, ...extra },
        plain: { x: 50, y: 50, text: 'Plain' },
      },
      arrows: {},
    }));
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'whiteboard-subwindow-files-'));
    original = join(directory, 'original.whiteboard');
    await writeFile(original, serializeBoard(owned('Initial inner')));
    documents = [];
  });

  afterEach(async () => {
    for (const document of documents) document.close();
    await rm(directory, { recursive: true, force: true });
  });

  async function openDocument(path = original) {
    const source = new BoardFile(await readBoardFile(path), () => {});
    documents.push(source);
    return source;
  }

  function update(source: BoardFile, next: unknown) {
    const { token, revision, generation, activityVersion } = source.snapshot();
    source.applyEditorUpdate({
      token, revision, generation: generation + 1, activityVersion, active: false, board: next as Board,
    });
  }

  it('loads a file with a subboard and leaves its bytes canonical', async () => {
    const bytes = await readFile(original, 'utf8');
    const file = await readBoardFile(original);
    expect(file.revision.canonical).toBe(bytes);
    expect(file.revision.board.boxes.owner.subboard!.boxes.note.text).toBe('Initial inner');
    expect(Object.getPrototypeOf(file.revision.board.boxes.owner.subboard!.boxes)).toBeNull();
    const source = await openDocument();
    expect(source.dirty).toBe(false);
    expect(await source.save()).toBe('saved');
    expect(await readFile(original, 'utf8')).toBe(bytes);
  });

  it('saves a subboard edit that arrives as a plain structured clone, and reloads it unchanged', async () => {
    const source = await openDocument();
    update(source, JSON.parse(JSON.stringify(owned('Edited inside the subwindow'))));
    const held = source.snapshot().board;
    expect(held.boxes.owner.subboard!.boxes.note.text).toBe('Edited inside the subwindow');
    expect(Object.getPrototypeOf(held.boxes.owner.subboard!.boxes)).toBeNull();
    expect(Object.getPrototypeOf(held.boxes.owner.subboard!.trees)).toBeNull();
    expect(source.dirty).toBe(true);
    expect(await source.save()).toBe('saved');
    const text = await readFile(original, 'utf8');
    expect(text).toBe(serializeBoard(owned('Edited inside the subwindow')));
    expect(text).toContain('"subboardRef"');
    expect(text).toContain('"subboards"');
    const reopened = await readBoardFile(original);
    expect(reopened.revision.board).toEqual(owned('Edited inside the subwindow'));
    expect(reopened.revision.board.boxes.plain).toEqual({ x: 50, y: 50, text: 'Plain' });
  });

  it('creates a subboard on a box that had none and never stores an emptied one', async () => {
    await writeFile(original, serializeBoard(parseBoard(JSON.stringify({
      schemaVersion: 1, boxes: { owner: { x: 0, y: 0, text: 'Owner' } }, arrows: {},
    }))));
    const source = await openDocument();
    update(source, JSON.parse(JSON.stringify(owned('Created'))));
    expect(await source.save()).toBe('saved');
    expect(await readFile(original, 'utf8')).toContain('Created');

    const emptied = JSON.parse(JSON.stringify(owned('Created')));
    emptied.boxes.owner.subboard = { schemaVersion: 1, boxes: {}, arrows: {} };
    update(source, emptied);
    expect(source.snapshot().board.boxes.owner.subboard).toBeUndefined();
    expect(await source.save()).toBe('saved');
    expect(await readFile(original, 'utf8')).not.toContain('subboard');
  });

  it('rejects an invalid subboard in an editor update without disturbing the held board', async () => {
    const source = await openDocument();
    const invalid = JSON.parse(JSON.stringify(owned('Broken')));
    invalid.boxes.owner.subboard.arrows.link.to = 'ghost';
    expect(() => update(source, invalid)).toThrow(/boxes\.owner\.subboard\.arrows\.link\.to: box "ghost" does not exist/);
    expect(source.snapshot().board.boxes.owner.subboard!.boxes.note.text).toBe('Initial inner');
    await writeFile(original, JSON.stringify(invalid));
    await expect(readBoardFile(original)).rejects.toThrow(/boxes\.owner\.subboard\.arrows\.link\.to/);
  });

  it('treats a formatting-only rewrite as unchanged but an edit inside a subboard as an external revision', async () => {
    const source = await openDocument();
    const start = source.snapshot();
    const temporary = join(directory, 'external.tmp');
    await writeFile(temporary, JSON.stringify(start.board));
    await rename(temporary, original);
    await source.observe();
    expect(source.snapshot().revision).toBe(start.revision);
    expect(source.snapshot().diskIssue).toBeNull();

    await writeFile(temporary, serializeBoard(owned('Changed on disk')));
    await rename(temporary, original);
    await source.observe();
    expect(source.snapshot().revision).toBe(start.revision + 1);
    expect(source.snapshot().board.boxes.owner.subboard!.boxes.note.text).toBe('Changed on disk');
  });

  it('records history for a subboard-only edit and undoes it with the subboard intact', async () => {
    const source = await openDocument();
    source.history = new HistorySession(join(directory, 'history'), original, source.snapshot().board);
    update(source, owned('First edit'));
    update(source, owned('Second edit'));
    expect(source.history.prepare('undo')).toBeUndefined();
    const undone = source.history.scope(['owner']).prepare('undo')!;
    expect(undone.boxes.note.text).toBe('First edit');
    expect(undone).toEqual(owned('First edit').boxes.owner.subboard);
    source.history.cancelPlan();
    source.history.close();
  });
});

describe('board files with images', () => {
  let directory: string;
  let path: string;
  let documents: BoardFile[];
  let photo: Buffer;
  let photoId: string;

  function imageBoard(text: string, images: Record<string, string> = { p: photoId }) {
    return parseBoard(JSON.stringify({
      schemaVersion: 1,
      boxes: {
        claim: { x: 20, y: 40, text },
        ...Object.fromEntries(Object.entries(images).map(([box, id], index) => [box, {
          x: 100 * index, y: 200, text: `Photo ${box}`, width: 120, aiProtected: true, image: { id, w: 30, h: 20 },
        }])),
      },
      arrows: {},
    }));
  }

  async function expectedFile(board: Board) {
    const canonical = serializeBoard(board);
    const entries: string[] = [];
    for (const id of [...new Set(Object.values(board.boxes).flatMap(box => box.image ? [box.image.id] : []))].sort()) {
      const bytes = await readImage(id);
      if (!bytes) continue;
      const type = bytes[0] === 0x89 ? 'png' : 'jpeg';
      entries.push(`    "${id}": "data:image/${type};base64,${bytes.toString('base64')}"`);
    }
    return entries.length ? `{\n  "images": {\n${entries.join(',\n')}\n  },\n${canonical.slice(2)}` : canonical;
  }

  function update(source: BoardFile, next: Board) {
    const { token, revision, generation, activityVersion } = source.snapshot();
    source.applyEditorUpdate({ token, revision, generation: generation + 1, activityVersion, active: false, board: next });
  }

  async function openDocument(onChange = (_source: BoardFile) => {}) {
    const source = new BoardFile(await readBoardFile(path), onChange);
    documents.push(source);
    return source;
  }

  function mark() {
    execFileSync('/usr/bin/xattr', ['-w', 'local.whiteboard.test', 'tail', path]);
  }

  function marked() {
    try { return execFileSync('/usr/bin/xattr', ['-p', 'local.whiteboard.test', path], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() === 'tail'; }
    catch { return false; }
  }

  async function temps() {
    return (await readdir(directory)).filter(name => name.endsWith('.tmp'));
  }

  function accepted(source: BoardFile) {
    return (source as unknown as { accepted: { digest: string } }).accepted;
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'whiteboard-image-files-'));
    path = join(directory, 'photos.whiteboard');
    useImageFolder(join(directory, 'images'));
    documents = [];
    photo = png(30, 20);
    photoId = (await addImage(photo)).id;
    const source = new BoardFile(null, () => {});
    update(source, imageBoard('Initial'));
    expect(await source.saveTo(await captureDestination(path))).toBe('saved');
    source.close();
    clone.fail = false;
    clone.before = undefined;
  });

  afterEach(async () => {
    for (const document of documents) document.close();
    execFileSync('/usr/bin/chflags', ['-R', 'nouchg', directory]);
    useImageFolder(undefined);
    await rm(directory, { recursive: true, force: true });
  });

  it('writes images first and leaves boards without images byte for byte as before', async () => {
    const text = await readFile(path, 'utf8');
    expect(text.startsWith('{\n  "images": {\n')).toBe(true);
    expect(Object.keys(JSON.parse(text))).toEqual(['images', 'schemaVersion', 'boxes', 'arrows']);
    expect(text).toBe(await expectedFile(imageBoard('Initial')));
    expect(parseBoardFile(text).images[photoId]).toBe(`data:image/png;base64,${photo.toString('base64')}`);

    const plain = join(directory, 'plain.whiteboard');
    const board = parseBoard(JSON.stringify({ schemaVersion: 1, boxes: { claim: { x: 1, y: 2, text: 'No pictures' } }, arrows: {} }));
    await writeFile(plain, serializeBoard(board));
    const source = new BoardFile(await readBoardFile(plain), () => {});
    documents.push(source);
    update(source, parseBoard(JSON.stringify({ schemaVersion: 1, boxes: { claim: { x: 5, y: 2, text: 'Still none' } }, arrows: {} })));
    expect(await source.save()).toBe('saved');
    expect(await readFile(plain, 'utf8')).toBe(serializeBoard(source.snapshot().board));
    expect(await readFile(plain, 'utf8')).not.toContain('images');
  });

  it('opens a file whose images come last and rewrites it with images first on the next save', async () => {
    useImageFolder(join(directory, 'fresh-images'));
    const board = imageBoard('Images last');
    await writeFile(path, JSON.stringify({ ...JSON.parse(serializeBoard(board)), images: { [photoId]: `data:image/png;base64,${photo.toString('base64')}` } }, null, 2));
    const source = await openDocument();
    expect(source.snapshot().board.boxes.p.image).toEqual({ id: photoId, w: 30, h: 20 });
    expect((await readImage(photoId))?.equals(photo)).toBe(true);
    update(source, imageBoard('Moved'));
    expect(await source.save()).toBe('saved');
    expect(await readFile(path, 'utf8')).toBe(await expectedFile(imageBoard('Moved')));
  });

  it('replaces only the board text in a tail write, matching a full write and a fresh hash', async () => {
    const source = await openDocument();
    const resume = source.pauseAutosave();
    mark();
    const next = imageBoard('Café 🧪 — 日本語 tail');
    update(source, next);
    resume();
    expect(await source.save()).toBe('saved');
    expect(marked()).toBe(true);
    const bytes = await readFile(path);
    expect(bytes.toString('utf8')).toBe(await expectedFile(next));
    expect(accepted(source).digest).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(await temps()).toEqual([]);

    update(source, imageBoard('Second tail'));
    expect(await source.save()).toBe('saved');
    expect(marked()).toBe(true);
    expect(await readFile(path, 'utf8')).toBe(await expectedFile(imageBoard('Second tail')));
    expect(accepted(source).digest).toBe(createHash('sha256').update(await readFile(path)).digest('hex'));
  });

  it('rewrites the whole file once each for adding, removing and converting an image', async () => {
    const changes: boolean[] = [];
    const source = await openDocument(current => changes.push(current.dirty));
    const second = png(16, 16, 255, 7);
    const secondId = (await addImage(second)).id;
    const both = { p: photoId, q: secondId };

    mark();
    update(source, imageBoard('Added', both));
    expect(await source.save()).toBe('saved');
    expect(marked()).toBe(false);
    expect(await readFile(path, 'utf8')).toBe(await expectedFile(imageBoard('Added', both)));
    mark();
    update(source, imageBoard('Text only', both));
    expect(await source.save()).toBe('saved');
    expect(marked()).toBe(true);

    update(source, imageBoard('Removed'));
    expect(await source.save()).toBe('saved');
    expect(marked()).toBe(false);
    expect(await readFile(path, 'utf8')).toBe(await expectedFile(imageBoard('Removed')));
    expect(await readFile(path, 'utf8')).not.toContain(secondId);

    mark();
    const history = new HistorySession(join(directory, 'history'), path, source.snapshot().board);
    source.history = history;
    const generation = source.snapshot().generation;
    const converted = jpegHeader(30, 20, 40);
    changes.length = 0;
    expect(await putBytes(photoId, converted)).toBe(true);
    source.imagesChanged(photoId);
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toContain('data:image/jpeg;base64,'));
    expect(marked()).toBe(false);
    expect(await readFile(path, 'utf8')).toBe(await expectedFile(imageBoard('Removed')));
    expect(await readFile(path, 'utf8')).not.toContain('data:image/png');
    expect(source.snapshot().generation).toBe(generation);
    expect(source.dirty).toBe(false);
    expect(changes.every(dirty => !dirty)).toBe(true);
    expect(history.canUndo).toBe(false);
    expect(history.prepare('undo')).toBeUndefined();

    mark();
    update(source, imageBoard('After conversion'));
    expect(await source.save()).toBe('saved');
    expect(marked()).toBe(true);
    history.close();
  });

  it('refuses a tail write when the file changes between the clone and the rename', async () => {
    const source = await openDocument();
    const resume = source.pauseAutosave();
    const external = (await readFile(path, 'utf8')).replace('Initial', 'Outside');
    clone.before = async () => {
      clone.before = undefined;
      await writeFile(join(directory, 'external.tmp'), external);
      await rename(join(directory, 'external.tmp'), path);
    };
    update(source, imageBoard('Local'));
    expect(await source.save()).toBe('blocked');
    expect(await readFile(path, 'utf8')).toBe(external);
    expect(source.hasConflict).toBe(true);
    expect(await temps()).toEqual([]);
    resume();
  });

  it('detects a same-size edit in place through the stamp', async () => {
    const source = await openDocument();
    const resume = source.pauseAutosave();
    update(source, imageBoard('Local'));
    const handle = await open(path, 'r+');
    const text = await readFile(path, 'utf8');
    const at = Buffer.byteLength(text.slice(0, text.lastIndexOf('Initial')));
    await handle.write(Buffer.from('Inixial'), 0, 7, at);
    await handle.close();
    expect(await source.save()).toBe('blocked');
    expect(source.hasConflict).toBe(true);
    expect(await readFile(path, 'utf8')).toContain('Inixial');
    resume();
  });

  it('falls back to a full write when cloning fails', async () => {
    const source = await openDocument();
    clone.fail = true;
    mark();
    update(source, imageBoard('After a failed clone'));
    expect(await source.save()).toBe('saved');
    expect(marked()).toBe(false);
    expect(await readFile(path, 'utf8')).toBe(await expectedFile(imageBoard('After a failed clone')));
    expect(await temps()).toEqual([]);
  });

  it('leaves no temporary file for read-only and locked boards', async () => {
    const source = await openDocument();
    const resume = source.pauseAutosave();
    await chmod(path, 0o444);
    update(source, imageBoard('Read only'));
    expect(await source.save()).toBe('saved');
    expect(await readFile(path, 'utf8')).toBe(await expectedFile(imageBoard('Read only')));
    expect(await temps()).toEqual([]);

    execFileSync('/usr/bin/chflags', ['uchg', path]);
    update(source, imageBoard('Locked'));
    expect(await source.save()).toBe('failed');
    expect(await readFile(path, 'utf8')).toBe(await expectedFile(imageBoard('Read only')));
    expect(await temps()).toEqual([]);
    resume();
  });

  it('recovers missing bytes from the current file and drops entries nobody has', async () => {
    const source = await openDocument();
    await rm(join(directory, 'images'), { recursive: true });
    useImageFolder(join(directory, 'images'));
    const second = png(10, 10, 255, 3);
    const secondId = (await addImage(second)).id;
    const ghost = 'f'.repeat(64);
    update(source, imageBoard('Recovered', { p: photoId, q: secondId, r: ghost }));
    expect(await source.save()).toBe('saved');
    const { board, images } = parseBoardFile(await readFile(path, 'utf8'));
    expect(Object.keys(images)).toEqual([photoId, secondId].sort());
    expect(images[photoId]).toBe(`data:image/png;base64,${photo.toString('base64')}`);
    expect(board.boxes.r.image?.id).toBe(ghost);
    expect((await readImage(photoId))?.equals(photo)).toBe(true);
  });

  it('fails a save that would embed more than 256 MiB and keeps the edit', async () => {
    const source = await openDocument();
    const big = ['1', '2'].map(digit => digit.repeat(64));
    for (const id of big) {
      const file = join(directory, 'images', id);
      await writeFile(file, jpegHeader(30, 20));
      const handle = await open(file, 'r+');
      await handle.truncate(100 * 1024 * 1024);
      await handle.close();
    }
    const before = await readFile(path, 'utf8');
    update(source, imageBoard('Too big', { p: photoId, x: big[0], y: big[1] }));
    expect(await source.save()).toBe('failed');
    expect(source.snapshot().saveError).toContain('256 MB');
    expect(source.dirty).toBe(true);
    expect(await readFile(path, 'utf8')).toBe(before);
    expect(await temps()).toEqual([]);
  });
});
