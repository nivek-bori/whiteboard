import { mkdtemp, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BoardFile, readBoardFile, WATCH_DEBOUNCE_MS } from '../../src/main/board-file';
import { serializeBoard } from '../../src/shared/board';

const native = vi.hoisted(() => vi.fn());
vi.mock('node:fs', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs')>(),
  watch: native,
}));

const bytes = (text: string) => serializeBoard({ schemaVersion: 1, boxes: { a: { x: 0, y: 0, text } }, arrows: {} });
let dir: string, path: string, doc: BoardFile;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'live-file-'));
  path = join(dir, 'Café.whiteboard');
  await writeFile(path, bytes('First'));
  await utimes(path, 1000, 1000);
  doc = new BoardFile(await readBoardFile(path), () => {});
});

afterEach(async () => {
  doc.close();
  vi.useRealTimers();
  native.mockReset();
  await rm(dir, { recursive: true, force: true });
});

it('tracks a missing and restored path without directory events, even after another watcher closes', async () => {
  native.mockImplementation(() => { throw new Error('File events are unavailable'); });
  const other = new BoardFile(await readBoardFile(path), () => {});
  doc.startWatching();
  other.startWatching();
  other.close();
  const moved = join(dir, 'moved.whiteboard');
  await rename(path, moved);
  await vi.waitFor(() => expect(doc.snapshot().diskIssue?.kind).toBe('unavailable'), { timeout: 3000 });
  await writeFile(path, bytes('Restored'));
  await vi.waitFor(() => expect(doc.snapshot().board.boxes.a.text).toBe('Restored'), { timeout: 3000 });
  expect(other.snapshot().revision).toBe(0);
  expect(doc.snapshot().diskIssue).toBeNull();
});

it('does not indefinitely postpone reload during rapid writes, or miss a same-size edit with a restored timestamp', async () => {
  const close = vi.fn();
  native.mockReturnValue({ on: vi.fn(), close });
  vi.useFakeTimers();
  doc.startWatching();
  const notify = () => native.mock.calls[0][1]('change', 'Café.whiteboard'.normalize('NFD'));
  for (const text of ['Next1', 'Next2', 'Next3', 'Next4']) {
    await writeFile(path, bytes(text));
    await utimes(path, 1000, 1000);
    notify();
    await vi.advanceTimersByTimeAsync(WATCH_DEBOUNCE_MS / 4);
  }
  await vi.waitFor(() => {
    notify();
    expect(doc.snapshot().board.boxes.a.text).toBe('Next4');
  }, { interval: WATCH_DEBOUNCE_MS / 4 });
  await writeFile(path, bytes('Final'));
  notify();
  await vi.waitFor(() => expect(doc.snapshot().board.boxes.a.text).toBe('Final'));
  expect(doc.snapshot().revision).toBe(2);
  doc.close();
  expect(close).toHaveBeenCalledOnce();
  notify();
  expect(vi.getTimerCount()).toBe(0);
});
