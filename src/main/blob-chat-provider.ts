import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Writable } from 'node:stream';
import { codexWebDetail, maxCodexAnswerLength } from '../shared/codex-chat';
import type { CodexConnection } from '../shared/codex-chat';
import { cliChoice, type ModelCatalog, type ModelChoice, type ModelOption } from '../shared/model-choice';
import agent from './blob-harness/agent.mjs?raw';
import manifest from './blob-harness/harness.json?raw';
import { codexReplySchema, parseCodexProposal } from './codex-chat-edits';
import { cliEnvironment, inTemporaryFolder, resolveCli, run, type CodexTurn } from './codex-chat-provider';
import { writePreference } from './write-preference';

const stateFile = 'blob-chat.json';
const modelFile = 'blob-model.json';
const harnessFiles = { 'agent.mjs': agent, 'harness.json': manifest };
const harnessName = 'Whiteboard Chat';
const turnTimeout = 10 * 60_000;
const maxReplyBytes = 1024 * 1024;
const maxOutputBytes = 16 * 1024 * 1024;
const resumeAttempts = 10;
const resumeDelay = 400;
const unprotected = 'Blob didn’t start the protected Whiteboard chat, so nothing was sent. Try again.';
const noDefaultModel = 'Blob’s default model can’t be used here. Choose a model for this chat, then send the message again.';

