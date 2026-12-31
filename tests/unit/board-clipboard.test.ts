import { clipboard, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initBoardClipboard } from '../../src/main/board-clipboard';
import { hashImage } from '../../src/main/image-store';
import { getPng } from '../../src/main/png-cache';
import { png } from '../fixtures/image-bytes';
import { emptyBoard, validateBoard, type Board } from '../../src/shared/board';
import {
  boardClipboardChannels as channels, copyFragment, decodeRichClipboard, duplicateSelection, encodeFragment,
  encodeRichSelection, pasteFragment, pasteImages, pasteText, plainCopyText, readClipboardText, richClipboardType,
} from '../../src/shared/board-clipboard';
import type { Rect } from '../../src/shared/geometry';
import { insertMarkdown, type FormattedText } from '../../src/shared/markdown-paste';

it('turns newly pasted dash pairs into em dashes without adding substitution metadata to the board', () => {
  const result = pasteText(emptyBoard(), '**a--b**', { x: 0, y: 0 });
  expect(result.ids).toHaveLength(1);
  expect(result.board.boxes[result.ids[0]]).toMatchObject({ text: 'a—b', formats: [{ start: 0, end: 3, bold: true }] });
  expect(() => validateBoard(result.board)).not.toThrow();
  const duplicate = pasteFragment(emptyBoard(), {
    schemaVersion: 1, boxes: { original: { x: 0, y: 0, text: 'Old--label' } }, arrows: {},
  }, { x: 0, y: 0 });
  expect(duplicate.board.boxes[duplicate.ids[0]].text).toBe('Old--label');
});

it('creates a list label from Markdown while preserving literal fences and inline marks', () => {
  const result = pasteText(emptyBoard(), '- **Parent**\n  - [ ] Child\n```\n- literal\n```', { x: 0, y: 0 });
  expect(result.board.boxes[result.ids[0]]).toMatchObject({
    text: '• Parent\n  ☐ Child\n```\n- literal\n```', formats: [{ start: 2, end: 8, bold: true }],
  });
  expect(() => validateBoard(result.board)).not.toThrow();
});

vi.mock('../../src/main/png-cache', () => ({ getPng: vi.fn(), putPng: vi.fn(async () => true), clearPngCache: vi.fn() }));

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  clipboard: { read: vi.fn(), write: vi.fn() },
  ClipboardItem: class {
    constructor(readonly values: Record<string, string>) {}
    get types() { return Object.keys(this.values); }
    async getType(type: string) { return new Blob([this.values[type]]); }
  },
}));

const board: Board = {
  schemaVersion: 1,
  boxes: {
    right: { x: 5, y: 6, width: 40, text: 'Right', z: 4 },
    left: { x: 7, y: 8, text: 'Left\n\nSecond paragraph', z: 1 },
    bottom: { x: 9, y: 10, text: 'Bottom' },
    outside: { x: 11, y: 12, text: 'Outside' },
  },
  arrows: {
    edge: { from: 'left', to: 'right' },
    child: { from: 'left', to: 'bottom' },
    external: { from: 'right', to: 'outside' },
  },
  trees: { group: { members: ['right', 'left', 'bottom'], x: -20, y: -50 } },
};
const bounds = new Map<string, Rect>([
  ['right', { x: 100, y: 10, w: 40, h: 20 }],
  ['left', { x: -10, y: 13, w: 60, h: 48 }],
  ['bottom', { x: 0, y: 75, w: 50, h: 20 }],
  ['outside', { x: -80, y: 100, w: 40, h: 20 }],
]);

