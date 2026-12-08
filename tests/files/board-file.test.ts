import { mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTOSAVE_MS, BoardFile, captureDestination, readBoardFile, replaceBoardFile, TargetChanged } from '../../src/main/board-file';
import { parseBoard, serializeBoard } from '../../src/shared/board';
import type { Board } from '../../src/shared/board';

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

  function edit(source: BoardFile, text: string, active = false) {
    const { token, revision, generation, activityVersion } = source.snapshot();
    source.applyEditorUpdate({
      token, revision, generation: generation + 1, activityVersion, active, board: board(text),
    });
  }

  async function replaceExternally(path: string, value: string) {
    const temporary = join(directory, 'external.tmp');
    await writeFile(temporary, value);
    await rename(temporary, path);
  }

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
    edit(source, 'Keep this');
    const failed = await source.prepareDestination(join(directory, 'missing', 'copy.whiteboard'));
    expect(await source.saveTo(failed)).toBe('failed');
    expect(source.currentPath).toBe(original);
    expect(source.snapshot().board.boxes.claim.text).toBe('Keep this');
    expect(source.snapshot().saveError).toMatch(/ENOENT/);
    expect(source.retryDestination).toEqual(failed);
    expect(source.dirty).toBe(true);
    expect(await readFile(original, 'utf8')).toBe(bytes('Initial'));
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

  it('flushes a newer generation after an in-flight write without marking it saved early', async () => {
    let injected = false;
    const source = await openDocument(original, (current) => {
      if (!injected && current.snapshot().saving) {
        injected = true;
        edit(current, 'Second generation');
      }
    });
    edit(source, 'First generation');
    expect(await source.save()).toBe('saved');
    expect(source.dirty).toBe(true);
    await vi.waitFor(async () => {
      expect(source.dirty).toBe(false);
      expect(await readFile(original, 'utf8')).toBe(bytes('Second generation'));
    });
  });

  it('pauses scheduled writes during leave confirmation and resumes after cancellation', async () => {
    const source = await openDocument();
    const resume = source.pauseAutosave();
    edit(source, 'Pending decision');
    await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 20));
    expect(source.dirty).toBe(true);
    expect(await readFile(original, 'utf8')).toBe(bytes('Initial'));

    resume();
    await vi.waitFor(async () => {
      expect(source.dirty).toBe(false);
      expect(await readFile(original, 'utf8')).toBe(bytes('Pending decision'));
    });
  });
});
