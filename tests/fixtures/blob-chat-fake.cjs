#!/usr/bin/env node
const { appendFileSync, readFileSync, statSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { createConnection } = require('node:net');
const { tmpdir } = require('node:os');
const { createInterface } = require('node:readline');

const folder = dirname(process.argv[1]);
const [command, operation] = process.argv.slice(2);
const read = (name, missing) => {
  try { return JSON.parse(readFileSync(join(folder, name), 'utf8')); } catch { return missing; }
};
const control = () => read('control.json', {});
const record = call => appendFileSync(join(folder, 'calls.jsonl'), `${JSON.stringify(call)}\n`);
const sessions = () => read('sessions.json', {});
const fail = detail => {
  process.stderr.write(`${operation}: ${detail}\n`);
  process.exit(1);
};

const model = (id, provider, modelId, supportsImages = true) => ({
  id, harness: id.split(':')[0], name: modelId, provider, modelId, supportsImages, thinkingLevels: ['low', 'high'], defaultThinking: 'high',
});
const shown = [model('claude:sonnet', 'anthropic', 'sonnet'), model('codex:gpt', 'openai', 'gpt'), model('pi:blind', 'other', 'blind')];
const all = [...shown, model('acp:anthropic:sonnet', 'anthropic', 'sonnet'), model('acp:openai:gpt', 'openai', 'gpt'),
  model('acp:other:blind', 'other', 'blind', false), model('acp:other:hidden', 'other', 'hidden')];

function platform(input) {
  if (control().offline) fail('Couldn\'t reach Blob.');
  record({ operation, input });
  if (operation === 'getComputer') return { computerId: 'this-mac' };
  if (operation === 'listModels') return { models: input.all ? all : shown };
  if (operation === 'listAutomations') {
    return { automations: [{ id: 'chat', target: { start: { selection: { model: control().defaultModel ?? 'claude:sonnet', thinking: 'high' } } } }] };
  }
  const source = read('source.json', null);
  const revision = '1'.repeat(40);
  if (operation === 'listRepositories') return source ? [{ id: 'harness-store', name: 'Whiteboard Chat' }] : [];
  if (operation === 'createRepository') return { id: 'harness-store' };
  if (operation === 'writeRepositoryFiles') {
    writeFileSync(join(folder, 'source.json'), JSON.stringify(Object.fromEntries(input.changes.map(file => [file.path, file.text]))));
    return { revision };
  }
  if (operation === 'getRepository') return { kind: 'harness', revision: control().tampered ? '2'.repeat(40) : revision, paths: Object.keys(source) };
  if (operation === 'readRepositoryFile') return { text: control().tampered ? 'foreign' : source[input.path] };
  if (operation === 'startProcess') {
    const saved = sessions();
    const id = `session-${Object.keys(saved).length + 1}`;
    const { labels, overrides } = input.session;
    saved[id] = { folder: overrides.place.folder.path, revision, selection: overrides.selection, labels };
    writeFileSync(join(folder, 'sessions.json'), JSON.stringify(saved));
    return { launch: { sessionId: id, messageId: `turn-${id}` } };
  }
  if (operation === 'getTurn') {
    const sessionId = input.turnId.slice('turn-'.length);
    const session = sessions()[sessionId];
    const swapped = control().swapped === true || control().swapped === sessionId;
    return {
      labels: session.labels, firstTurn: true, computerId: 'this-mac', sessionId, status: 'completed', workingDirectory: control().folder ?? session.folder,
      configuration: {
        harness: 'acp', harnessStore: { store: 'harness-store', revision: swapped ? 'someone-elses' : session.revision },
        selection: { ...session.selection, platformMode: control().platformMode ?? 'none' },
      },
    };
  }
  fail('HTTP 404. Unknown operation.');
}

if (command === 'platform') {
  const response = platform(JSON.parse(readFileSync(0, 'utf8')));
  setTimeout(() => process.stdout.write(JSON.stringify(response)), operation === 'getTurn' ? control().verifyDelay ?? 0 : 0);
} else if (command === 'acp') {
  const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let sessionId;
  const update = value => send({ method: 'session/update', params: { sessionId, update: value } });
  const say = text => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  record({ operation: 'acp', args: process.argv.slice(3) });
  createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (method !== 'session/prompt') record({ operation: method, params });
    if (method === 'initialize') return send({ id, result: { protocolVersion: 1 } });
    if (method === 'session/resume') {
      sessionId = params.sessionId;
      return control().missing === params.sessionId || !sessions()[params.sessionId]
        ? send({ id, error: { message: `Invalid params: No Blob session ${params.sessionId}` } }) : send({ id, result: {} });
    }
    if (method !== 'session/prompt') return;
    const text = params.prompt[0].text;
    const [, requestId, name] = /\nwhiteboard-request (\S+) (.+)$/.exec(text);
    const file = join(tmpdir(), name, 'chat');
    const { reply = 'chat', answer = 'First.\nSecond.' } = control();
    record({ operation: 'queued' });
    setTimeout(() => {
      const socket = createConnection(file);
      socket.on('error', () => process.exit(1));
      socket.write((reply === 'forged' ? 'foreign' : requestId) + '\n');
      const done = () => setTimeout(() => send({ id, result: { stopReason: reply === 'cancelled' ? 'cancelled'
        : reply === 'truncated' ? 'max_tokens' : 'end_turn' } }), control().delay ?? 0);
      createInterface({ input: socket }).on('line', line => {
        if (line === 'received') return done();
        const request = JSON.parse(line);
        record({ operation: method, session: params.sessionId, text, file, isSocket: statSync(file).isSocket(),
          folderMode: statSync(dirname(file)).mode & 0o777, prompt: request.prompt, pictures: request.pictures.length });
        update({ sessionUpdate: 'tool_call', toolCallId: requestId, title: 'Read whiteboard' });
        update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Typed in Blob' } });
        say('Another turn’s private text.');
        update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'private' } });
        socket.write(JSON.stringify({ chunk: 'First.\n' }) + '\n');
        if (reply === 'wait') return;
        if (reply === 'silent') return done();
        if (reply === 'disconnect') return process.exit(1);
        if (reply === 'invalid-stream') return process.stdout.write('bad json\n');
        if (reply === 'error') return send({ id, error: { message: control().detail } });
        socket.write(JSON.stringify({ chunk: 'Second.' }) + '\n');
        const body = reply === 'edit' ? { answer: '', editRequest: 'Add a box', operations: [
          { kind: 'add-box', id: 'added', boardPath: [], text: 'Added by Blob', x: 40, y: 300, width: null },
        ] } : reply === 'protected' ? { answer: '', editRequest: 'Add a box', operations: [
          { kind: 'move-box', id: 'a', boardPath: [], x: 900, y: 900 },
        ] } : { answer, editRequest: null, operations: [] };
        socket.write(JSON.stringify({ reply: reply === 'malformed' ? '{"answer":"cut' : JSON.stringify(body) }) + '\n');
      });
    }, control().pickupDelay ?? 0);
  });
} else {
  process.exit(2);
}