interface Cli {
  binary: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

export interface BlobInstallation extends Cli {
  computerId: string;
}

export type BlobProbe =
  | { installation: BlobInstallation; connection: CodexConnection & { state: 'ready' } }
  | { installation: null; connection: CodexConnection & { state: Exclude<CodexConnection['state'], 'ready'> } };

export interface BlobRequest {
  userData: string;
  file: string;
  boardPath: readonly string[];
  branch?: number;
  stillCurrent(): boolean;
  question: string;
  prompt: string;
  pictures: readonly Buffer[];
  choice: ModelChoice;
}

interface Harness {
  store: string;
  revision: string;
}

interface Session {
  id: string;
  turnId: string;
  folder: string;
}

type Fields = Record<string, unknown>;

class BlobFailure extends Error {
  constructor(detail: string) {
    super(codexWebDetail(detail) ?? 'Blob couldn’t complete this message. Try again.');
  }
}

function fields(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {};
}

function list(value: unknown): Fields[] {
  return Array.isArray(value) ? value.map(fields) : [];
}

function connectionLost(detail: string) {
  return /couldn.t reach blob|not signed in|signed out|sign in to blob|blob login|\b401\b/i.test(detail);
}

async function platform(cli: Cli, operation: string, input: Fields, timeout = 20_000): Promise<Fields> {
  let errors = '';
  const result = await run(cli.binary, ['platform', operation, '--json', '@-'], tmpdir(), cli.env, cli.signal ?? new AbortController().signal, {
    timeout, limit: maxOutputBytes, input: JSON.stringify(input),
    onStderr: chunk => { errors = (errors + chunk).slice(0, 4096); },
  });
  if (result.kind === 'timeout') throw new BlobFailure('Couldn’t reach Blob in time. Try again.');
  if (result.kind !== 'exited') throw new BlobFailure('Blob couldn’t start. Check the Blob app and try again.');
  if (result.code !== 0) {
    if (connectionLost(errors)) throw new BlobFailure(/reach blob/i.test(errors) ? 'Couldn’t reach Blob. Try again.' : 'Sign in to Blob and retry.');
    if (/HTTP 404|not found|doesn.t exist/i.test(errors)) throw new BlobFailure('Blob session not found.');
    throw new BlobFailure('Blob couldn’t complete the request. Check the Blob app and try again.');
  }
  try {
    const value = JSON.parse(result.output);
    return Array.isArray(value) ? { items: value } : fields(value);
  } catch {
    throw new BlobFailure('Blob returned an unreadable response. Try again.');
  }
}

async function findCli(): Promise<Cli | null> {
  const env = { ...cliEnvironment(), TMPDIR: tmpdir() };
  const binary = await resolveCli('blob', null, env);
  return binary ? { binary, env } : null;
}

export async function probeBlob(): Promise<BlobProbe> {
  function unavailable(state: Exclude<CodexConnection['state'], 'ready'>, detail: string): BlobProbe {
    return { installation: null, connection: { state, detail, custom: false, provider: 'blob' } };
  }
  const cli = await findCli();
  if (!cli) return unavailable('missing', 'Install the Blob app on this Mac, then retry.');
  try {
    const { computerId } = await platform(cli, 'getComputer', {});
    if (typeof computerId !== 'string') return unavailable('unavailable', 'Add this Mac to Blob, then retry.');
    return {
      installation: { ...cli, computerId },
      connection: { state: 'ready', detail: 'Connected to Blob on this Mac', custom: false, provider: 'blob' },
    };
  } catch (error) {
    const { message } = error as Error;
    return /couldn.t reach blob/i.test(message) || !connectionLost(message)
      ? unavailable('unavailable', message)
      : unavailable('signed-out', 'Run blob login in Terminal, then retry.');
  }
}

function modelKey({ provider, modelId }: Fields) {
  return JSON.stringify([provider, modelId]);
}

async function readModels(cli: Cli) {
  const models = list((await platform(cli, 'listModels', { all: true })).models);
  const usable = new Map(models.filter(({ harness, supportsImages }) => harness === 'acp' && supportsImages === true)
    .map(model => [modelKey(model), model]));
  return { models, usable };
}

function levels(model: Fields): string[] {
  return Array.isArray(model.thinkingLevels) ? model.thinkingLevels.filter(level => typeof level === 'string') : [];
}

async function resolveChoice(cli: Cli, choice: ModelChoice): Promise<ModelChoice> {
  if (choice.model !== null) {
    const { usable } = await readModels(cli);
    const model = [...usable.values()].find(item => item.id === choice.model);
    if (!model || (choice.effort !== null && !levels(model).includes(choice.effort))) {
      throw new BlobFailure('Choose an available Blob model and thinking level before sending.');
    }
    return choice;
  }
  const [{ models, usable }, { automations }] = await Promise.all([readModels(cli), platform(cli, 'listAutomations', {})]);
  const { target } = list(automations).find(({ id }) => id === 'chat') ?? {};
  const { model, thinking } = fields(fields(fields(target).start).selection);
  const chosen = models.find(({ id }) => id === model);
  const match = chosen && usable.get(modelKey(chosen));
  if (!match) throw new BlobFailure(noDefaultModel);
  return { model: match.id as string, effort: levels(match).find(level => level === thinking) ?? null };
}

export function createBlobModelPreferences(userData: string) {
  let selection = cliChoice;
  try {
    const { model, effort } = fields(JSON.parse(readFileSync(join(userData, modelFile), 'utf8')));
    if (typeof model === 'string') selection = { model, effort: typeof effort === 'string' ? effort : null };
  } catch {
    selection = cliChoice;
  }
  let options: ModelOption[] = [];
  return {
    async list(): Promise<ModelCatalog> {
      const cli = await findCli();
      if (!cli) throw new BlobFailure('Install the Blob app on this Mac, then retry.');
      const [{ usable }, shown] = await Promise.all([readModels(cli), platform(cli, 'listModels', {})]);
      const picked = new Set(list(shown.models).map(modelKey));
      options = [
        { id: null, name: 'Blob default', efforts: [], defaultEffort: null },
        ...[...picked].flatMap(key => {
          const model = usable.get(key);
          return model ? [{
            id: String(model.id), name: String(model.name), efforts: levels(model),
            defaultEffort: levels(model).find(level => level === model.defaultThinking) ?? null,
          }] : [];
        }),
      ];
      return { options, selection: options.some(({ id }) => id === selection.model) ? selection : cliChoice };
    },
    current: () => selection,
    select(value: unknown) {
      const { model, effort } = fields(value);
      const option = options.find(({ id }) => id === model);
      if (!option || (effort !== null && !option.efforts.includes(effort as string))) {
        throw new Error('That model or thinking level is no longer available. Reopen the picker.');
      }
      const next = { model: option.id, effort: effort as string | null };
      writePreference(userData, modelFile, next);
      selection = next;
    },
  };
}

function readSessions(userData: string) {
  try {
    return fields(JSON.parse(readFileSync(join(userData, stateFile), 'utf8')));
  } catch {
    return {};
  }
}

const verified = new Set<string>();
const installing = new Map<string, Promise<Harness>>();

async function verifyHarness(cli: Cli, store: string): Promise<Harness | null> {
  const { revision, paths, kind } = await platform(cli, 'getRepository', { repositoryId: store });
  if (kind !== 'harness' || typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision) ||
      !Array.isArray(paths) || paths.length !== 2 || !Object.keys(harnessFiles).every(path => paths.includes(path))) return null;
  const key = `${store}:${revision}`;
  if (!verified.has(key)) {
    const checks = await Promise.all(Object.entries(harnessFiles).map(async ([path, source]) => {
      const file = await platform(cli, 'readRepositoryFile', { repositoryId: store, path, branch: revision });
      return file.text === source;
    }));
    if (!checks.every(Boolean)) return null;
    verified.add(key);
  }
  return { store, revision };
}

