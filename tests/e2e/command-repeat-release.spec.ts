import { expect, test } from './desktop';

for (const [release, inFlightRepeat] of [['Z', false], ['Meta', false], ['Z', true]] as const) {
  test(`releasing ${release} cancels undo requests during a slow ${inFlightRepeat ? 'repeated' : 'initial'} step`, async ({ desk }, info) => {
    await desk.create('First', 150, 140);
    await desk.create('Second', 450, 250);
    await desk.create('Third', 720, 360);
    await desk.create('Fourth', 200, 480);
    if (inFlightRepeat) {
      await desk.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents
        .sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta'] }));
      await expect(desk.boxes).toHaveCount(3);
    }
    await desk.app.evaluate(({ BrowserWindow }, inFlightRepeat) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      const send = contents.send.bind(contents);
      const pending: unknown[][] = [];
      contents.send = (channel, ...args) => {
        if (channel === 'boards:editor' && args[0]?.action === 'finish') {
          pending.push([channel, ...args]);
          return;
        }
        send(channel, ...args);
      };
      Object.assign(globalThis, { resumeHistory: () => {
        contents.send = send;
        for (const [channel, ...args] of pending) send(channel as string, ...args);
        return pending.length;
      } });
      if (!inFlightRepeat) contents.sendInputEvent({ type: 'keyDown', keyCode: 'Meta', modifiers: ['meta'] });
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: inFlightRepeat ? ['meta', 'isautorepeat'] : ['meta'] });
    }, inFlightRepeat);
    await desk.app.evaluate(async ({ BrowserWindow }, release) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      for (let index = 0; index < 6; index++) {
        await new Promise(resolve => setTimeout(resolve, 33));
        contents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta', 'isautorepeat'] });
      }
      contents.sendInputEvent({ type: 'keyUp', keyCode: release, modifiers: release === 'Z' ? ['meta'] : [] });
    }, release);
    await expect(desk.boxes).toHaveCount(inFlightRepeat ? 3 : 4);
    expect(await desk.app.evaluate(() => (globalThis as typeof globalThis & { resumeHistory(): number }).resumeHistory())).toBe(1);
    await expect(desk.boxes).toHaveCount(3);
    await desk.page.waitForTimeout(350);
    await expect(desk.boxes).toHaveCount(3);
    await desk.page.screenshot({ path: info.outputPath(`stopped-after-${release}-release.png`) });
    await desk.page.keyboard.press('Meta+Shift+z');
    await expect(desk.boxes).toHaveCount(4);
  });
}

test('repeated undo packets arriving after release are ignored', async ({ desk }) => {
  await desk.create('First', 150, 140);
  await desk.create('Second', 450, 250);
  await desk.create('Third', 720, 360);
  await desk.app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send.bind(contents);
    const pending: unknown[][] = [];
    contents.send = (channel, ...args) => {
      if (channel === 'boards:edit') {
        pending.push([channel, ...args]);
        return;
      }
      send(channel, ...args);
    };
    Object.assign(globalThis, { deliverRepeats: () => {
      contents.send = send;
      for (const [channel, ...args] of pending) send(channel as string, ...args);
      return pending.length;
    } });
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Meta', modifiers: ['meta'] });
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta'] });
  });
  await expect(desk.boxes).toHaveCount(2);
  const delivered = await desk.app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    for (let index = 0; index < 5; index++) contents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta', 'isautorepeat'] });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: ['meta'] });
    return (globalThis as typeof globalThis & { deliverRepeats(): number }).deliverRepeats();
  });
  expect(delivered).toBeGreaterThan(0);
  await desk.page.waitForTimeout(350);
  await expect(desk.boxes).toHaveCount(2);
});
