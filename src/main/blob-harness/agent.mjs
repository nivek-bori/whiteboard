import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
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
const requestLine = /(?:^|\n)whiteboard-request ([0-9a-f-]{36}) (\S+)\s*$/;
const followUp = 'The user typed this in Blob, outside Whiteboard. Reply in plain text, not JSON. Board changes can only be proposed from Whiteboard.';

function jsonLine(value) {
  return JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029') + '\n';
}

const send = message => process.stdout.write(jsonLine({ jsonrpc: '2.0', ...message }));
const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } });
const text = value => ({ type: 'text', text: value });

async function readRequest(said, stop) {
  const match = requestLine.exec(said);
  if (!match) return null;
  const [, id, name] = match;
  if (!/^whiteboard-blob-[A-Za-z0-9]{6}$/.test(name)) throw new Error('This Whiteboard request is not valid.');
  const directory = join(tmpdir(), name);
  const path = join(directory, 'chat');
  const dir = lstatSync(directory, { throwIfNoEntry: false });
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!dir || !entry) return 'stopped';
  if (!dir.isDirectory() || !entry.isSocket() || dir.uid !== process.getuid() || entry.uid !== dir.uid || (dir.mode & 0o077)) {
    throw new Error('This Whiteboard request is not valid.');
  }
  const socket = createConnection({ path, signal: stop.signal });
  const lines = createInterface({ input: socket });
  const reader = lines[Symbol.asyncIterator]();
  socket.on('error', () => stop.abort());
  socket.on('close', () => stop.abort());
  try {
    socket.write(id + '\n');
    const { value, done } = await reader.next();
    if (done) return 'stopped';
    const request = JSON.parse(value);
    return { ...request, id, socket, reader };
  } catch (error) {
    socket.destroy();
    if (stop.signal.aborted) return 'stopped';
    throw error;
  }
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

function paragraphs(sessionId, socket) {
  let sent = 0;
  const say = value => {
    if (!value) return;
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: text(value) });
    socket?.write(jsonLine({ chunk: value }));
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
  const stop = new AbortController();
  running.set(sessionId, stop);
  let request;
  try {
    request = await readRequest(said, stop);
    if (request === 'stopped') return { stopReason: 'cancelled' };
    const stream = paragraphs(sessionId, request?.socket);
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
    if (stop.signal.aborted) return { stopReason: 'cancelled' };
    const result = reply.json || (reply.text.trimStart().startsWith('{') ? reply.text
      : JSON.stringify({ answer: reply.text, editRequest: null, operations: [] }));
    stream(finalAnswer(result), true);
    request.socket.write(jsonLine({ reply: result }));
    if ((await request.reader.next()).value !== 'received') return { stopReason: 'cancelled' };
    sessions.set(sessionId, [{ role: 'user', content: request.prompt }, { role: 'assistant', content: result }]);
    return { stopReason: 'end_turn' };
  } catch (error) {
    if (stop.signal.aborted) return { stopReason: 'cancelled' };
    throw error;
  } finally {
    request?.socket?.destroy();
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

async function* messages() {
  let rest = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    yield* lines;
  }
}

for await (const line of messages()) {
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
