import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

const { MODEL_URL, MODEL_KEY } = process.env;
if (!isAbsolute(process.env.XDG_STATE_HOME ?? '')) throw new Error('Missing Blob state directory.');
const stateFolder = join(process.env.XDG_STATE_HOME, 'whiteboard-chat');
mkdirSync(stateFolder, { recursive: true, mode: 0o700 });
function stateFile(sessionId) {
  if (!/^[0-9a-f-]{36}$/.test(sessionId)) throw new Error('Invalid session.');
  return join(stateFolder, `${sessionId}.json`);
}
const sessions = new Map();
const running = new Map();
const requestLine = /(?:^|\n)whiteboard-request ([0-9a-f-]{36}) (.+?)\s*$/;
const followUp = 'The user typed this in Blob, outside Whiteboard. Reply in plain text, not JSON. Board changes can only be proposed from Whiteboard.';

const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } });
const text = value => ({ type: 'text', text: value });

function readRequest(said) {
  const match = requestLine.exec(said);
  if (!match) return null;
  const [, id, file] = match;
  if (!isAbsolute(file) || basename(file) !== 'request.json' || !/^whiteboard-blob-\w+$/.test(basename(dirname(file)))) {
    throw new Error('This Whiteboard request is not valid.');
  }
  const directory = dirname(file);
  if (realpathSync(dirname(directory)) !== realpathSync(tmpdir())) throw new Error('This Whiteboard request is not valid.');
  if (!existsSync(file)) return 'stopped';
  const dir = lstatSync(directory);
  const entry = lstatSync(file);
  if (!dir.isDirectory() || !entry.isFile() || entry.nlink !== 1 || dir.uid !== process.getuid() ||
      entry.uid !== dir.uid || (dir.mode & 0o077) || (entry.mode & 0o077)) {
    throw new Error('This Whiteboard request is not valid.');
  }
  let request;
  try {
    request = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return 'stopped';
  }
  if (request.id !== id) throw new Error('This Whiteboard request is not valid.');
  return { ...request, file };
}