async function provision(cli: Cli): Promise<Harness> {
  const { items } = await platform(cli, 'listRepositories', { kind: 'harness' });
  if (!Array.isArray(items)) throw new BlobFailure(unprotected);
  for (const { id, name, archived } of list(items)) {
    if (name !== harnessName || archived || typeof id !== 'string') continue;
    const current = await verifyHarness(cli, id);
    if (current) return current;
  }
  const { id } = await platform(cli, 'createRepository', { name: harnessName, kind: 'harness' });
  if (typeof id !== 'string') throw new BlobFailure(unprotected);
  await platform(cli, 'writeRepositoryFiles', {
    repositoryId: id, changes: Object.entries(harnessFiles).map(([path, text]) => ({ kind: 'write', path, text })),
  });
  const result = await verifyHarness(cli, id);
  if (!result) throw new BlobFailure(unprotected);
  return result;
}

function installHarness(cli: BlobInstallation) {
  let promise = installing.get(cli.computerId);
  if (!promise) {
    promise = provision({ binary: cli.binary, env: cli.env }).finally(() => installing.delete(cli.computerId));
    installing.set(cli.computerId, promise);
  }
  return promise;
}

async function verifySession(
  installation: BlobInstallation, harness: Harness, session: Session, scope: string, choice: ModelChoice,
) {
  const turn = await platform(installation, 'getTurn', { turnId: session.turnId, waitMs: 45_000 }, 60_000);
  const config = fields(turn.configuration);
  const { store, revision } = fields(config.harnessStore);
  const { platformMode, model, thinking } = fields(config.selection);
  return turn.status === 'completed' && turn.firstTurn === true && turn.computerId === installation.computerId &&
    turn.sessionId === session.id && turn.workingDirectory === session.folder && fields(turn.labels).whiteboard === scope &&
    config.harness === 'acp' && store === harness.store && revision === harness.revision && platformMode === 'none' &&
    model === choice.model && (!choice.effort || thinking === choice.effort);
}

async function openSession(
  installation: BlobInstallation, request: BlobRequest, board: string, scope: string, choice: ModelChoice, replace: boolean,
) {
  const { userData, boardPath } = request;
  const folder = dirname(board);
  const harness = await installHarness(installation);
  if (installation.signal?.aborted) throw new BlobFailure('Stopped.');
  const saved = fields(readSessions(userData)[scope]);
  if (!replace && typeof saved.id === 'string' && typeof saved.turnId === 'string') {
    const session = { id: saved.id, turnId: saved.turnId, folder };
    try {
      if (await verifySession(installation, harness, session, scope, choice)) return { session, created: false };
    } catch (error) {
      if (!(error instanceof BlobFailure && error.message === 'Blob session not found.')) throw error;
    }
  }
  const title = `Whiteboard: ${basename(board, extname(board))}${boardPath.length ? ' › subwindow' : ''}`.slice(0, 200);
  if (!request.stillCurrent()) throw new BlobFailure('This whiteboard changed. Send the message again.');
  const { launch } = await platform({ ...installation, signal: undefined }, 'startProcess', {
    session: {
      title, labels: { whiteboard: scope }, message: 'Connected to this whiteboard.',
      overrides: {
        place: { kind: 'computer', computerId: installation.computerId, folder: { path: folder } },
        harness: { store: harness.store },
        selection: { model: choice.model, ...(choice.effort && { thinking: choice.effort }) },
        asks: false, blob: false,
      },
    },
    access: { things: [] },
  });
  const { sessionId, messageId } = fields(launch);
  if (typeof sessionId !== 'string' || typeof messageId !== 'string') throw new BlobFailure(unprotected);
  const session = { id: sessionId, turnId: messageId, folder };
  writePreference(userData, stateFile, { ...readSessions(userData), [scope]: { id: sessionId, turnId: messageId } });
  if (!await verifySession(installation, harness, session, scope, choice)) throw new BlobFailure(unprotected);
  return { session, created: true };
}

