import { link, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BoardFile, readBoardFile } from '../../src/main/board-file';
import { canonicalDestination, PaneDocuments } from '../../src/main/pane-documents';

const board = '{"schemaVersion":1,"boxes":{},"arrows":{}}';

describe('pane documents', () => {
  it('releases a shared document only after its last view closes or is replaced', () => {
    const release = vi.fn();
    const docs = new PaneDocuments(release);
    const a = new BoardFile(null, () => {});
    const b = new BoardFile(null, () => {});
    docs.bind('main', a);
    docs.bind('duplicate', a);
    docs.bind('other', b);
    expect(docs.all()).toEqual([a, b]);
    expect(docs.isLastView(a)).toBe(false);

    expect(docs.close('duplicate')).toBe(true);
    expect(docs.isLastView(a)).toBe(true);
    expect(release).not.toHaveBeenCalled();
    expect(docs.document(a.token)).toBe(a);

    docs.bind('main', b);
    expect(release).toHaveBeenCalledExactlyOnceWith(a);
    expect(docs.document(a.token)).toBeUndefined();
    expect(docs.document(b.token)).toBe(b);
    expect(docs.close('main')).toBe(true);
    expect(docs.close('other')).toBe(false);
    docs.clear();
    expect(release.mock.calls).toEqual([[a], [b]]);
  });

  it('routes focus to a live pane while retaining the last replacement target on a snapshot', () => {
    const docs = new PaneDocuments(() => {});
    const a = new BoardFile(null, () => {});
    const b = new BoardFile(null, () => {});
    docs.bind('main', a);
    docs.bind('second', b);
    expect(docs.active()).toBe(a);
    expect(docs.focus('second')).toBe(true);
    expect(docs.focus('unbound')).toBe(false);
    expect(docs.active()).toBe(b);
    expect(docs.focus(null)).toBe(true);
    expect(docs.active()).toBeUndefined();
    expect(docs.replacementPaneId).toBe('second');
    expect(docs.close('second')).toBe(true);
    expect(docs.focusedPaneId).toBeNull();
    expect(docs.replacementPaneId).toBe('main');
  });

  it('finds one writer for canonical paths, symlinks and hard links', async () => {
    const folder = await mkdtemp(join(await realpath(tmpdir()), 'whiteboard-pane-identity-'));
    const path = join(folder, 'Board.whiteboard');
    const symlinkPath = join(folder, 'Symlink.whiteboard');
    const linked = join(folder, 'Link.whiteboard');
    const different = join(folder, 'Different.whiteboard');
    try {
      await Promise.all([writeFile(path, board), writeFile(different, board)]);
      await Promise.all([link(path, linked), symlink(path, symlinkPath)]);
      const source = new BoardFile(await readBoardFile(path), () => {});
      const docs = new PaneDocuments(() => {});
      docs.bind('main', source);
      expect(await canonicalDestination(symlinkPath)).toBe(path);
      expect(await docs.findPath(path)).toBe(source);
      expect(await docs.findPath(linked)).toBe(source);
      expect(await docs.findPath(symlinkPath)).toBe(source);
      expect(await docs.findPath(linked, source)).toBeUndefined();
      expect(await docs.findPath(different)).toBeUndefined();
      await rm(path);
      expect(await docs.findPath(path)).toBe(source);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
