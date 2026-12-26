import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Board } from '../../src/shared/board';
import type { HistoryStep } from '../../src/shared/board-history';
import { ipc, type EditorRequest } from '../../src/shared/ipc';
import { disk, expect, test, type Desktop } from './desktop';

const latest: Board = {
  schemaVersion: 1,
  boxes: { first: { text: 'First', x: 100, y: 100 } },
  arrows: {},
};
const middle: Board = {
  ...latest,
  boxes: { ...latest.boxes, second: { text: 'Second', x: 280, y: 180 } },
};
const oldest: Board = {
  ...middle,
  boxes: { ...middle.boxes, third: { text: 'Third', x: 430, y: 260 } },
  arrows: { link: { from: 'second', to: 'third' } },
};

function shortcut(desk: Desktop, direction: HistoryStep) {
  return desk.tool(direction === 'undo' ? 'Meta+z' : 'Meta+Shift+z');
}

function historyFrame(desk: Desktop) {
  return desk.page.evaluate(async () => (await window.boards.start()).historyFrame);
}

async function expectRenderedBoard(desk: Desktop, board: Board) {
  await expect.poll(() => desk.boxes.evaluateAll(nodes => Object.fromEntries(
    nodes.map(node => [node.getAttribute('data-box-id'), node.textContent]),
  ))).toEqual(Object.fromEntries(Object.entries(board.boxes).map(([id, box]) => [id, box.text])));
  await expect.poll(() => desk.arrows.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-arrow-id'))))
    .toEqual(Object.keys(board.arrows));
}

async function prepareHistory(desk: Desktop) {
  const file = join(desk.dir, 'History.whiteboard');
  await writeFile(file, JSON.stringify(oldest));
  await desk.open(file);
  await desk.box('Third').click();
  const oldestFrame = await historyFrame(desk);
  await desk.tool('Backspace');
  await expect.poll(() => disk(file)).toEqual(middle);
  const middleFrame = await historyFrame(desk);
  await desk.box('Second').click();
  await desk.tool('Backspace');
  await expect.poll(() => disk(file)).toEqual(latest);
  const latestFrame = await historyFrame(desk);
  await desk.page.getByTestId('canvas').focus();
  const frames = new Map([[oldest, oldestFrame], [middle, middleFrame], [latest, latestFrame]]);
  expect([...frames.values()]).toEqual([expect.any(Number), expect.any(Number), expect.any(Number)]);
  expect(new Set(frames.values()).size).toBe(frames.size);
  return { file, frames };
}

async function runHeldHistory(
  desk: Desktop,
  [first, ...rest]: [HistoryStep, ...HistoryStep[]],
  expected: Board[],
) {
  const gate = await desk.app.evaluateHandle(({ BrowserWindow }, channel) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send;
    const applied: Board[] = [];
    let armed = true;
    let held: EditorRequest | undefined;
    let timer: ReturnType<typeof setTimeout>;
    function release() {
      if (!held) return false;
      const request = held;
      held = undefined;
      clearTimeout(timer);
      send.call(contents, channel, request);
      return Date.now() < request.expiresAt;
    }
    contents.send = (name, ...args: unknown[]) => {
      const request = name === channel ? args[0] as EditorRequest : undefined;
      if (armed && request?.action === 'finish') {
        armed = false;
        held = request;
        timer = setTimeout(release, 4000);
        return;
      }
      if (request?.action === 'apply-history') applied.push(request.board);
      send.call(contents, name, ...args);
    };
    return { isHeld: () => !!held, applied, release, restore: () => { contents.send = send; } };
  }, ipc.editor);
  try {
    let released: boolean;
    try {
      await shortcut(desk, first);
      await expect.poll(() => gate.evaluate(history => history.isHeld()), { timeout: 2000 }).toBe(true);
      for (const direction of rest) await shortcut(desk, direction);
      await desk.page.evaluate(async () => { await window.boards.start(); });
    } finally {
      released = await gate.evaluate(history => history.release());
    }
    expect(released).toBe(true);
    await expect.poll(() => gate.evaluate(history => history.applied)).toEqual(expected);
  } finally {
    await gate.evaluate(history => history.restore());
    await gate.dispose();
  }
}

const cases: {
  name: string;
  setupUndos: Board[];
  keys: [HistoryStep, ...HistoryStep[]];
  applied: Board[];
}[] = [
  { name: 'rapid undo', setupUndos: [], keys: ['undo', 'undo'], applied: [middle, oldest] },
  { name: 'rapid redo', setupUndos: [middle, oldest], keys: ['redo', 'redo'], applied: [middle, latest] },
  { name: 'mixed undo and redo', setupUndos: [middle], keys: ['undo', 'redo', 'redo'], applied: [oldest, middle, latest] },
];

for (const { name, setupUndos, keys, applied } of cases) {
  test(`preserves ${name} while the first history request is pending`, async ({ desk }, info) => {
    const { file, frames } = await prepareHistory(desk);
    for (const board of setupUndos) {
      await shortcut(desk, 'undo');
      await expect.poll(() => disk(file)).toEqual(board);
    }
    await runHeldHistory(desk, keys, applied);
    const final = applied[applied.length - 1];
    await expect.poll(() => disk(file)).toEqual(final);
    await expectRenderedBoard(desk, final);
    expect(await historyFrame(desk)).toBe(frames.get(final));
    await desk.page.screenshot({ path: info.outputPath('rapid-history.png') });
  });
}
