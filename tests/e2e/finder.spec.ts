import { test, expect } from '@playwright/test';
import { chromium, type Browser } from 'playwright';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { appBundle as packagedAppBundle, disk, templateFile } from './desktop';

const exec = promisify(execFile);

test('macOS LaunchServices opens documents in separate windows and focuses already-open files', async () => {
  test.skip(process.platform !== 'darwin', 'Finder document association requires macOS');
  test.setTimeout(60_000);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'whiteboard-finder-'));
  const appBundle = path.join(dir, 'Finder Check.app');
  const binary = path.join(appBundle, 'Contents/MacOS/Whiteboard');
  const profile = path.join(dir, 'test-profile');
  const first = path.join(dir, 'first.whiteboard'), second = path.join(dir, 'second.whiteboard');
  let browser: Browser | undefined;
  try {
    await exec('/usr/bin/ditto', [packagedAppBundle, appBundle]);
    await exec('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleIdentifier local.whiteboard.finder-test.' + crypto.randomUUID(), path.join(appBundle, 'Contents/Info.plist')]);
    await exec('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', appBundle]);
    await mkdir(profile);
    const graph = await disk(templateFile);
    graph.boxes.claim.text = 'First window stays open';
    await writeFile(first, JSON.stringify(graph));
    graph.boxes.claim.text = 'Opened in a new window';
    await writeFile(second, JSON.stringify(graph));
    await exec('/usr/bin/open', ['-n', '-a', appBundle, first, '--args', '--user-data-dir=' + profile, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']);
    let port = 0;
    await expect.poll(async () => {
      try { port = Number((await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); } catch {}
      return port;
    }, { timeout: 12000 }).toBeGreaterThan(0);
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
    const context = browser.contexts()[0];
    await context.setOffline(true);
    const firstPage = context.pages()[0] || await context.waitForEvent('page');
    await expect(firstPage.locator('[data-box-id="claim"]')).toHaveText(/First window stays open/);
    const opened = context.waitForEvent('page');
    await exec('/usr/bin/open', ['-a', appBundle, second]);
    const secondPage = await opened;
    const claim = secondPage.locator('[data-box-id="claim"]');
    await expect(claim).toHaveText(/Opened in a new window/);
    await expect(firstPage.locator('[data-box-id="claim"]')).toHaveText(/First window stays open/);
    expect(context.pages()).toHaveLength(2);
    await secondPage.bringToFront();
    await claim.dblclick({ timeout: 5000 });
    await secondPage.getByRole('textbox', { name: 'Edit text' }).fill('Saved offline', { timeout: 5000 });
    await secondPage.keyboard.press('Meta+Enter');
    await expect.poll(async () => (await disk(second)).boxes.claim.text).toBe('Saved offline');
    await exec('/usr/bin/open', ['-a', appBundle, first]);
    await expect(firstPage.locator('[data-pane-id]')).toHaveAttribute('data-active', 'true');
    await exec('/usr/bin/open', ['-a', appBundle, second]);
    await expect(claim).toHaveText(/Saved offline/);
    expect(context.pages()).toHaveLength(2);
  } finally {
    await browser?.close();
    const { stdout } = await exec('/bin/ps', ['-axww', '-o', 'pid=,command=']);
    for (const line of stdout.split('\n')) {
      const match = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (match && match[2].startsWith(binary + ' ') && match[2].includes('--user-data-dir=' + profile)) {
        try { process.kill(Number(match[1]), 'SIGTERM'); } catch {}
      }
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
