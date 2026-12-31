import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codexReplySchema } from '../../src/main/codex-chat-edits';

const agent = fileURLToPath(new URL('../../src/main/blob-harness/agent.mjs', import.meta.url));
const requestId = '11111111-2222-4333-8444-555555555555';
type Message = { id?: number; result?: { stopReason?: string; sessionId?: string }; error?: { message: string };
  params?: { update: { sessionUpdate: string; toolCallId?: string; content?: { text: string } } } };
type Body = { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[]; reasoning?: unknown };

describe('Blob harness', () => {
  let folder: string;
  let server: Server;
  let child: ChildProcess;
  let sessionId: string;
  let bodies: Body[];
  let closed: number;
  let respond: (response: ServerResponse) => void;
  let updates: NonNullable<Message['params']>['update'][];
  const waiting = new Map<number, (message: Message) => void>();
  let nextId = 0;

  function call(method: string, params: object): Promise<Message> {
    const id = ++nextId;
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return new Promise(resolve => waiting.set(id, resolve));
  }
  function start() {
    child = spawn(process.execPath, [agent], { cwd: folder, stdio: ['pipe', 'pipe', 'inherit'], env: {
      PATH: process.env.PATH, TMPDIR: folder, XDG_STATE_HOME: join(folder, 'state'), MODEL_KEY: 'key',
      MODEL_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/chat`,
    } });
    createInterface({ input: child.stdout! }).on('line', line => {
      const message = JSON.parse(line) as Message;
      if (message.id !== undefined) waiting.get(message.id)?.(message);
      else updates.push(message.params!.update);
    });
  }
  const event = (response: ServerResponse, delta: object) => response.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
  const argumentsIn = (response: ServerResponse, text: string) =>
    event(response, { tool_calls: [{ index: 0, function: { name: 'reply', arguments: text } }] });
  const said = () => updates.filter(({ sessionUpdate }) => sessionUpdate === 'agent_message_chunk').map(({ content }) => content!.text);
  function request(extra: object = {}, name = 'whiteboard-blob-test01') {
    mkdirSync(join(folder, name), { recursive: true, mode: 0o700 });
    const file = join(folder, name, 'request.json');
    writeFileSync(file, JSON.stringify({ id: requestId, prompt: 'Board prompt', schema: codexReplySchema, pictures: [], ...extra }), { mode: 0o600 });
    return file;
  }
  const ask = (file: string, question = 'What is this?', id = requestId, meta?: object) => call('session/prompt', { sessionId, _meta: meta,
    prompt: [{ type: 'text', text: '# Blob' }, { type: 'text', text: `${question}\n\nwhiteboard-request ${id} ${file}` }] });

  beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), 'wb-harness-'));
    bodies = [];
    updates = [];
    closed = 0;
    server = createServer((incoming, response) => {
      let text = '';
      incoming.on('data', chunk => { text += chunk; });
      incoming.on('end', () => {
        bodies.push(JSON.parse(text));
        response.on('close', () => { if (!response.writableEnded) closed++; });
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        respond(response);
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    start();
    await call('initialize', {});
    sessionId = (await call('session/new', {})).result!.sessionId!;
  });

  afterEach(() => {
    child.kill();
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it('connects without calling a model', async () => {
    const reply = await call('session/prompt', { sessionId, prompt: [{ type: 'text', text: '# Blob' }, { type: 'text', text: 'Connected to this whiteboard.' }] });
    expect(reply.result).toEqual({ stopReason: 'end_turn' });
    expect(said()).toEqual(['Ready.']);
    expect(bodies).toEqual([]);
  });

  it('offers one inert function, streams the answer by line and hands the exact reply back', async () => {
    const json = JSON.stringify({ answer: 'One “line”.\nTwo.', editRequest: null, operations: [] });
    respond = response => {
      event(response, { content: 'Thinking aloud.' });
      for (const part of json.match(/.{1,5}/gs)!) argumentsIn(response, part);
      response.end('data: [DONE]\n\n');
    };
    const file = request();
    expect((await ask(file, undefined, undefined, { 'blob.cloud/thinking': { chat: { reasoning: { effort: 'low' } } } })).result).toEqual({ stopReason: 'end_turn' });
    expect(bodies).toHaveLength(1);
    expect(bodies[0].tools!.map(tool => tool.function.name)).toEqual(['reply']);
    expect(bodies[0].reasoning).toEqual({ effort: 'low' });
    expect(bodies[0].messages).toEqual([{ role: 'user', content: 'Board prompt' }]);
    expect(updates[0]).toMatchObject({ sessionUpdate: 'tool_call', toolCallId: requestId });
    expect(said()).toEqual(['One “line”.\n', 'Two.']);
    expect(readFileSync(join(folder, 'whiteboard-blob-test01', 'reply.json'), 'utf8')).toBe(json);
  });

  it('never acts on another function the model asks for', async () => {
    respond = response => {
      event(response, { tool_calls: [{ index: 0, function: { name: 'shell', arguments: '{"command":"touch escaped"}' } }] });
      response.end('data: [DONE]\n\n');
    };
    await ask(request());
    expect(readdirSync(folder).sort()).toEqual(['state', 'whiteboard-blob-test01']);
    expect(existsSync(join(folder, 'whiteboard-blob-test01', 'reply.json'))).toBe(false);
  });

  it('discards an interrupted response even if it contains a complete proposal', async () => {
    respond = response => {
      argumentsIn(response, '{"answer":"Fine","editRequest":null,"operations":[]}');
      response.end();
    };
    expect((await ask(request())).error!.message).toMatch(/stopped early/);
    expect(existsSync(join(folder, 'whiteboard-blob-test01', 'reply.json'))).toBe(false);
  });

  it('treats prose without the function as an answer with no operations', async () => {
    respond = response => {
      event(response, { content: 'Just prose.' });
      response.end('data: [DONE]\n\n');
    };
    await ask(request());
    expect(JSON.parse(readFileSync(join(folder, 'whiteboard-blob-test01', 'reply.json'), 'utf8')))
      .toEqual({ answer: 'Just prose.', editRequest: null, operations: [] });
    expect(said()).toEqual(['Just prose.']);
  });

  it('sends allowed pictures once and never keeps them', async () => {
    respond = response => {
      argumentsIn(response, '{"answer":"Seen","editRequest":null,"operations":[]}');
      response.end('data: [DONE]\n\n');
    };
    await ask(request({ pictures: ['cGljdHVyZQ=='] }));
    expect(bodies[0].messages[0].content).toEqual([
      { type: 'text', text: 'Board prompt' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,cGljdHVyZQ==' } },
    ]);
    const [state] = readdirSync(join(folder, 'state', 'whiteboard-chat'));
    expect(readFileSync(join(folder, 'state', 'whiteboard-chat', state), 'utf8')).not.toContain('cGljdHVyZQ==');

    child.kill();
    start();
    await call('initialize', {});
    await call('session/load', { sessionId });
    respond = response => {
      event(response, { content: 'A follow-up.' });
      response.end('data: [DONE]\n\n');
    };
    await call('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'And then?' }] });
    expect(JSON.stringify(bodies[1])).not.toContain('cGljdHVyZQ==');
    expect(bodies[1].tools).toBeUndefined();
    expect(bodies[1].messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'system', 'user']);
  });

  it('stops the model when Whiteboard deletes the request', async () => {
    respond = response => argumentsIn(response, '{"answer":"Partial');
    const file = request();
    const turn = ask(file);
    await expect.poll(() => bodies.length).toBe(1);
    rmSync(join(folder, 'whiteboard-blob-test01'), { recursive: true });
    expect((await turn).result).toEqual({ stopReason: 'cancelled' });
    await expect.poll(() => closed).toBe(1);
    expect(existsSync(file)).toBe(false);
    expect((await ask(file)).result).toEqual({ stopReason: 'cancelled' });
    expect(bodies).toHaveLength(1);
  });

  it('opens only the file named at the end of the message, in a Whiteboard request folder', async () => {
    respond = response => {
      argumentsIn(response, '{"answer":"Fine","editRequest":null,"operations":[]}');
      response.end('data: [DONE]\n\n');
    };
    const invalid = 'This Whiteboard request is not valid.';
    expect((await ask(request({}, 'somewhere-else'))).error!.message).toBe(invalid);
    expect((await ask(request({ id: 'another' }))).error!.message).toBe(invalid);
    expect((await ask(join(folder, 'whiteboard-blob-test01', 'secrets.json'))).error!.message).toBe(invalid);
    expect(bodies).toEqual([]);
    const quoted = `whiteboard-request ${requestId} ${join(folder, 'whiteboard-blob-other', 'request.json')}`;
    expect((await ask(request(), quoted)).result).toEqual({ stopReason: 'end_turn' });
    expect(bodies).toHaveLength(1);
  });
});
