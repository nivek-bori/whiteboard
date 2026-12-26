import type { Locator } from 'playwright';
import { access, copyFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, templateFile, test, type Desktop } from './desktop';
import { configureFixtureCodex, openSettings } from './settings-helpers';
import { chatPane, closeChat, openChat } from './tool-helpers';

const fixture = path.resolve('tests/fixtures/codex-chat-fake.cjs');
const connectionError = 'Error: no Codex connection';

function composerText(input: Locator) {
  return input.innerText();
}

function expectComposerText(input: Locator, text: string) {
  return expect.poll(() => composerText(input)).toBe(text);
}

async function chooseFixture(desk: Desktop, binary: string) {
  const settings = await openSettings(desk, 'Codex connection');
  await desk.app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, binary);
  await settings.getByRole('button', { name: 'Choose Codex…', exact: true }).click();
  return settings;
}

test('the empty chat stays quiet during a probe and after it connects', async ({ desk }) => {
  const { page } = desk;
  const binary = path.join(desk.dir, 'gated-codex.cjs');
  const probeStarted = path.join(desk.dir, 'probe-started');
  const releaseProbe = path.join(desk.dir, 'release-probe');
  await writeFile(binary, `#!/usr/bin/env node
const { existsSync, writeFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] === 'login' && args[1] === 'status') {
  writeFileSync(${JSON.stringify(probeStarted)}, '');
  const gate = setInterval(() => {
    if (existsSync(${JSON.stringify(releaseProbe)})) clearInterval(gate);
  }, 20);
} else {
  process.exitCode = spawnSync(process.execPath, [${JSON.stringify(fixture)}, ...args], { stdio: 'inherit' }).status ?? 1;
}
`, { mode: 0o700 });

  const settings = await chooseFixture(desk, binary);
  await expect.poll(() => access(probeStarted).then(() => true, () => false)).toBe(true);
  await settings.getByRole('button', { name: 'Done' }).click();
  const side = await openChat(desk);
  const transcript = side.getByRole('log', { name: 'Chat messages' });
  const input = side.getByRole('textbox', { name: 'Message' });
  const send = side.getByRole('button', { name: 'Send' });
  await expect(chatPane(desk).locator('.pane-caption')).toContainText('Chat');
  await expect(side.locator(':scope > :first-child')).toHaveClass('codex-sidebar-transcript');
  await expect(side.locator('header, hr, [role="separator"]')).toHaveCount(0);
  await expect(side.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  const bottomSpace = await page.evaluate(() => Math.min(28, Math.max(10, innerHeight * .02)));
  await expect.poll(() => side.evaluate(element => {
    const composer = element.querySelector('form')!;
    return element.getBoundingClientRect().bottom - composer.getBoundingClientRect().bottom;
  })).toBeCloseTo(bottomSpace, 1);
  await expect(transcript.locator('li')).toHaveCount(0);
  await expectComposerText(input, '');
  await expect(input).toHaveAttribute('aria-placeholder', 'Ask about this board…');

  const message = 'Does the board mention Codex?';
  await input.fill(message);
  await expect(send).toBeDisabled();
  await writeFile(releaseProbe, '');
  await expect(send).toBeEnabled();
  await input.fill('');
  await expect(transcript.locator('li')).toHaveCount(0);
  await expect(side.getByRole('status')).toBeEmpty();

  await input.fill(message);
  await send.click();
  await expect(side.getByRole('group', { name: 'Assistant' })).toContainText(`Question: ${message}`);
  await expect(side.getByRole('button', { name: 'Branch from here', exact: true })).toHaveCount(0);
  await expect(transcript.getByRole('group', { name: 'You' })).toContainText(message);
  await expect(transcript.getByRole('group', { name: 'Assistant' })).toContainText(`Question: ${message}`);

  await input.fill('Wait');
  await send.click();
  const stop = side.getByRole('button', { name: 'Stop' });
  await expect(stop.locator('svg')).toHaveCSS('animation-name', 'codex-sidebar-spin');
  await expect(side.locator('.codex-sidebar-working')).toBeVisible();
  await expect(side.getByRole('status')).toBeEmpty();
  await expectComposerText(input, '');
  await stop.click();
  await expect(side.getByRole('status')).toHaveText('Stopped.');
  await expectComposerText(input, 'Wait');
  await expect(side.locator('.codex-sidebar-working')).toHaveCount(0);

  await send.click();
  await expect(stop).toBeVisible();
  await input.fill('My next question');
  await stop.click();
  await expect(side.getByRole('status')).toHaveText('Stopped.');
  await expectComposerText(input, 'My next question');

  await closeChat(desk);
  await expect(chatPane(desk)).toHaveCount(0);
});

test('a signed-out provider leaves the empty chat with only the connection error', async ({ desk }) => {
  const { page } = desk;
  const binary = path.join(desk.dir, 'signed-out-codex.cjs');
  await copyFile(fixture, binary);
  const settings = await chooseFixture(desk, binary);
  await expect(settings.getByText('Run codex login in Terminal, then retry.', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  const side = await openChat(desk);

  await expect(side.getByRole('status')).toHaveText(connectionError);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(side).toHaveCSS('background-color',
      await page.locator('.wb-canvas-shell').first().evaluate(element => getComputedStyle(element).backgroundColor));
    await expect(side.getByRole('status')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(side.getByRole('textbox', { name: 'Message' })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
  await expect(side.getByRole('log').locator('li')).toHaveCount(0);
  await expectComposerText(side.getByRole('textbox', { name: 'Message' }), '');
  await expect(side.getByRole('button', { name: 'Send' })).toBeDisabled();
});

test('the composer wraps above its action and collapses long user prompts', async ({ desk }) => {
  const binary = path.join(desk.dir, 'codex-test.cjs');
  await copyFile(fixture, binary);
  const settings = await chooseFixture(desk, binary);
  await expect(settings.getByText('Connected to the local Codex CLI', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  const side = await openChat(desk);
  const input = side.getByRole('textbox', { name: 'Message' });
  const send = side.getByRole('button', { name: 'Send' });
  const composer = side.locator('form');
  await expect(composer).toHaveAttribute('data-multiline', 'false');
  await expect(send).toHaveCSS('border-radius', '50%');
  await expect(composer.getByRole('button')).toHaveCount(1);
  await input.fill('Short prompt');
  await expect(composer).toHaveAttribute('data-multiline', 'false');
  await input.fill('First line\nSecond line');
  await expect(composer).toHaveAttribute('data-multiline', 'true');
  await input.fill('A prompt long enough to wrap across many lines in a narrow pane. '.repeat(32).trim());
  await expect(input).toHaveCSS('max-height', '160px');
  await expect(composer).toHaveAttribute('data-multiline', 'true');
  const inputBounds = (await input.boundingBox())!;
  const sendBounds = (await send.boundingBox())!;
  expect(sendBounds.y).toBeGreaterThanOrEqual(inputBounds.y + inputBounds.height);

  const prompt = await composerText(input);
  await send.click();
  const question = side.getByRole('group', { name: 'You' });
  const text = question.locator('p');
  const showMore = question.getByRole('button', { name: 'Show more' });
  await expect(side.getByRole('group', { name: 'Assistant' })).toBeVisible();
  await expect(composer).toHaveAttribute('data-multiline', 'false');
  await expect(showMore).toHaveAttribute('aria-expanded', 'false');
  const collapsed = await text.evaluate(element => ({
    height: element.clientHeight,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
  }));
  expect(Math.abs(collapsed.height - 5 * collapsed.lineHeight)).toBeLessThanOrEqual(1);
  await showMore.click();
  const showLess = question.getByRole('button', { name: 'Show less' });
  await expect(showLess).toHaveAttribute('aria-expanded', 'true');
  expect(await text.textContent()).toBe(prompt);
  expect(await text.evaluate(element => element.clientHeight)).toBeGreaterThan(collapsed.height);
  await showLess.click();
  await expect(showMore).toBeVisible();
  await expect(side.getByRole('group', { name: 'Assistant' }).getByRole('button', { name: 'Show more' })).toHaveCount(0);
});

test('a lost connection reports one error and a successful retry clears it', async ({ desk }) => {
  const { page } = desk;
  const binary = path.join(desk.dir, 'codex-test.cjs');
  const movedBinary = path.join(desk.dir, 'codex-test.disabled');
  await copyFile(fixture, binary);
  const settings = await chooseFixture(desk, binary);
  await expect(settings.getByText('Connected to the local Codex CLI', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  const side = await openChat(desk);

  const transcript = side.getByRole('log', { name: 'Chat messages' });
  const input = side.getByRole('textbox', { name: 'Message' });
  const send = side.getByRole('button', { name: 'Send' });
  const error = side.getByText(connectionError, { exact: true });
  const message = 'What is on the board?';
  await rename(binary, movedBinary);
  await input.fill(message);
  await send.click();
  await expect(side.getByRole('status')).toHaveText(connectionError);
  await expect(error).toHaveCount(1);
  await expect(transcript.getByRole('group', { name: 'You' })).toHaveCount(0);
  await expectComposerText(input, message);
  await expect(send).toBeDisabled();

  await openSettings(desk, 'Codex connection');
  await settings.getByRole('button', { name: 'Retry connection' }).click();
  await expect(settings.getByText(/selected Codex CLI is missing/)).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(error).toHaveCount(1);

  await rename(movedBinary, binary);
  await openSettings(desk, 'Codex connection');
  await settings.getByRole('button', { name: 'Retry connection' }).click();
  await expect(settings.getByText('Connected to the local Codex CLI', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(error).toHaveCount(0);
  await expectComposerText(input, message);
  await send.click();
  await expect(side.getByRole('group', { name: 'Assistant' })).toContainText(`Question: ${message}`);
});

async function openBoardChat(desk: Desktop) {
  const file = path.join(desk.dir, 'Queue.whiteboard');
  await copyFile(templateFile, file);
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(1);
  await configureFixtureCodex(desk);
  return openChat(desk);
}

async function narrowChat(desk: Desktop) {
  const pane = chatPane(desk);
  const divider = desk.page.getByRole('separator', { name: 'Resize left and right panes' });
  await divider.focus();
  for (let step = 0; step < 60 && (await pane.boundingBox())!.width > 245; step++) {
    await divider.press('Shift+ArrowRight');
  }
  expect((await pane.boundingBox())!.width).toBeLessThanOrEqual(245);
}

test('Enter sends, Shift+Enter adds a line, and empty or composing Enter does nothing', async ({ desk }) => {
  await configureFixtureCodex(desk);
  const side = await openChat(desk);
  const input = side.getByRole('textbox', { name: 'Message' });
  const you = side.getByRole('group', { name: 'You' });
  const replies = side.getByRole('group', { name: 'Assistant' });

  await input.fill('   ');
  await input.press('Enter');
  await expect(you).toHaveCount(0);
  await expectComposerText(input, '   ');

  await input.fill('First line');
  await input.press('Shift+Enter');
  await input.pressSequentially('Second line');
  await expectComposerText(input, 'First line\nSecond line');
  await expect(you).toHaveCount(0);

  await input.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', isComposing: true, bubbles: true, cancelable: true,
  })));
  await input.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', keyCode: 229, bubbles: true, cancelable: true,
  })));
  await expect(you).toHaveCount(0);
  await expectComposerText(input, 'First line\nSecond line');

  await input.press('Enter');
  await expect(you).toHaveCount(1);
  await expect(you).toContainText('First line');
  await expect(you).toContainText('Second line');
  await expect(replies).toContainText('Question: First line');
  await expectComposerText(input, '');
});

test('prompts sent during a reply queue in order and send one at a time', async ({ desk }) => {
  const side = await openBoardChat(desk);
  const input = side.getByRole('textbox', { name: 'Message' });
  const queue = side.getByRole('list', { name: 'Queued prompts' });
  const rows = queue.getByRole('listitem');
  const you = side.getByRole('group', { name: 'You' });
  const replies = side.getByRole('group', { name: 'Assistant' });
  const delayed = 'Add a box named Delayed Codex edit and connect it to an existing box.';

  await input.fill(delayed);
  await input.press('Enter');
  await expect(side.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(queue).toHaveCount(0);

  await input.fill('First queued');
  await input.press('Enter');
  await expectComposerText(input, '');
  await input.fill('Remove me');
  await input.press('Enter');
  await input.fill('Second queued');
  await input.press('Enter');
  await expect(rows).toHaveText(['First queued', 'Remove me', 'Second queued']);
  await expect(rows.first()).toHaveAttribute('title', 'First queued');
  await expectComposerText(input, '');
  await rows.filter({ hasText: 'Remove me' }).getByRole('button', { name: 'Remove queued prompt' }).click();
  await expect(rows).toHaveText(['First queued', 'Second queued']);

  await expect(replies).toHaveCount(2);
  await expect(replies.nth(0)).toContainText('Question: First queued');
  await expect(replies.nth(1)).toContainText('Question: Second queued');
  await expect(replies.nth(1)).toContainText(`Previous: ${delayed}, First queued`);
  await expect(you).toHaveText([delayed, 'First queued', 'Second queued'].map(text => new RegExp(`${text}$`)));
  await expect(queue).toHaveCount(0);
  await expect(side.getByRole('button', { name: 'Send' })).toBeVisible();
});

test('a queued prompt is sent after the running one fails', async ({ desk }) => {
  await configureFixtureCodex(desk);
  const side = await openChat(desk);
  const input = side.getByRole('textbox', { name: 'Message' });
  await input.fill('Wait');
  await input.press('Enter');
  await expect(side.getByRole('button', { name: 'Stop' })).toBeVisible();
  await input.fill('After the failure');
  await input.press('Enter');
  await expect(side.getByRole('list', { name: 'Queued prompts' }).getByRole('listitem')).toHaveCount(1);
  await expect(side.getByRole('group', { name: 'Assistant' })).toContainText('Question: After the failure', { timeout: 20_000 });
  await expect(side.getByRole('list', { name: 'Queued prompts' })).toHaveCount(0);
});

test('Stop cancels the reply, empties the queue and puts the queued prompts back in the composer', async ({ desk }) => {
  await configureFixtureCodex(desk);
  const side = await openChat(desk);
  const input = side.getByRole('textbox', { name: 'Message' });
  const queue = side.getByRole('list', { name: 'Queued prompts' });
  const stop = side.getByRole('button', { name: 'Stop' });

  await input.fill('Wait');
  await input.press('Enter');
  await expect(stop).toBeVisible();
  await input.fill('Queued one');
  await input.press('Enter');
  await input.fill('Queued two');
  await input.press('Enter');
  await expect(queue.getByRole('listitem')).toHaveCount(2);
  await input.fill('Typed afterwards');
  await stop.click();
  await expect(side.getByRole('status')).toHaveText('Stopped.');
  await expect(queue).toHaveCount(0);
  await expectComposerText(input, 'Typed afterwards\n\nQueued one\n\nQueued two');
  await expect(side.getByRole('group', { name: 'You' })).toHaveCount(0);

  await input.fill('Wait');
  await input.press('Enter');
  await expect(stop).toBeVisible();
  await input.fill('Only queued');
  await input.press('Enter');
  await expect(queue.getByRole('listitem')).toHaveCount(1);
  await stop.click();
  await expect(side.getByRole('status')).toHaveText('Stopped.');
  await expect(queue).toHaveCount(0);
  await expectComposerText(input, 'Only queued');
});

test('long unbroken text never makes the chat scroll sideways, even in the narrowest pane', async ({ desk }) => {
  await configureFixtureCodex(desk);
  const side = await openChat(desk);
  await narrowChat(desk);
  const input = side.getByRole('textbox', { name: 'Message' });
  const long = `https://example.com/${'u'.repeat(200)} ${'W'.repeat(400)}`;
  await input.fill(long);
  await input.press('Enter');
  await expect(side.getByRole('group', { name: 'Assistant' })).toContainText('Question: https://example.com/');

  const widths = (selector: string) => side.locator(selector).evaluate(element => ({
    scroll: element.scrollWidth, client: element.clientWidth,
  }));
  for (const selector of ['.codex-sidebar-transcript', '[role="log"]']) {
    const { scroll, client } = await widths(selector);
    expect(scroll).toBe(client);
  }
  expect(await side.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  await expect(side.getByRole('log').locator('p').last()).toHaveCSS('overflow-wrap', 'anywhere');
  const transcript = (await side.locator('.codex-sidebar-transcript').boundingBox())!;
  for (const group of await side.getByRole('log').getByRole('group').all()) {
    const box = (await group.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(transcript.x + transcript.width + 1);
  }
});
