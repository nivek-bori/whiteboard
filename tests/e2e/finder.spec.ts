import { test, expect } from '@playwright/test';
import { chromium, type Browser } from 'playwright';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { appBundle, binary, disk, templateFile } from './desktop';

const exec = promisify(execFile);

// open(1) sends the same open-document Apple event as Finder. CDP observes only
// the temporary test profile that this test launched.
test('macOS LaunchServices opens documents cold and warm, saves and reopens offline',async()=>{
  test.skip(process.platform !== 'darwin','Finder document association requires macOS');
  const dir=await mkdtemp(path.join(os.tmpdir(),'whiteboard-finder-'));
  const profile=path.join(dir,'test-profile'); await mkdir(profile);
  const first=path.join(dir,'first.whiteboard'),second=path.join(dir,'second.whiteboard');
  let browser:Browser|undefined;
  try {
    const graph=await disk(templateFile); graph.boxes.claim.text='Agent edit while closed';
    await writeFile(first,JSON.stringify(graph));
    graph.boxes.claim.text='Opened in a running window';
    await writeFile(second,JSON.stringify(graph));
    await exec('/usr/bin/open',['-n','-a',appBundle,first,'--args','--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']);
    let port=0;
    await expect.poll(async()=>{
      try {port=Number((await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);} catch {}
      return port;
    },{timeout:12000}).toBeGreaterThan(0);
    browser=await chromium.connectOverCDP('http://127.0.0.1:'+port);
    const context=browser.contexts()[0]; await context.setOffline(true);
    const page=context.pages()[0]||await context.waitForEvent('page');
    await expect(page.locator('[data-box-id="claim"]')).toHaveText(/Agent edit while closed/);
    await exec('/usr/bin/open',['-a',appBundle,second]);
    const claim=page.locator('[data-box-id="claim"]');
    await expect(claim).toHaveText(/Opened in a running window/);
    // Finder activation and fitting the incoming graph can finish after the
    // first label appears. Target its stable bounds in the foreground window.
    await page.bringToFront();
    await claim.dblclick({timeout:5000});
    await page.getByRole('textbox',{name:'Edit text'}).fill('Saved offline',{timeout:5000});
    await page.keyboard.press('Meta+Enter');
    await expect.poll(async()=> (await disk(second)).boxes.claim.text).toBe('Saved offline');
    await exec('/usr/bin/open',['-a',appBundle,first]);
    await expect(claim).toHaveText(/Agent edit while closed/);
    await exec('/usr/bin/open',['-a',appBundle,second]);
    await expect(claim).toHaveText(/Saved offline/);
  } finally {
    await browser?.close();
    // A macOS app may stay active without a window. Terminate only our own
    // packaged test process, identified by its executable and unique profile.
    const {stdout}=await exec('/bin/ps',['-axww','-o','pid=,command=']);
    for(const line of stdout.split('\n')) {
      const match=/^\s*(\d+)\s+(.*)$/.exec(line);
      if(match && match[2].startsWith(binary+' ') && match[2].includes('--user-data-dir='+profile)) {
        try {process.kill(Number(match[1]),'SIGTERM');} catch {}
      }
    }
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});