describe('canvas clipboard data', () => {
  it('copies induced arrows and endpoints in their measured positions', () => {
    const fragment = copyFragment(board, ['edge', 'bottom'], bounds)!;
    expect(fragment.boxes).toEqual({
      right: { ...board.boxes.right, x: 100, y: 10 },
      left: { ...board.boxes.left, x: -10, y: 13 },
      bottom: { ...board.boxes.bottom, x: 0, y: 75 },
    });
    expect(fragment.arrows).toEqual({ edge: board.arrows.edge, child: board.arrows.child });
    expect(fragment.trees).toEqual(board.trees);
    expect(fragment.trees?.group.members).not.toBe(board.trees?.group.members);
    expect(copyFragment(board, ['edge'], bounds)?.trees).toBeUndefined();
    expect(copyFragment(board, ['unknown'], bounds)).toBeNull();
  });

  it('copies directly selected text in reading order and preserves internal newlines', () => {
    expect(plainCopyText(board, ['bottom', 'right', 'left', 'right', 'external'], bounds))
      .toBe('Left\n\nSecond paragraph\nRight\nBottom');
    expect(plainCopyText(board, ['edge'], bounds)).toBe('');
  });

  it('encodes only the selected range of a label, with its marks, for the private rich format', () => {
    const contents: FormattedText = { text: 'a🧪bc def', formats: [
      { start: 0, end: 3, bold: true }, { start: 3, end: 7, italic: true, underline: true },
    ] };
    expect(encodeRichSelection(contents, { start: 1, end: 5 })).toEqual({
      text: '🧪bc',
      rich: JSON.stringify({ text: '🧪bc', formats: [{ start: 0, end: 2, bold: true }, { start: 2, end: 4, italic: true, underline: true }] }),
    });
    expect(encodeRichSelection(contents, { start: 7, end: 8 })).toEqual({ text: 'e' });
    expect(encodeRichSelection({ text: 'plain' }, { start: 0, end: 5 })).toEqual({ text: 'plain' });
    for (const range of [{ start: 2, end: 2 }, { start: 3, end: 2 }, { start: -1, end: 2 }, { start: 0, end: 99 }, { start: 0.5, end: 2 }]) {
      expect(encodeRichSelection(contents, range)).toBeNull();
    }
  });

  it('accepts a private rich payload only when it describes the plain text beside it', () => {
    const payload = (value: unknown) => JSON.stringify(value);
    const valid = payload({ text: 'bold it', formats: [{ start: 0, end: 4, bold: true }, { start: 5, end: 7, italic: true, extra: 1 }] });
    expect(decodeRichClipboard(valid, 'bold it')).toEqual({ text: 'bold it', formats: [
      { start: 0, end: 4, bold: true }, { start: 5, end: 7, italic: true },
    ] });
    expect(decodeRichClipboard(valid, 'different')).toBeNull();
    const rejected = [
      '', 'not json', '[]', 'null', payload({ text: 'bold it' }), payload({ text: 'bold it', formats: [] }),
      payload({ text: 'bold it', formats: [{ start: 0, end: 4 }] }),
      payload({ text: 'bold it', formats: [{ start: 0, end: 4, bold: 'yes' }] }),
      payload({ text: 'bold it', formats: [{ start: 3, end: 5, bold: true }, { start: 4, end: 6, bold: true }] }),
      payload({ text: 'bold it', formats: [{ start: 5, end: 99, bold: true }] }),
      payload({ text: 'bold it', formats: [{ start: 2, end: 2, bold: true }] }),
      payload({ text: 'bold it', formats: [null] }),
      payload({ text: 7, formats: [] }),
    ];
    for (const bad of rejected) expect(decodeRichClipboard(bad, 'bold it')).toBeNull();
    expect(decodeRichClipboard(payload({ text: '🧪x', formats: [{ start: 1, end: 3, bold: true }] }), '🧪x')).toBeNull();
    expect(richClipboardType).toBe('application/x-whiteboard-rich+json');
  });

  it('normalizes both clipboard representations and remaps UTF-16 runs across line endings', () => {
    const contents: FormattedText = { text: 'xA\r\n🧪\rB\r\nC', formats: [
      { start: 1, end: 3, bold: true }, { start: 3, end: 4, underline: true },
      { start: 4, end: 6, italic: true }, { start: 7, end: 11, bold: true },
    ] };
    const text = 'A\n🧪\nB\nC';
    const formats = [{ start: 0, end: 2, bold: true }, { start: 2, end: 4, italic: true }, { start: 5, end: 8, bold: true }];
    const copied = encodeRichSelection(contents, { start: 1, end: contents.text.length })!;
    expect(copied.text).toBe(text);
    expect(JSON.parse(copied.rich!)).toEqual({ text, formats });
    expect(decodeRichClipboard(copied.rich!, text.replaceAll('\n', '\r\n'))).toEqual({ text, formats });

    const legacy = JSON.stringify({ text: contents.text.slice(1), formats: contents.formats!.map(run => ({
      ...run, start: run.start - 1, end: run.end - 1,
    })) });
    expect(decodeRichClipboard(legacy, text)).toEqual({ text, formats });
    expect(decodeRichClipboard(legacy, text.replace('C', 'D'))).toBeNull();
  });

  it('inserts a decoded rich payload with its own marks instead of converting Markdown', () => {
    const source = '**X** y';
    const current: FormattedText = { text: 'abc', formats: [{ start: 0, end: 3, bold: true, underline: true }] };
    const range = { start: 1, end: 2 };
    const formatted = decodeRichClipboard(JSON.stringify({ text: source, formats: [{ start: 0, end: 5, italic: true }] }), source)!;
    expect(insertMarkdown(current, range, source, formatted, 'preserve')).toEqual({
      text: 'a**X** yc', range: { start: 8, end: 8 }, formats: [
        { start: 0, end: 1, bold: true, underline: true }, { start: 1, end: 6, italic: true },
        { start: 8, end: 9, bold: true, underline: true },
      ],
    });
    expect(insertMarkdown(current, range, source)).toMatchObject({
      text: 'aX yc', formats: [{ start: 0, end: 5, bold: true, underline: true }],
    });
  });

  it('reanchors as a cohort and remaps tree, box and arrow IDs', () => {
    const fragment = copyFragment(board, ['edge', 'bottom'], bounds)!;
    const pasted = pasteFragment(board, fragment, { x: 200, y: 300 });
    const copied = Object.entries(pasted.board.boxes).filter(([id]) => pasted.ids.includes(id));
    const [bottom, left, right] = copied;
    expect(copied.map(([, box]) => [box.x, box.y])).toEqual([[210, 365], [200, 303], [310, 300]]);
    expect(pasted.ids).toHaveLength(5);
    expect(Object.keys(board.boxes)).toHaveLength(4);
    expect(Object.keys(pasted.board.trees!)).toHaveLength(2);
    const group = Object.entries(pasted.board.trees!).find(([id]) => id !== 'group')![1];
    expect(group).toEqual({ members: [right[0], left[0], bottom[0]], x: 190, y: 240 });
    const newArrows = pasted.ids.filter((id) => id in pasted.board.arrows);
    expect(newArrows.map((id) => pasted.board.arrows[id])).toEqual([
      { from: left[0], to: right[0] }, { from: left[0], to: bottom[0] },
    ]);
    expect(new Set([...pasted.ids, ...pasteFragment(pasted.board, fragment, { x: 10, y: 10 }).ids]).size).toBe(10);
  });

  it('clones and remaps tree offsets without translating their vectors', () => {
    const source: Board = { ...board, trees: { group: { ...board.trees!.group,
      offsets: { right: { x: 25, y: -11 }, left: { x: -3, y: 4 } },
    } } };
    const fragment = copyFragment(source, ['edge', 'bottom'], bounds)!;
    expect(fragment.trees!.group.offsets).toEqual(source.trees!.group.offsets);
    expect(fragment.trees!.group.offsets).not.toBe(source.trees!.group.offsets);
    expect(fragment.trees!.group.offsets!.right).not.toBe(source.trees!.group.offsets!.right);
    const pasted = pasteFragment(emptyBoard(), fragment, { x: 500, y: 700 });
    const tree = Object.values(pasted.board.trees!)[0];
    const [right, left, bottom] = tree.members;
    expect(tree.offsets).toEqual({ [right]: { x: 25, y: -11 }, [left]: { x: -3, y: 4 } });
    expect(tree.offsets![right]).not.toBe(fragment.trees!.group.offsets!.right);
    expect(tree.offsets![bottom]).toBeUndefined();
    validateBoard(pasted.board);
    expect(copyFragment(source, ['edge'], bounds)!.trees).toBeUndefined();
  });

  it.each(['tree', 'graph'] as const)('copies and duplicates explicit %s groups and nested Graphs', (layout) => {
    const group = { ...board.trees!.group, layout };
    const graph: Board = {
      ...board,
      arrows: { ...board.arrows, back: { from: 'right', to: 'left' } },
      trees: { group: { ...group, layout: 'graph' } },
    };
    const source: Board = {
      ...board,
      boxes: { ...board.boxes, right: { ...board.boxes.right, subboard: graph } },
      arrows: layout === 'graph' ? graph.arrows : board.arrows,
      trees: { group },
    };
    const selection = ['edge', 'bottom'];
    const fragment = copyFragment(source, selection, bounds)!;
    const decoded = readClipboardText(encodeFragment(fragment));
    if (decoded.kind !== 'fragment') throw new Error('Expected a clipboard fragment.');
    const pasted = pasteFragment(emptyBoard(), decoded.board, { x: 200, y: 300 });
    const duplicate = duplicateSelection(source, selection, bounds);
    for (const result of [pasted, duplicate]) {
      const copied = Object.values(result.board.trees!).find(({ members }) => members.every((id: string) => result.ids.includes(id)))!;
      expect(copied.layout).toBe(layout);
      expect(result.board.boxes[copied.members[0]].subboard).toEqual(graph);
      expect(result.ids.filter(id => id in result.board.arrows)).toHaveLength(layout === 'graph' ? 3 : 2);
    }
  });

  it('duplicates an entire measured tree without accessing the system clipboard', () => {
    const source: Board = {
      ...board,
      boxes: {
        ...board.boxes,
        right: { ...board.boxes.right, aiProtected: true, formats: [{ start: 0, end: 5, bold: true }] },
      },
      arrows: { ...board.arrows, edge: { ...board.arrows.edge, aiProtected: true } },
      trees: { group: { ...board.trees!.group, offsets: { right: { x: 4, y: -3 } } } },
    };
    const result = duplicateSelection(source, ['edge', 'bottom'], bounds, { x: 30, y: 20 });
    const [bottom, left, right, edge, child] = result.ids;
    expect(result.ids).toHaveLength(5);
    expect(result.board.boxes[right]).toMatchObject({
      x: 130, y: 30, width: 40, aiProtected: true, formats: source.boxes.right.formats,
    });
    expect(result.board.boxes[right].formats).not.toBe(source.boxes.right.formats);
    expect(result.board.boxes[left]).toMatchObject({ x: 20, y: 33 });
    expect(result.board.arrows[edge]).toEqual({ from: left, to: right, aiProtected: true });
    expect(result.board.arrows[child]).toEqual({ from: left, to: bottom });
    const [, duplicate] = Object.values(result.board.trees!);
    expect(duplicate).toEqual({ x: 10, y: -30, members: [right, left, bottom], offsets: { [right]: { x: 4, y: -3 } } });
    expect(Object.keys(source.boxes)).toHaveLength(4);
    expect(clipboard.read).not.toHaveBeenCalled();
    expect(clipboard.write).not.toHaveBeenCalled();
    const fragment = copyFragment(source, ['edge'], bounds)!;
    expect(readClipboardText(encodeFragment(fragment))).toEqual({ kind: 'fragment', board: fragment });
    expect(duplicateSelection(source, [], bounds)).toEqual({ board: source, ids: [] });
    const partial = duplicateSelection(source, ['right'], bounds);
    expect(partial.board.trees).toBe(source.trees);
    expect(partial.ids).toHaveLength(1);
    expect(partial.board.boxes[partial.ids[0]]).toMatchObject({ x: 124, y: 34 });
  });

  it('reflects the default displacement at the coordinate limits', () => {
    const source: Board = { schemaVersion: 1, boxes: { boundary: { x: 1_000_000, y: 1_000_000, text: 'Box' } }, arrows: {} };
    const result = duplicateSelection(source, ['boundary'], new Map());
    expect(result.board.boxes[result.ids[0]]).toMatchObject({ x: 999_976, y: 999_976 });
  });

  it('reflects a supplied displacement when only the opposite direction has enough room', () => {
    const source: Board = {
      schemaVersion: 1,
      boxes: { boundary: { x: 1_000_000, y: 999_990, text: 'Box' } },
      arrows: {},
    };
    const result = duplicateSelection(source, ['boundary'], new Map(), { x: 37.5, y: 37.5 });
    expect(result.board.boxes[result.ids[0]]).toMatchObject({ x: 999_962.5, y: 999_952.5 });
  });

  it('keeps box travel independent of a legacy anchor at the document limit', () => {
    const source: Board = {
      ...board,
      trees: { group: { ...board.trees!.group, x: 1_000_000 } },
    };
    const result = duplicateSelection(source, ['edge', 'bottom'], bounds, { x: 37.5, y: 37.5 });
    const [, tree] = Object.values(result.board.trees!);
    expect(tree).toMatchObject({ x: 1_000_000, y: -12.5 });
    expect(tree.members.map((id: string) => result.board.boxes[id])).toMatchObject([
      { x: 137.5, y: 47.5 }, { x: 27.5, y: 50.5 }, { x: 37.5, y: 112.5 },
    ]);
  });

  it('uses available group travel when neither direction can fit the full displacement', () => {
    const source: Board = {
      schemaVersion: 1,
      boxes: {
        low: { x: -999_992, y: 0, text: 'Low' },
        high: { x: 999_998, y: 0, text: 'High' },
      },
      arrows: {},
    };
    const result = duplicateSelection(source, ['low', 'high'], new Map(), { x: 24, y: 0 });
    const positions = result.ids.map(id => result.board.boxes[id].x).sort((first, second) => first - second);
    expect(positions).toEqual([-1_000_000, 999_990]);
  });

  it('fits at document limits without distorting box spacing', () => {
    const fragment = copyFragment(board, ['edge', 'bottom'], bounds)!;
    const pasted = pasteFragment(emptyBoard(), fragment, { x: 1_000_000, y: -1_000_000 });
    const positions = Object.values(pasted.board.boxes).map(({ x, y }) => [x, y]);
    expect(positions).toEqual([[999_900, -999_935], [999_890, -999_997], [1_000_000, -1_000_000]]);
    expect(Object.values(pasted.board.trees!)[0]).toMatchObject({ x: 999_880, y: -1_000_000 });
    expect(() => validateBoard(pasted.board)).not.toThrow();
  });

  it('pastes conventional multiline text without trimming or truncating', () => {
    const text = '  Hello\r\n\r\nWorld\n';
    const result = pasteText(board, text, { x: 12, y: -24 });
    expect(result.board.boxes[result.ids[0]]).toMatchObject({ x: 12, y: -24, text });
    for (const invalid of ['', ' \r\n', '🧪'.repeat(32769)]) {
      expect(pasteText(board, invalid, { x: 0, y: 0 }).board).toBe(board);
    }
    expect(pasteText(board, '🧪'.repeat(32768), { x: 0, y: 0 }).ids).toHaveLength(1);
  });

  it('pastes Markdown as stored text and supported format runs', () => {
    const result = pasteText(board, '**🧪** _label_ ~~literal~~', { x: 12, y: -24 });
    expect(result.board.boxes[result.ids[0]]).toMatchObject({ x: 12, y: -24, text: '🧪 label ~~literal~~', formats: [
      { start: 0, end: 2, bold: true }, { start: 3, end: 8, italic: true },
    ] });
  });

  it('recognizes branded JSON without converting invalid fragments into text', () => {
    const encoded = encodeFragment(board);
    expect(readClipboardText(encoded)).toEqual({ kind: 'fragment', board });
    expect(readClipboardText(encoded, true)).toEqual({ kind: 'fragment', board });
    expect(readClipboardText('{"version": 2}')).toEqual({ kind: 'text', text: '{"version": 2}' });
    const invalid = [
      encoded.replace('"version": 1', '"version": 2'),
      encoded.replace('"version": 1', '"version": 1, "version": 1'),
      encoded.replace('"text": "Bottom"', '"text": "A", "text": "Bottom"'),
      encoded.replace('"to": "right"', '"to": "absent"'),
      encoded.slice(0, encoded.indexOf('"board"') + 5),
      encodeFragment(emptyBoard()),
    ];
    for (const text of invalid) expect(readClipboardText(text)).toEqual({ kind: 'empty' });
    expect(readClipboardText('conventional text', true)).toEqual({ kind: 'empty' });
  });
});