function jsonLine(value: Fields) {
  return JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029') + '\n';
}

function converse(
  installation: BlobInstallation, { session, created }: { session: Session; created: boolean }, request: BlobRequest,
  signal: AbortSignal, onAnswer?: (answer: string) => void,
): Promise<CodexTurn | 'missing'> {
  return inTemporaryFolder(async (folder) => {
    const id = randomUUID();
    const finished = new AbortController();
    let outcome: { stopReason: unknown } | { error: string } | 'missing' | undefined;
    let stdin: Writable;
    let attempts = 0;
    let response: string | undefined;
    let peer: Socket | undefined;
    let stage: 'initialize' | 'resume' | 'prompt' = 'initialize';
    let retry: NodeJS.Timeout | undefined;
    let answer = '';
    const write = (message: Fields) => { stdin.write(jsonLine({ jsonrpc: '2.0', ...message })); };
    const finish = (value: typeof outcome) => {
      if (outcome) return;
      outcome = value;
      finished.abort();
    };
    const resume = () => {
      if (signal.aborted || outcome) return;
      stage = 'resume';
      attempts++;
      write({ id: 'resume', method: 'session/resume', params: { sessionId: session.id, cwd: session.folder, mcpServers: [] } });
    };

    const server = createServer(socket => {
      if (peer || signal.aborted || stage !== 'prompt') return socket.destroy();
      peer = socket;
      let authenticated = false;
      let bytes = 0;
      const fail = () => finish({ error: 'Blob returned an unreadable response.' });
      socket.on('error', fail);
      socket.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > maxOutputBytes) { fail(); socket.destroy(); }
      });
      const lines = createInterface({ input: socket });
      lines.on('error', fail);
      lines.on('line', line => {
        if (signal.aborted || outcome) return;
        try {
          if (!authenticated) {
            if (line !== id) return fail();
            if (!request.stillCurrent()) return finish({ error: 'This whiteboard changed. Send the message again.' });
            authenticated = true;
            onAnswer?.('');
            socket.write(jsonLine({
              prompt: request.prompt, schema: codexReplySchema, pictures: request.pictures.map(picture => picture.toString('base64')),
            }));
            return;
          }
          const { chunk, reply } = fields(JSON.parse(line));
          if (response !== undefined) return fail();
          if (typeof chunk === 'string') {
            answer = (answer + chunk).slice(0, maxCodexAnswerLength);
            onAnswer?.(answer);
          } else if (typeof reply === 'string' && Buffer.byteLength(reply) <= maxReplyBytes) {
            response = reply;
            socket.end('received\n');
          } else fail();
        } catch { fail(); }
      });
    });
    const close = () => {
      clearTimeout(retry);
      peer?.destroy();
      if (server.listening) server.close();
    };

    function receive(line: string) {
      if (outcome || signal.aborted) return;
      const message = fields(JSON.parse(line));
      const { id: reply, method, params, result, error } = message;
      if (method === 'session/request_permission') {
        write({ id: reply, result: { outcome: { outcome: 'cancelled' } } });
      } else if (method || reply !== stage) return;
      else if (error) {
        const detail = String(fields(error).message ?? '');
        if (reply !== 'resume' || !/no (?:blob )?session/i.test(detail)) {
          const reason = connectionLost(detail) ? 'Sign in to Blob and retry.' : 'Blob couldn’t finish this message. Check the session in Blob and retry.';
          finish({ error: reason });
        } else if (created && attempts < resumeAttempts) retry = setTimeout(resume, resumeDelay);
        else finish('missing');
      } else if (reply === 'initialize') {
        if (fields(result).protocolVersion !== 1) return finish({ error: 'Update Blob to connect to Whiteboard.' });
        resume();
      } else if (reply === 'resume') {
        if (!request.stillCurrent()) return finish({ error: 'This whiteboard changed. Send the message again.' });
        stage = 'prompt';
        write({ id: 'prompt', method: 'session/prompt', params: { sessionId: session.id, prompt: [
          { type: 'text', text: `${request.question}\n\nwhiteboard-request ${id} ${basename(folder)}` },
        ] } });
      } else if (reply === 'prompt') finish({ stopReason: fields(result).stopReason });
    }

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(join(folder, 'chat'), resolve);
    });
    signal.addEventListener('abort', close, { once: true });
    const result = await run(installation.binary, ['acp', '--computer', installation.computerId], tmpdir(), installation.env,
      AbortSignal.any([signal, finished.signal]), {
        timeout: turnTimeout, limit: maxOutputBytes, onStdoutLine: line => {
          try { receive(line); }
          catch { finish({ error: 'Blob returned an unreadable response.' }); }
        },
        onStart: (input) => {
          stdin = input;
          write({ id: 'initialize', method: 'initialize', params: {
            protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'Whiteboard', version: '1' },
          } });
        },
      }).finally(() => {
        signal.removeEventListener('abort', close);
        close();
      });
    if (signal.aborted) return { kind: 'stopped' };
    if (outcome === 'missing') return 'missing';
    if (!outcome) {
      throw new BlobFailure(result.kind === 'timeout' ? 'Blob took too long to respond. Send the message again to retry.'
        : 'Blob disconnected before it replied. Send the message again to retry.');
    }
    if ('error' in outcome) throw new BlobFailure(outcome.error);
    if (outcome.stopReason === 'cancelled') return { kind: 'stopped' };
    if (outcome.stopReason !== 'end_turn' || !response) throw new BlobFailure('Blob ended the turn without a complete reply.');
    return { kind: 'proposal', proposal: parseCodexProposal(response) };
  }, 'whiteboard-blob-');
}

