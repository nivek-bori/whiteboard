import { expect, test, type Desktop } from './desktop';

async function repeatHistory(desk: Desktop, redo: boolean, count: number) {
  return desk.app.evaluate(async ({ BrowserWindow }, { redo, count }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const received: { repeated: boolean; prevented: boolean; time: number }[] = [];
    const listener = (_event: Electron.Event, input: Electron.Input) => {
      if (input.type === 'keyDown' && input.key.toLowerCase() === 'z') {
        received.push({ repeated: input.isAutoRepeat, prevented: _event.defaultPrevented, time: performance.now() });
      }
    };
    contents.on('before-input-event', listener);
    try {
      for (let index = 0; index < count; index++) {
        contents.sendInputEvent({ type: 'keyDown', keyCode: 'Z',
          modifiers: ['meta', ...(redo ? ['shift' as const] : []), ...(index ? ['isautorepeat' as const] : [])] });
        await new Promise(resolve => setTimeout(resolve, 33));
      }
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: redo ? ['meta', 'shift'] : ['meta'] });
      return { received };
    } finally {
      contents.removeListener('before-input-event', listener);
    }
  }, { redo, count });
}

test('held history shortcuts consume every repeat once without native menu dispatch', async ({ desk }, info) => {
  await desk.create('First', 150, 140);
  await desk.create('Second', 450, 250);
  await desk.create('Third', 720, 360);
  await desk.create('Fourth', 200, 480);
  await expect(desk.boxes).toHaveCount(4);
  const undo = await repeatHistory(desk, false, 3);
  await expect(desk.boxes).toHaveCount(1);
  await expect(desk.box('First')).toBeVisible();
  await desk.page.screenshot({ path: info.outputPath('after-three-undo-repeats.png') });
  const redo = await repeatHistory(desk, true, 3);
  await expect(desk.boxes).toHaveCount(4);
  for (const result of [undo, redo]) {
    expect(result.received.map(event => event.repeated)).toEqual([false, true, true]);
    expect(result.received.every(event => event.prevented)).toBe(true);
  }
  await desk.page.screenshot({ path: info.outputPath('after-three-redo-repeats.png') });
  await info.attach('command-repeat-events', { body: JSON.stringify({ undo, redo, boxesAfterUndo: 1, boxesAfterRedo: 4 }), contentType: 'application/json' });
});