describe('main clipboard bridge with a synthetic Electron pasteboard', () => {
  const nativeType = 'electron application/osclipboard;format="local.whiteboard.fragment"';
  const trustedEvent = {} as IpcMainInvokeEvent;

  function invoke(channel: string, ...args: unknown[]) {
    const handle = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === channel)?.[1];
    if (!handle) throw new Error(`Missing handler for ${channel}`);
    return handle(trustedEvent, ...args);
  }

  function setMockClipboard(values: Record<string, string>) {
    vi.mocked(clipboard.read).mockResolvedValue([{
      types: Object.keys(values), getType: vi.fn(async (type: string) => new Blob([values[type]])),
    } as unknown as Electron.ClipboardItem]);
  }

  beforeEach(() => {
    vi.resetAllMocks();
    initBoardClipboard({ trusted: (event) => event === trustedEvent });
  });

  it('commits the fragment and clean plain text as one item', async () => {
    const text = plainCopyText(board, ['bottom', 'right', 'left'], bounds);
    expect(await invoke(channels.write, board, text)).toBe(true);
    expect(clipboard.write).toHaveBeenCalledTimes(1);
    const [item] = vi.mocked(clipboard.write).mock.calls[0][0];
    expect(item.types).toEqual([nativeType, 'text/plain']);
    const native = await (await item.getType(nativeType)).text();
    expect(await (await item.getType('text/plain')).text()).toBe('Left\n\nSecond paragraph\nRight\nBottom');
    expect(JSON.parse(native)).toEqual({ format: 'whiteboard-fragment', version: 1, board });
    expect(readClipboardText(native, true)).toEqual({ kind: 'fragment', board });

    expect(await invoke(channels.write, null, 'First\nSecond')).toBe(true);
    expect(clipboard.write).toHaveBeenCalledTimes(2);
    const [plain] = vi.mocked(clipboard.write).mock.calls[1][0];
    expect(plain.types).toEqual(['text/plain']);
    expect(await (await plain.getType('text/plain')).text()).toBe('First\nSecond');
  });

  it('writes only the fragment when the selection has no text', async () => {
    const arrows = copyFragment(board, ['edge'], bounds)!;
    expect(plainCopyText(board, ['edge'], bounds)).toBe('');
    expect(await invoke(channels.write, arrows, plainCopyText(board, ['edge'], bounds))).toBe(true);
    const [item] = vi.mocked(clipboard.write).mock.calls[0][0];
    expect(item.types).toEqual([nativeType]);
    expect(readClipboardText(await (await item.getType(nativeType)).text(), true)).toEqual({ kind: 'fragment', board: arrows });
  });

  it('still pastes a fragment found as plain text, as agents and older builds write it', async () => {
    setMockClipboard({ 'text/plain': encodeFragment(board) });
    expect(await invoke(channels.read)).toEqual({ kind: 'fragment', board });
  });

  it('prefers the native format and returns empty for malformed or unsupported data', async () => {
    setMockClipboard({ [nativeType]: encodeFragment(board), 'text/plain': 'Different text' });
    expect(await invoke(channels.read)).toEqual({ kind: 'fragment', board });
    setMockClipboard({ [nativeType]: 'bad data', 'text/plain': 'Different text' });
    expect(await invoke(channels.read)).toEqual({ kind: 'empty' });
    setMockClipboard({ 'text/plain': 'Unstructured\ntext' });
    expect(await invoke(channels.read)).toEqual({ kind: 'text', text: 'Unstructured\ntext' });
    setMockClipboard({ 'text/plain': 'a'.repeat(2 * 1024 * 1024 + 1) });
    expect(await invoke(channels.read)).toEqual({ kind: 'empty' });
    setMockClipboard({ 'text/uri-list': 'file:///example.whiteboard' });
    expect(await invoke(channels.read)).toEqual({ kind: 'empty' });
  });

  it('validates requests before replacing existing items and reports failed writes', async () => {
    for (const fragment of [emptyBoard(), { ...board, path: '/example.whiteboard' }, undefined]) {
      expect(await invoke(channels.write, fragment, 'text')).toBe(false);
    }
    expect(await invoke(channels.write, null, '')).toBe(false);
    expect(clipboard.write).not.toHaveBeenCalled();

    vi.mocked(clipboard.write).mockRejectedValueOnce(new Error('busy'));
    expect(await invoke(channels.write, board, 'text')).toBe(false);
    expect(clipboard.write).toHaveBeenCalledTimes(1);
  });

  it('writes one image as the fragment and a cached PNG without text', async () => {
    const id = 'a'.repeat(64);
    const picture: Board = { schemaVersion: 1, arrows: {}, boxes: { p: { x: 0, y: 0, text: 'Photo', width: 40, image: { id, w: 4, h: 3 } } } };
    const bytes = png(4, 3);
    vi.mocked(getPng).mockImplementation(async (wanted) => wanted === id ? bytes : undefined);
    expect(await invoke(channels.write, picture, 'Photo', id)).toBe(true);
    const [item] = vi.mocked(clipboard.write).mock.calls[0][0];
    expect(item.types).toEqual([nativeType, 'image/png']);
    expect(Buffer.from(await (await item.getType('image/png')).arrayBuffer()).equals(bytes)).toBe(true);
    expect(readClipboardText(await (await item.getType(nativeType)).text(), true)).toEqual({ kind: 'fragment', board: picture });

    expect(await invoke(channels.write, picture, 'Photo', 'b'.repeat(64))).toBe(true);
    const [fallback] = vi.mocked(clipboard.write).mock.calls[1][0];
    expect(fallback.types).toEqual([nativeType, 'text/plain']);
  });

  describe('images on the pasteboard', () => {
    let folder: string;

    function setItems(values: Record<string, string | Buffer>) {
      vi.mocked(clipboard.read).mockResolvedValue([{
        types: Object.keys(values), getType: vi.fn(async (type: string) => new Blob([typeof values[type] === 'string' ? values[type] : new Uint8Array(values[type])])),
      } as unknown as Electron.ClipboardItem]);
    }

    async function file(name: string, bytes: Buffer | string) {
      const path = join(folder, name);
      await writeFile(path, bytes);
      return pathToFileURL(path).href;
    }

    beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'whiteboard-clipboard-')); });
    afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

    it('reads copied files before their names as text and counts the ones it skips', async () => {
      const photo = png(6, 4, 255, 1);
      const list = [await file('Lab photo.png', photo), await file('broken.jpg', 'not a jpeg'), '# comment',
        'https://example.com/remote.png', await file('notes.txt', 'text')].join('\r\n');
      setItems({ 'text/uri-list': list, 'text/plain': 'Lab photo.png' });
      expect(await invoke(channels.read)).toEqual({
        kind: 'images', images: [{ id: hashImage(photo), name: 'Lab photo', stored: false }], skipped: 1,
      });
      setItems({ 'text/uri-list': await file('notes.md', 'text'), 'text/plain': 'notes.md' });
      expect(await invoke(channels.read)).toEqual({ kind: 'text', text: 'notes.md' });
    });

    it('adds at most twenty files at once', async () => {
      const list: string[] = [];
      for (let index = 0; index < 22; index++) list.push(await file(`p${index}.png`, png(2, 2, 255, index)));
      setItems({ 'text/uri-list': list.join('\n') });
      const read = await invoke(channels.read) as { kind: string; images: unknown[]; skipped: number };
      expect(read.kind).toBe('images');
      expect(read.images).toHaveLength(20);
      expect(read.skipped).toBe(2);
    });

    it('prefers text over an attached picture and names a pasted picture Image', async () => {
      const picture = png(5, 5, 255, 2);
      setItems({ 'text/plain': 'Copied from Office', 'image/png': picture });
      expect(await invoke(channels.read)).toEqual({ kind: 'text', text: 'Copied from Office' });
      setItems({ 'text/plain': '  ', 'image/png': picture });
      expect(await invoke(channels.read)).toEqual({ kind: 'images', images: [{ id: hashImage(picture), name: 'Image', stored: false }], skipped: 0 });
      setItems({ 'image/png': Buffer.from('broken') });
      expect(await invoke(channels.read)).toEqual({ kind: 'images', images: [], skipped: 1 });
    });
  });

  it('rejects untrusted senders without reading or writing the pasteboard', async () => {
    for (const [, handler] of vi.mocked(ipcMain.handle).mock.calls) {
      await expect(handler({} as IpcMainInvokeEvent, board, 'text')).rejects.toThrow();
    }
    expect(clipboard.read).not.toHaveBeenCalled();
    expect(clipboard.write).not.toHaveBeenCalled();
  });
});

