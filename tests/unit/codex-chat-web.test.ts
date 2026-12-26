import { chmod, copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initCodexChat } from '../../src/main/codex-chat';
import { codexChatIpc, maxCodexWebItems, type CodexWebProgress } from '../../src/shared/codex-chat';
import { checkedWorkspaceChat } from '../../src/shared/workspace-session';

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const { handlers } = vi.hoisted(() => ({ handlers: new Map<string, Handler>() }));
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
  dialog: {},
}));

const fixture = fileURLToPath(new URL('../fixtures/codex-chat-web-fake.cjs', import.meta.url));

describe('Codex web progress relay', () => {
  const token = 'document';
  const push = vi.fn<(channel: string, value: CodexWebProgress) => void>();
  const frame = { isDestroyed: vi.fn(() => false), send: push };
  const event = { senderFrame: frame } as unknown as IpcMainInvokeEvent;
  let userData: string;
  let binary: string;
  let reset: ReturnType<typeof initCodexChat>['reset'];
  let closed: boolean;

  function call(channel: string, ...args: unknown[]) {
    return handlers.get(channel)!(event, token, ...args);
  }

  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), 'wb-web-progress-'));
    binary = join(userData, 'fixture.cjs');
    await copyFile(fixture, binary);
    await chmod(binary, 0o700);
    await writeFile(join(userData, 'codex-chat.json'), JSON.stringify({ binary }));
    push.mockReset();
    frame.isDestroyed.mockReset().mockReturnValue(false);
    closed = false;
    ({ reset } = initCodexChat({
      userData, window: () => null, trusted: candidate => candidate === event,
      document: () => closed ? null : { token, board: { schemaVersion: 1, boxes: {}, arrows: {} },
        revision: 0, generation: 0, blocked: false, path: null },
      applyEdit: async () => false,
    }));
    await expect(call(codexChatIpc.connect)).resolves.toMatchObject({ state: 'ready' });
  });

  afterEach(async () => {
    reset();
    handlers.clear();
    await rm(userData, { recursive: true, force: true });
  });

  it('relays chunked Unicode progress before the structured reply and projects only public fields', async () => {
    const requestId = randomUUID();
    const pending = call(codexChatIpc.send, 'Use web', { requestId });
    await vi.waitFor(() => expect(push).toHaveBeenCalledOnce());
    expect(push).toHaveBeenCalledWith(codexChatIpc.webProgress, {
      token, requestId, item: { id: 'item_1', action: 'search', status: 'in_progress', detail: 'Café lookup' },
    });
    await writeFile(`${binary}.release`, '');
    await expect(pending).resolves.toEqual({ kind: 'answer', text: 'Answer: Use web' });
    expect(push.mock.calls.map(([, progress]) => progress)).toEqual([
      { token, requestId, item: { id: 'item_1', action: 'search', status: 'in_progress', detail: 'Café lookup' } },
      { token, requestId, item: { id: 'item_1', action: 'search', status: 'completed', detail: 'Café lookup' } },
      { token, requestId, item: { id: 'item_2', action: 'open_page', status: 'completed', detail: 'https://example.com/docs' } },
      { token, requestId, item: { id: 'item_3', action: 'find_in_page', status: 'completed', detail: 'https://example.com/docs' } },
      { token, requestId, item: { id: 'item_4', action: 'open_page', status: 'completed' } },
    ]);
  });

  it('flushes the final unterminated event and survives a throwing progress callback', async () => {
    push.mockImplementation(() => { throw new Error('Frame became unavailable'); });
    const requestId = randomUUID();
    await expect(call(codexChatIpc.send, 'Final web line', { requestId }))
      .resolves.toEqual({ kind: 'answer', text: 'Answer: Final web line' });
    expect(push).toHaveBeenCalledWith(codexChatIpc.webProgress, {
      token, requestId, item: { id: 'item_1', action: 'search', status: 'completed', detail: 'Final search' },
    });
    await expect(call(codexChatIpc.send, 'No web', { requestId: randomUUID() }))
      .resolves.toEqual({ kind: 'answer', text: 'Answer: No web' });
    expect(push).toHaveBeenCalledOnce();
  });

  it('caps new items and details while allowing admitted items to complete', async () => {
    const requestId = randomUUID();
    await expect(call(codexChatIpc.send, 'Web limit', { requestId })).resolves.toMatchObject({ kind: 'answer' });
    const updates = push.mock.calls.map(([, progress]) => progress);
    expect(updates).toHaveLength(maxCodexWebItems + 2);
    expect(updates.filter(progress => 'truncated' in progress)).toEqual([{ token, requestId, truncated: true }]);
    expect(updates[1]).toMatchObject({ item: { detail: 'a'.repeat(499) + '…' } });
    expect(updates.at(-1)).toMatchObject({ item: { status: 'completed', id: 'item_1' } });
  });

  it.each(['stop', 'reset', 'close', 'destroy'] as const)('rejects late progress after %s', async (action) => {
    const pending = call(codexChatIpc.send, 'Use web', { requestId: randomUUID() });
    await vi.waitFor(() => expect(push).toHaveBeenCalledOnce());
    if (action === 'stop') call(codexChatIpc.stop);
    else if (action === 'reset') reset(token);
    else if (action === 'close') closed = true;
    else frame.isDestroyed.mockReturnValue(true);
    await writeFile(`${binary}.release`, '');
    await expect(pending).resolves.toMatchObject({ kind: action === 'destroy' ? 'answer' : 'stopped' });
    expect(push).toHaveBeenCalledOnce();
  });

  it('rejects a malformed request ID before sending', async () => {
    await expect(call(codexChatIpc.send, 'Use web', { requestId: 'not-a-uuid' })).resolves.toMatchObject({ kind: 'error' });
    expect(push).not.toHaveBeenCalled();
  });
});

it('retains only bounded terminal web metadata when remounting the conversation', () => {
  const restored = checkedWorkspaceChat({ branches: [[{
    id: 1, question: 'Question', answer: 'Answer',
    webActivity: { items: [
      { id: 'item_1', action: 'search', status: 'completed', detail: 'a'.repeat(510), results: ['hidden'] },
      { id: 'item_1', action: 'search', status: 'completed', detail: 'duplicate' },
      { id: 'item_2', action: 'open_page', status: 'in_progress' },
      { id: 'item_3', action: 'command_execution', status: 'completed' },
    ] },
  }]] });
  expect(restored?.branches[0][0].webActivity).toEqual({
    items: [{ id: 'item_1', action: 'search', status: 'completed', detail: 'a'.repeat(499) + '…' }],
  });
});
