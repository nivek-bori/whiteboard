import { chmod, copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Desktop } from './desktop';
import { nativeKey, openSettings } from './settings-helpers';
import { openChat } from './tool-helpers';

async function openWebChat(desk: Desktop) {
  const binary = path.join(desk.dir, 'codex-chat-web.cjs');
  await copyFile(path.resolve('tests/fixtures/codex-chat-web-fake.cjs'), binary);
  await chmod(binary, 0o700);
  const settings = await openSettings(desk, 'Codex connection');
  await desk.app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, binary);
  await settings.getByRole('button', { name: /Choose Codex/ }).click();
  await expect.poll(async () => {
    const preference = await readFile(path.join(desk.dir, 'profile', 'codex-chat.json'), 'utf8').catch(() => '{}');
    return JSON.parse(preference).binary;
  }).toBe(binary);
  await settings.getByRole('button', { name: 'Done' }).click();
  return { chat: await openChat(desk), gate: `${binary}.release` };
}

test('real-time web rows complete under their question and stay out of the queued turn', async ({ desk }, info) => {
  const { chat, gate } = await openWebChat(desk);
  const input = chat.getByRole('textbox', { name: 'Message' });
  const activity = chat.getByRole('list', { name: 'Web activity' });
  const assistant = chat.getByRole('group', { name: 'Assistant' });
  const working = chat.locator('.codex-sidebar-working');
  const dots = working.locator('.codex-sidebar-working-dots');
  const topClearance = () => chat.evaluate(element =>
    element.querySelector('.codex-sidebar-transcript')!.getBoundingClientRect().top - element.getBoundingClientRect().top);
  await expect(working).toHaveCount(0);
  await expect(chat).toHaveCSS('padding-top', '16px');
  expect(await topClearance()).toBe(16);

  await input.fill('Use web');
  await expect(chat.getByRole('button', { name: 'Send' })).toBeEnabled();
  await input.press('Enter');
  await expect(activity).toContainText('Café lookup');
  await expect(activity.getByText('In progress', { exact: true })).toBeVisible();
  await expect(assistant).toHaveCount(0);
  await expect(working).toHaveCount(1);
  await expect(working).toHaveText('Working');
  await expect(working).toHaveCSS('color', await activity.evaluate(element => getComputedStyle(element).color));
  await expect(dots).toHaveAttribute('aria-hidden', 'true');
  const samples = await dots.evaluate(element => {
    const animation = element.getAnimations({ subtree: true })[0];
    animation.pause();
    return {
      duration: animation.effect!.getTiming().duration,
      states: [30, 90, 150, 210, 270, 330].map(time => {
        animation.currentTime = time;
        return { text: getComputedStyle(element, '::after').content, width: element.getBoundingClientRect().width };
      }),
    };
  });
  expect(samples.duration).toBe(300);
  expect(samples.states.map(state => state.text)).toEqual(['""', '"."', '".."', '"..."', '"..."', '""']);
  expect(new Set(samples.states.map(state => state.width)).size).toBe(1);
  await dots.evaluate(element => { element.getAnimations({ subtree: true })[0].currentTime = 240; });
  await chat.screenshot({ path: info.outputPath('chat-working.png') });
  const chatBounds = (await chat.boundingBox())!;
  await desk.page.screenshot({ path: info.outputPath('chat-working-top.png'),
    clip: { ...chatBounds, height: Math.min(chatBounds.height, 180) } });
  await dots.evaluate(element => { element.getAnimations({ subtree: true })[0].play(); });
  await desk.page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => dots.evaluate(element => getComputedStyle(element, '::after').content)).toBe('"..."');
  expect(await dots.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
  await desk.page.emulateMedia({ reducedMotion: 'no-preference' });
  await nativeKey(desk, '.');
  await expect(desk.page.locator('.workspace-root')).toHaveAttribute('data-zen', '');
  expect(await topClearance()).toBe(16);
  await nativeKey(desk, '.');

  await input.fill('No web');
  await input.press('Enter');
  await expect(chat.getByRole('list', { name: 'Queued prompts' })).toContainText('No web');
  await writeFile(gate, '');
  await expect(assistant).toHaveCount(2);
  await expect(working).toHaveCount(0);

  const first = chat.locator('.codex-sidebar-exchange').filter({ hasText: 'Answer: Use web' });
  await expect(first.getByRole('list', { name: 'Web activity' }).getByRole('listitem')).toHaveCount(4);
  await expect(activity.getByText('Completed', { exact: true })).toHaveCount(4);
  await expect(activity).toContainText('Search web');
  await expect(activity).toContainText('Open page');
  await expect(activity).toContainText('Find on page');
  await expect(activity).toContainText('https://example.com/docs');
  await expect(activity).not.toContainText(/Hidden fixture|private=|javascript:|Unsupported update/);
  await expect(chat.locator('.codex-sidebar-exchange').filter({ hasText: 'Answer: No web' })
    .getByRole('list', { name: 'Web activity' })).toHaveCount(0);
});

test('failed and stopped web calls show terminal states and keep prompt recovery', async ({ desk }) => {
  const { chat, gate } = await openWebChat(desk);
  const input = chat.getByRole('textbox', { name: 'Message' });
  const activity = chat.getByRole('list', { name: 'Web activity' });
  const working = chat.locator('.codex-sidebar-working');

  await input.fill('Fail web');
  await expect(chat.getByRole('button', { name: 'Send' })).toBeEnabled();
  await input.press('Enter');
  await expect(activity.getByText('In progress', { exact: true })).toBeVisible();
  await expect(working).toBeVisible();
  await writeFile(gate, '');
  await expect(activity.getByText('Failed', { exact: true })).toBeVisible();
  await expect(chat.getByRole('status')).toContainText('couldn’t complete');
  await expect(working).toHaveCount(0);
  await expect(input).toHaveText('Fail web');
  await rm(gate);

  await input.fill('Stop web');
  await input.press('Enter');
  await expect(activity.getByText('In progress', { exact: true })).toBeVisible();
  await expect(working).toBeVisible();
  await input.fill('Still queued');
  await input.press('Enter');
  await chat.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(activity.getByText('Interrupted', { exact: true })).toBeVisible();
  await expect(activity.getByText('In progress', { exact: true })).toHaveCount(0);
  await expect(chat.getByRole('status')).toHaveText('Stopped.');
  await expect(working).toHaveCount(0);
  await expect(chat.getByRole('list', { name: 'Queued prompts' })).toHaveCount(0);
  await expect(input).toHaveText('Still queued');
});