it('copies measured positions beyond the coordinate range as a single translated cohort', () => {
  const board: Board = {
    schemaVersion:1,
    boxes:{a:{x:0,y:1_000_000,text:'Parent'},b:{x:0,y:1_000_000,text:'Child'}},
    arrows:{ab:{from:'a',to:'b'}},
    trees:{t:{x:20,y:1_000_000,members:['a','b']}},
  };
  const bounds=new Map([['a',{x:0,y:1_000_000,w:40,h:32}],['b',{x:2,y:1_000_068,w:36,h:32}]]);
  const piece=copyFragment(board,['a','b'],bounds)!;
  expect(readClipboardText(encodeFragment(piece))).toMatchObject({kind:'fragment'});
  expect(piece.boxes.b.y-piece.boxes.a.y).toBe(68);
  expect(piece.trees!.t.y).toBe(1_000_000);
  expect(board.trees!.t.y).toBe(1_000_000);
  const pasted=pasteFragment(emptyBoard(),piece,{x:10,y:100}).board;
  expect(Object.values(pasted.boxes).map(box=>box.y).sort((a,b)=>a-b)).toEqual([100,168]);
});

describe('pasting images', () => {
  const id = (digit: string) => digit.repeat(64);

  it('adds protected image boxes left to right in one step with their initial size', () => {
    const before: Board = { schemaVersion: 1, boxes: { t: { x: 0, y: 0, text: 'Existing', z: 3 } }, arrows: {} };
    const result = pasteImages(before, [
      { image: { id: id('a'), w: 8064, h: 6048 }, text: 'Photo' },
      { image: { id: id('b'), w: 300, h: 900 }, text: 'Tall' },
      { image: { id: id('c'), w: 100, h: 50 }, text: 'Small' },
      { image: { id: id('d'), w: 1, h: 1000 }, text: 'Sliver' },
    ], { x: 10, y: 20 });
    expect(result.ids).toHaveLength(4);
    const boxes = result.ids.map(box => result.board.boxes[box]);
    expect(boxes.map(box => box.width)).toEqual([480, 160, 100, 16]);
    expect(boxes.map(box => box.x)).toEqual([10, 514, 698, 822]);
    expect(boxes.every(box => box.y === 20 && box.aiProtected === true)).toBe(true);
    expect(boxes.map(box => box.z)).toEqual([4, 5, 6, 7]);
    expect(boxes[0]).toMatchObject({ text: 'Photo', image: { id: id('a'), w: 8064, h: 6048 } });
    expect(before.boxes).toEqual({ t: { x: 0, y: 0, text: 'Existing', z: 3 } });
    expect(() => validateBoard(result.board)).not.toThrow();
  });

  it('keeps the protection of pasted Whiteboard image objects', () => {
    const fragment: Board = { schemaVersion: 1, arrows: {},
      boxes: { p: { x: 0, y: 0, text: 'Photo', width: 40, image: { id: id('e'), w: 4, h: 3 } } } };
    const pasted = pasteFragment(emptyBoard(), fragment, { x: 5, y: 5 });
    expect(pasted.board.boxes[pasted.ids[0]]).toMatchObject({ image: { id: id('e'), w: 4, h: 3 } });
    expect(pasted.board.boxes[pasted.ids[0]].aiProtected).toBeUndefined();
    expect(plainCopyText(pasted.board, pasted.ids, new Map())).toBe('Photo');
  });
});

