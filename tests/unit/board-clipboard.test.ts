import { clipboard, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initBoardClipboard } from '../../src/main/board-clipboard';
import { emptyBoard, validateBoard, type Board } from '../../src/shared/board';
import {
  boardClipboardChannels as channels, copyFragment, encodeFragment, pasteFragment, pasteText,
  plainCopyText, readClipboardText,
} from '../../src/shared/board-clipboard';
import type { Rect } from '../../src/shared/geometry';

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

  it('fits at document limits without distorting box offsets or group anchors', () => {
    const fragment = copyFragment(board, ['edge', 'bottom'], bounds)!;
    const pasted = pasteFragment(emptyBoard(), fragment, { x: 1_000_000, y: -1_000_000 });
    const positions = Object.values(pasted.board.boxes).map(({ x, y }) => [x, y]);
    expect(positions).toEqual([[999_900, -999_875], [999_890, -999_937], [1_000_000, -999_940]]);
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

  it('commits two representations as one item, or only text for Plain Copy', async () => {
    expect(await invoke(channels.write, board, 'unused')).toBe(true);
    expect(clipboard.write).toHaveBeenCalledTimes(1);
    const [item] = vi.mocked(clipboard.write).mock.calls[0][0];
    expect(item.types).toEqual([nativeType, 'text/plain']);
    const native = await (await item.getType(nativeType)).text();
    expect(await (await item.getType('text/plain')).text()).toBe(native);
    expect(JSON.parse(native)).toEqual({ format: 'whiteboard-fragment', version: 1, board });

    expect(await invoke(channels.write, null, 'First\nSecond')).toBe(true);
    expect(clipboard.write).toHaveBeenCalledTimes(2);
    const [plain] = vi.mocked(clipboard.write).mock.calls[1][0];
    expect(plain.types).toEqual(['text/plain']);
    expect(await (await plain.getType('text/plain')).text()).toBe('First\nSecond');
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

  it('rejects untrusted senders without reading or writing the pasteboard', async () => {
    for (const [, handler] of vi.mocked(ipcMain.handle).mock.calls) {
      await expect(handler({} as IpcMainInvokeEvent, board, 'text')).rejects.toThrow();
    }
    expect(clipboard.read).not.toHaveBeenCalled();
    expect(clipboard.write).not.toHaveBeenCalled();
  });
});

it('copies the effective positions of a tree extending beyond the coordinate range as a single translated cohort', () => {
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
  expect(piece.trees!.t.y).toBe(piece.boxes.a.y);
  expect(board.trees!.t.y).toBe(1_000_000);
  const pasted=pasteFragment(emptyBoard(),piece,{x:10,y:100}).board;
  expect(Object.values(pasted.boxes).map(box=>box.y).sort((a,b)=>a-b)).toEqual([100,168]);
});