function partialAnswer(json) {
  const start = /^\s*\{\s*"answer"\s*:\s*"/.exec(json);
  if (!start) return '';
  const body = /^(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*/.exec(json.slice(start[0].length))[0];
  try {
    return JSON.parse(`"${body}"`);
  } catch {
    return '';
  }
}

function finalAnswer(json) {
  try {
    return String(JSON.parse(json).answer ?? '');
  } catch {
    return partialAnswer(json);
  }
}

async function complete(messages, extra, signal, onDelta) {
  const response = await fetch(MODEL_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${MODEL_KEY}` },
    body: JSON.stringify({ model: 'main', stream: true, ...extra, messages }),
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error?.message ?? `The model answered ${response.status}.`);
  }
  const reply = { text: '', json: '' };
  let name;
  let done = false;
  let bytes = 0;
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 16 * 1024 * 1024) throw new Error('The model reply is too large.');
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      if (line.slice(5).trim() === '[DONE]') {
        done = true;
        continue;
      }
      const event = JSON.parse(line.slice(5));
      if (event.error) throw new Error(event.error.message ?? 'The model stopped early.');
      const choice = event.choices?.[0];
      if (choice?.finish_reason && !['stop', 'tool_calls'].includes(choice.finish_reason)) {
        throw new Error('The model stopped early.');
      }
      const delta = choice?.delta;
      reply.text += delta?.content ?? '';
      for (const call of delta?.tool_calls ?? []) {
        if (call.index !== 0 || (call.function?.name && call.function.name !== 'reply')) {
          throw new Error('The model returned an unexpected action.');
        }
        name ||= call.function?.name;
        reply.json += call.function?.arguments ?? '';
      }
      if (reply.json.length + reply.text.length > 1024 * 1024) throw new Error('The model reply is too large.');
      onDelta(reply);
    }
  }
  if (!done || (reply.json && name !== 'reply')) throw new Error('The model stopped early.');
  return reply;
}

function paragraphs(sessionId) {
  let sent = 0;
  const say = value => {
    if (!value) return;
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: text(value) });
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: text(' ') });
  };
  return (answer, done) => {
    const end = done ? answer.length : answer.lastIndexOf('\n') + 1;
    if (end <= sent) return;
    say(answer.slice(sent, end));
    sent = end;
  };
}

async function prompt({ sessionId, prompt: blocks, _meta }) {
  if (!sessions.has(sessionId) || running.has(sessionId)) throw new Error('Chat unavailable or busy.');
  const thinking = _meta?.['blob.cloud/thinking']?.chat;
  const said = blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n\n');
  if (/(?:^|\n)Connected to this whiteboard\.\s*$/.test(said)) {
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: text('Ready.') });
    return { stopReason: 'end_turn' };
  }
  const request = readRequest(said);
  if (request === 'stopped') return { stopReason: 'cancelled' };
  const stop = new AbortController();
  running.set(sessionId, stop);
  const watch = request && setInterval(() => { if (!existsSync(request.file)) stop.abort(); }, 200);
  try {
    const stream = paragraphs(sessionId);
    if (!request) {
      const user = { role: 'user', content: said };
      const { text: answer } = await complete([...sessions.get(sessionId), { role: 'system', content: followUp }, user],
        thinking, stop.signal, reply => stream(reply.text));
      stream(answer, true);
      sessions.get(sessionId).push(user, { role: 'assistant', content: answer });
      return { stopReason: 'end_turn' };
    }
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: request.id, title: 'Read whiteboard', kind: 'read', status: 'completed' });
    const pictures = request.pictures.map(data => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data}` } }));
    const reply = await complete(
      [{ role: 'user', content: pictures.length ? [text(request.prompt), ...pictures] : request.prompt }],
      { ...thinking, tools: [{ type: 'function', function: { name: 'reply', description: 'Send the reply to Whiteboard.', parameters: request.schema } }] },
      stop.signal, ({ json }) => stream(partialAnswer(json)));
    if (stop.signal.aborted || !existsSync(request.file)) return { stopReason: 'cancelled' };
    const result = reply.json || (reply.text.trimStart().startsWith('{') ? reply.text
      : JSON.stringify({ answer: reply.text, editRequest: null, operations: [] }));
    stream(finalAnswer(result), true);
    sessions.set(sessionId, [{ role: 'user', content: request.prompt }, { role: 'assistant', content: result }]);
    writeFileSync(join(dirname(request.file), 'reply.json'), result, { mode: 0o600, flag: 'wx' });
    return { stopReason: 'end_turn' };
  } catch (error) {
    if (stop.signal.aborted) return { stopReason: 'cancelled' };
    throw error;
  } finally {
    clearInterval(watch);
    running.delete(sessionId);
    writeFileSync(stateFile(sessionId), JSON.stringify(sessions.get(sessionId)), { mode: 0o600 });
  }
}

const methods = {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] }),
  'session/new': () => {
    const sessionId = randomUUID();
    sessions.set(sessionId, []);
    writeFileSync(stateFile(sessionId), '[]', { mode: 0o600 });
    return { sessionId };
  },
  'session/load': ({ sessionId }) => { sessions.set(sessionId, JSON.parse(readFileSync(stateFile(sessionId), 'utf8'))); },
  'session/prompt': prompt,
  'session/cancel': ({ sessionId }) => { running.get(sessionId)?.abort(); },
};

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const { id, method, params } = JSON.parse(line);
  (async () => {
    if (!Object.hasOwn(methods, method)) throw new Error(`No method ${method}.`);
    return methods[method](params);
  })().then(
    result => id === undefined || send({ id, result: result ?? {} }),
    error => id === undefined || send({ id, error: { code: -32603, message: error.message } }),
  );
}