describe('schema-v2 clipboard', () => {
  it('normalizes partial Tree pieces and independently remaps nested and detached IDs', () => {
    const nested = emptyBoard(2);
    nested.boxes.a = { x: 5, y: 6, text: 'Inner' };
    nested.boxes.b = { x: 0, y: 8, text: 'Child' };
    nested.arrows.ab = { from: 'a', to: 'b' };
    nested.trees = { t: { layout: 'tree', x: 4, y: 8, members: ['a', 'b'],
      order: { roots: ['a'], children: { a: ['b'] } } } };
    nested.detached = { former: { x: 0, y: 0, text: 'Former', subboard: emptyBoard(2) } };
    const source = emptyBoard(2);
    for (const [index, id] of ['a', 'b', 'c', 'd'].entries()) {
      source.boxes[id] = { x: index * 10, y: 0, text: id };
    }
    source.boxes.a.subboard = nested;
    source.arrows = { ab: { from: 'a', to: 'b' }, ac: { from: 'a', to: 'c' }, ad: { from: 'a', to: 'd' } };
    source.trees = { t: { layout: 'tree', x: 0, y: 0, members: ['a', 'b', 'c', 'd'],
      order: { roots: ['a'], children: { a: ['d', 'c', 'b'] } } } };
    const fragment = copyFragment(source, ['a', 'b', 'd'], new Map())!;
    expect(fragment.trees).toMatchObject({ t: { layout: 'tree', order: { roots: ['a'], children: { a: ['d', 'b'] } } } });
    const { board: pasted, ids } = pasteFragment(source, fragment, { x: 100, y: 100 });
    const idFor = (label: string) => ids.find(id => pasted.boxes[id]?.text === label)!;
    const outerId = idFor('a');
    const [pastedId, component] = Object.entries(pasted.trees!).find(([, item]) => item.members.includes(outerId))!;
    expect(pastedId).not.toBe('t');
    expect(component).toMatchObject({ order: { roots: [outerId], children: { [outerId]: [idFor('d'), idFor('b')] } } });
    const subboard = pasted.boxes[outerId].subboard!;
    const [edgeId, edge] = Object.entries(subboard.arrows)[0];
    expect(edgeId).not.toBe('ab');
    expect(edge.from).not.toBe('a');
    expect(edge.from).not.toBe(outerId);
    expect(subboard.boxes[edge.from]).toMatchObject({ x: 5, y: 6, text: 'Inner' });
    expect(Object.keys(subboard.detached!)).not.toContain('former');
    expect(Object.keys(subboard.trees!)).not.toContain(pastedId);
    expect(Object.values(subboard.trees!)[0]).toMatchObject({
      order: { roots: [edge.from], children: { [edge.from]: [edge.to] } },
    });
    expect(() => validateBoard(pasted)).not.toThrow();
  });

  it('preserves Graph cycles through the fragment codec and converts a v1 fragment only on active paste', () => {
    const boxes = { a: { x: 0, y: 0, text: 'A' }, b: { x: 40, y: 0, text: 'B' }, c: { x: 80, y: 0, text: 'C' } };
    const arrows = { ab: { from: 'a', to: 'b' }, bc: { from: 'b', to: 'c' }, ca: { from: 'c', to: 'a' } };
    const active: Board = { schemaVersion: 2, boxes, arrows,
      trees: { t: { layout: 'graph', members: ['a', 'b', 'c'], x: 0, y: 0 } } };
    const legacy: Board = { schemaVersion: 1, boxes, arrows };
    const decoded = readClipboardText(encodeFragment(copyFragment(active, ['a', 'b', 'c'], new Map())!));
    expect(decoded).toMatchObject({ kind: 'fragment', board: { schemaVersion: 2 } });
    if (decoded.kind !== 'fragment') throw new Error('Expected a board fragment');
    const added = pasteFragment(emptyBoard(2), decoded.board, { x: 0, y: 0 }).board;
    expect(Object.keys(added.arrows)).toHaveLength(3);
    expect(Object.values(added.trees!)[0].layout).toBe('graph');
    expect(readClipboardText(encodeFragment(legacy))).toMatchObject({ board: { schemaVersion: 1, arrows } });
    const migrated = pasteFragment(emptyBoard(2), legacy, { x: 0, y: 0 }).board;
    expect(Object.keys(migrated.arrows)).toHaveLength(2);
    expect(Object.values(migrated.trees!)[0].layout).toBe('tree');
    expect(pasteFragment(legacy, active, { x: 0, y: 0 })).toEqual({ board: legacy, ids: [] });
  });
});
