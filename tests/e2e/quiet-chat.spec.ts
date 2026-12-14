import { access, copyFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Desktop } from './desktop';
import { openSettings } from './settings-helpers';

const fixture = path.resolve('tests/fixtures/codex-chat-fake.cjs');
const connectionError = 'Error: no Codex connection';

async function chooseFixture(desk: Desktop, binary: string) {
  const settings = await openSettings(desk);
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
  await page.getByRole('button', { name: 'Show Chat Sidebar' }).click();
  const side = page.getByRole('complementary', { name: 'Chat' });
  const transcript = side.getByRole('log', { name: 'Chat messages' });
  const input = side.getByRole('textbox', { name: 'Message' });
  const send = side.getByRole('button', { name: 'Send' });
  await expect(side).toHaveText('', { useInnerText: true });
  await expect(input).toHaveValue('');
  expect(await input.getAttribute('placeholder')).toBeNull();

  const message = 'Does the board mention Codex?';
  await input.fill(message);
  await expect(send).toBeDisabled();
  await writeFile(releaseProbe, '');
  await expect(send).toBeEnabled();
  await input.fill('');
  await expect(side).toHaveText('', { useInnerText: true });
  await expect(transcript).toHaveCount(0);

  await input.fill(message);
  await send.click();
  await expect(side.getByRole('group', { name: 'Assistant' })).toContainText(`Question: ${message}`);
  const history = side.getByRole('button', { name: 'History' });
  await expect(history).toHaveAttribute('aria-expanded', 'true');
  await history.press('Space');
  await expect(transcript).toHaveCount(0);
  await history.press('Space');
  await expect(transcript.getByRole('group', { name: 'You' })).toHaveText(message);
  await expect(transcript.getByRole('group', { name: 'Assistant' })).toContainText(`Question: ${message}`);

  await input.fill('Wait');
  await send.click();
  await expect(side.getByRole('status')).toHaveText('Waiting for a reply…');
  await side.getByRole('button', { name: 'Stop' }).click();
  await expect(side.getByRole('status')).toHaveText('Stopped.');
  await expect(input).toHaveValue('Wait');
  await side.getByRole('button', { name: 'Close Chat' }).click();
  await expect(side).toHaveCount(0);
});

test('a signed-out provider leaves the empty chat with only the connection error', async ({ desk }) => {
  const { page } = desk;
  const binary = path.join(desk.dir, 'signed-out-codex.cjs');
  await copyFile(fixture, binary);
  const settings = await chooseFixture(desk, binary);
  await expect(settings.getByText('Run codex login in Terminal, then retry.', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Show Chat Sidebar' }).click();

  const side = page.getByRole('complementary', { name: 'Chat' });
  await expect(side).toHaveText(connectionError, { useInnerText: true });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(side.getByRole('status')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(side.locator('.codex-sidebar-input')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
  await expect(side.getByRole('log', { name: 'Chat messages' })).toHaveCount(0);
  await expect(side.getByRole('textbox', { name: 'Message' })).toHaveValue('');
  await expect(side.getByRole('button', { name: 'Send' })).toBeDisabled();
});

test('a lost connection reports one error and a successful retry clears it', async ({ desk }) => {
  const { page } = desk;
  const binary = path.join(desk.dir, 'codex-test.cjs');
  const movedBinary = path.join(desk.dir, 'codex-test.disabled');
  await copyFile(fixture, binary);
  const settings = await chooseFixture(desk, binary);
  await expect(settings.getByText('Connected to the local Codex CLI', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Show Chat Sidebar' }).click();

  const side = page.getByRole('complementary', { name: 'Chat' });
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
  await expect(transcript.getByRole('group', { name: 'You' })).toHaveText(message);
  await expect(input).toHaveValue(message);
  await expect(send).toBeDisabled();

  await openSettings(desk);
  await settings.getByRole('button', { name: 'Retry connection' }).click();
  await expect(settings.getByText(/selected Codex CLI is missing/)).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(error).toHaveCount(1);

  await rename(movedBinary, binary);
  await openSettings(desk);
  await settings.getByRole('button', { name: 'Retry connection' }).click();
  await expect(settings.getByText('Connected to the local Codex CLI', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(error).toHaveCount(0);
  await expect(input).toHaveValue(message);
  await send.click();
  await expect(side.getByRole('group', { name: 'Assistant' })).toContainText(`Question: ${message}`);
});