const busy = new Set<string>();

export async function runBlobTurn(
  installation: BlobInstallation, request: BlobRequest, signal: AbortSignal, onAnswer?: (answer: string) => void,
): Promise<CodexTurn> {
  let key: string | undefined;
  try {
    if (signal.aborted) return { kind: 'stopped' };
    const board = await realpath(request.file);
    const identity = JSON.stringify([board, request.boardPath, request.branch ?? 0]);
    if (busy.has(identity)) throw new BlobFailure('This whiteboard is already waiting for a reply.');
    busy.add(identity);
    key = identity;
    const cli = { ...installation, signal };
    const choice = await resolveChoice(cli, request.choice);
    const scope = createHash('sha256').update(JSON.stringify([identity, choice.model, choice.effort])).digest('hex');
    for (const replace of [false, true]) {
      if (signal.aborted) return { kind: 'stopped' };
      const opened = await openSession(cli, request, board, scope, choice, replace);
      if (signal.aborted) return { kind: 'stopped' };
      const turn = await converse(installation, opened, request, signal, onAnswer);
      if (turn !== 'missing') return turn;
      if (opened.created) break;
    }
    return { kind: 'error', detail: 'The Blob chat for this whiteboard is unavailable. Send the message again to retry.' };
  } catch (error) {
    if (signal.aborted) return { kind: 'stopped' };
    const detail = error instanceof BlobFailure ? error.message
      : 'Blob couldn’t read the whiteboard or returned an invalid reply. Try again.';
    return { kind: 'error', detail, ...(connectionLost(detail) && { reconnect: true }) };
  } finally {
    if (key) busy.delete(key);
  }
}
