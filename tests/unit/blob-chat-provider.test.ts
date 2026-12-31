import { existsSync, readFileSync } from 'node:fs';
import { chmod, copyFile, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBlobModelPreferences, probeBlob, runBlobTurn, type BlobInstallation, type BlobRequest,
} from '../../src/main/blob-chat-provider';
import { initCodexChat } from '../../src/main/codex-chat';
import { addImage, useImageFolder } from '../../src/main/image-store';
import { codexChatIpc } from '../../src/shared/codex-chat';
import { cliChoice } from '../../src/shared/model-choice';
import { png } from '../fixtures/image-bytes';

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const handlers = vi.hoisted(() => new Map<string, Handler>());
vi.mock('electron', () => ({ ipcMain: { handle: (key: string, handler: Handler) => handlers.set(key, handler) } }));

describe('Blob chat', () => {
  let dir: string;
  let request: BlobRequest;
  let cli: BlobInstallation;
  let controller: AbortController;
  const control = (value: object) => writeFile(join(dir, 'control.json'), JSON.stringify(value));
  const calls = (operation: string) => readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n')
    .map(row => JSON.parse(row)).filter(call => call.operation === operation);
  const send = (partial: Partial<BlobRequest> = {}, progress?: (value: string) => void) =>
    runBlobTurn(cli, { ...request, ...partial }, controller.signal, progress);

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'whiteboard-blob-test-')));
    const binary = join(dir, 'blob');
    await copyFile('tests/fixtures/blob-chat-fake.cjs', binary);
    await chmod(binary, 0o700);
    vi.stubEnv('PATH', dir + delimiter + process.env.PATH);
    controller = new AbortController();
    request = { userData: dir, file: join(dir, 'Fixture.whiteboard'), boardPath: [], question: 'What is this?',
      prompt: 'Only this board', pictures: [], choice: cliChoice, stillCurrent: () => true };
    await writeFile(request.file, 'fixture');
    cli = (await probeBlob()).installation!;
    expect(cli.computerId).toBe('this-mac');
  });

  afterEach(async () => {
    controller.abort();
    useImageFolder(undefined);
    handlers.clear();
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it('pins the computer, board folder and tool-free runner, streams only this turn, and resumes by board and branch', async () => {
    const progress: string[] = [];
    const promptText = 'First\u2028Second\u2029Third';
    expect(await send({ question: promptText, prompt: promptText }, text => progress.push(text))).toMatchObject({ kind: 'proposal', proposal: { answer: 'First.\nSecond.' } });
    expect(progress).toEqual(['', 'First.\n', 'First.\nSecond.']);
    const launch = calls('startProcess')[0].input;
    expect(launch).toMatchObject({ session: { overrides: {
      place: { kind: 'computer', computerId: 'this-mac', folder: { path: dir } }, harness: { store: 'harness-store' },
      selection: { model: 'acp:anthropic:sonnet', thinking: 'high' }, blob: false, asks: false,
    } }, access: { things: [] } });
    expect(calls('acp')[0].args).toEqual(['--computer', 'this-mac']);
    const prompt = calls('session/prompt')[0];
    expect(prompt).toMatchObject({ isSocket: true, folderMode: 0o700, prompt: promptText });
    expect(existsSync(prompt.file)).toBe(false);
    cli = (await probeBlob()).installation!;
    for (const partial of [{}, { boardPath: ['inner'] }, { branch: 1 }, {}]) expect((await send(partial)).kind).toBe('proposal');
    expect(calls('session/prompt').map(call => call.session)).toEqual(['session-1', 'session-1', 'session-2', 'session-3', 'session-1']);
    expect(calls('createRepository')).toHaveLength(1);
    expect(readFileSync(join(dir, 'blob-chat.json'), 'utf8')).not.toContain(request.prompt);
  });

  it('recovers a deleted session once and does not resume a different board from a swapped cache', async () => {
    await send();
    await control({ missing: 'session-1' });
    expect((await send()).kind).toBe('proposal');
    await send({ boardPath: ['sub'] });
    const file = join(dir, 'blob-chat.json');
    const state = JSON.parse(readFileSync(file, 'utf8'));
    const [main, sub] = Object.keys(state);
    state[main] = state[sub];
    await writeFile(file, JSON.stringify(state));
    expect((await send()).kind).toBe('proposal');
    expect(calls('session/prompt').map(call => call.session)).toEqual(['session-1', 'session-2', 'session-3', 'session-4']);
  });

  it.each([{ swapped: true }, { platformMode: 'full' }, { folder: '/wrong' }, { tampered: true }])
    ('withholds context on failed launch verification %j', async value => {
      await control(value);
      expect(await send()).toMatchObject({ kind: 'error' });
      expect(calls('session/prompt')).toHaveLength(0);
    });

  it('does not start a second message in the same chat and stops only the owned request', async () => {
    await control({ reply: 'wait' });
    const progress = vi.fn();
    const first = send({}, progress);
    await expect.poll(() => progress.mock.calls.length).toBe(2);
    expect(await send()).toMatchObject({ kind: 'error', detail: expect.stringContaining('already waiting') });
    const { file } = calls('session/prompt')[0];
    controller.abort();
    expect(await first).toEqual({ kind: 'stopped' });
    expect(existsSync(file)).toBe(false);
    expect(calls('session/cancel')).toHaveLength(0);
    await control({});
    controller = new AbortController();
    expect((await send()).kind).toBe('proposal');
  });

  it('resumes and rechecks a first launch stopped during verification', async () => {
    await control({ verifyDelay: 2500 });
    const first = send();
    await expect.poll(() => calls('getTurn').length).toBe(1);
    controller.abort();
    expect(await first).toEqual({ kind: 'stopped' });
    await control({});
    controller = new AbortController();
    expect((await send()).kind).toBe('proposal');
    expect(calls('startProcess')).toHaveLength(1);
    expect(calls('getTurn')).toHaveLength(2);
  });

  it('never releases the board or image after permission changes while queued in Blob', async () => {
    let allowed = true;
    await control({ pickupDelay: 450 });
    const pending = send({ pictures: [Buffer.from('fixture')], stillCurrent: () => allowed });
    await expect.poll(() => calls('queued').length).toBe(1);
    allowed = false;
    expect(await pending).toMatchObject({ kind: 'error', detail: expect.stringContaining('changed') });
    expect(calls('session/prompt')).toHaveLength(0);
  });

  it.each(['forged', 'malformed', 'invalid-stream', 'silent', 'disconnect', 'truncated', 'error'])('fails closed on %s', async reply => {
    await control({ reply, detail: 'private diagnostics' });
    const turn = await send();
    expect(turn.kind).toBe('error');
    expect(JSON.stringify(turn)).not.toContain('private');
    expect(readFileSync(request.file, 'utf8')).toBe('fixture');
  });

  it('offers only visible image-capable models, persists a valid choice, and fails closed on unsuitable defaults and offline', async () => {
    const prefs = createBlobModelPreferences(dir);
    expect((await prefs.list()).options.map(option => option.name)).toEqual(['Blob default', 'sonnet', 'gpt']);
    expect(() => prefs.select({ model: 'acp:other:blind', effort: null })).toThrow();
    const choice = { model: 'acp:openai:gpt', effort: 'low' };
    prefs.select(choice);
    expect(createBlobModelPreferences(dir).current()).toEqual(choice);
    await control({ defaultModel: 'pi:blind' });
    expect((await send()).kind).toBe('error');
    expect((await send({ choice })).kind).toBe('proposal');
    expect(calls('startProcess')[0].input.session.overrides.selection).toEqual({ model: choice.model, thinking: 'low' });
    await control({ offline: true });
    expect((await probeBlob()).connection.state).toBe('unavailable');
    expect((await send()).kind).toBe('error');
    expect(calls('session/prompt')).toHaveLength(1);
  });

  it('honors protected objects and holds image payloads when permission changes during setup', async () => {
    useImageFolder(join(dir, 'images'));
    const photo = await addImage(png(30, 20));
    const hidden = await addImage(png(16, 16, 255, 5));
    const board = { schemaVersion: 1 as const, arrows: {}, boxes: {
      a: { x: 0, y: 0, text: 'Protected', aiProtected: true },
      p: { x: 10, y: 10, text: 'Pic', image: { id: photo.id, w: 30, h: 20 }, aiProtected: false },
      h: { x: 60, y: 60, text: 'Hidden', image: { id: hidden.id, w: 16, h: 16 }, aiProtected: true },
    } };
    const applyEdit = vi.fn();
    const doc = { board, token: 'first', blocked: false, revision: 0, generation: 0, path: request.file };
    initCodexChat({ userData: dir, provider: () => 'blob', window: () => null, document: () => doc, trusted: () => true, applyEdit });
    const ipc = (key: string, ...args: unknown[]) => handlers.get(key)!({} as IpcMainInvokeEvent, 'first', ...args);
    await ipc(codexChatIpc.connect);
    await control({ reply: 'protected' });
    expect(await ipc(codexChatIpc.send, 'Add a box')).toMatchObject({ kind: 'error', detail: expect.stringMatching(/protect|prohibit/i) });
    const prompt = calls('session/prompt')[0];
    expect(prompt.pictures).toBe(1);
    expect(prompt.prompt).toContain('Attached pictures, in order: 1 = p');
    expect(prompt.prompt).not.toContain(hidden.id);
    expect(prompt.prompt).not.toContain(photo.id);
    const running = ipc(codexChatIpc.send, 'Next');
    await expect.poll(() => calls('listModels').length).toBe(2);
    board.boxes.p.aiProtected = true;
    expect(await running).toMatchObject({ kind: 'error' });
    expect(calls('session/prompt')).toHaveLength(1);
    expect(applyEdit).not.toHaveBeenCalled();
  });
});
