import type { Board } from './board';
import { checkedChatMentions, type ChatComposerValue, type ChatContextMention } from './chat-context';
import { chatScopeKey, codexWebDetail, isChatBoardPath, isCodexWebItemId, maxCodexAnswerLength, maxCodexMessageLength, maxCodexWebItems,
  type CodexExchange, type CodexWebActivity, type CodexWebItem } from './codex-chat';
import { clampZoom, type Camera } from './geometry';
import { isPaneId, type WindowState } from './ipc';
import { leafIds, metrics, type Box, type Layout } from './pane-layout';

export const maxWorkspacePanes = 16;
const maxChatBranches = 8;
const maxChatTurns = 100;
const maxChatHistoryLength = 160_000;
export const maxWorkspaceChatComposerLength = 64_000;

export interface WorkspaceChatExchange extends CodexExchange {
  id: number;
  prompt?: ChatComposerValue;
  webActivity?: CodexWebActivity;
}

export interface WorkspaceChatResolution {
  outcome: 'Applied' | 'Discarded';
  summary: string[];
}

/** In-memory state for remounting chat within an open workspace. */
export interface WorkspaceChatState {
  branches: WorkspaceChatExchange[][];
  branch: number;
  message: string;
  mentions?: ChatContextMention[];
  resolutions?: Record<number, WorkspaceChatResolution>;
  limited?: true;
}

export interface PaneViewState {
  camera?: Camera;
  selection?: readonly string[];
}

export interface WorkspacePane extends PaneViewState {
  id: string;
  document: string;
  kind: 'board' | 'chat' | 'graph' | 'subwindow' | 'version';
  source?: string;
  owner?: string;
  ownerPath?: string[];
  targetPath?: string[];
  version?: { id: number; frame: number };
}

export interface WorkspaceLayout {
  root: Layout;
  active: string;
  panes: WorkspacePane[];
}

export interface UntitledHistoryIdentity {
  track: string;
  document: string;
  scopes?: { path: string[]; track: string; document: string }[];
}

export type WorkspaceDocument = { id: string } & ({ path: string; boardFormat?: 2 } | { board?: Board; history?: UntitledHistoryIdentity });

export interface WorkspaceSession {
  version: 1;
  layout: WorkspaceLayout;
  documents: WorkspaceDocument[];
  bounds?: Box;
}

export interface WorkspaceStart {
  layout: WorkspaceLayout;
  states: WindowState[];
  versions: { pane: string; name: string; board: Board }[];
  notices: string[];
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function checkedUntitledHistory(value: unknown, document: string): UntitledHistoryIdentity | undefined {
  const identity = record(value);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  if (identity?.document !== document || !uuid.test(document) || typeof identity.track !== 'string' ||
      !uuid.test(identity.track)) return;
  const paths = new Set<string>();
  const scopes = Array.isArray(identity.scopes) ? identity.scopes.flatMap(input => {
    const entry = record(input);
    if (!entry || !isChatBoardPath(entry.path) || !entry.path.length ||
        typeof entry.track !== 'string' || !uuid.test(entry.track) ||
        typeof entry.document !== 'string' || !uuid.test(entry.document)) return [];
    const key = JSON.stringify(entry.path);
    if (paths.has(key)) return [];
    paths.add(key);
    return [{ path: entry.path, track: entry.track, document: entry.document }];
  }) : [];
  return { track: identity.track, document, ...(scopes.length && { scopes }) };
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function objectId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

function checkedChatWebActivity(value: unknown, limit: number): CodexWebActivity | undefined {
  const activity = record(value);
  if (!activity || !Array.isArray(activity.items)) return;
  const items: CodexWebItem[] = [];
  const ids = new Set<string>();
  const truncated = activity.truncated === true || activity.items.length > limit;
  for (const input of activity.items.slice(0, limit)) {
    const item = record(input);
    if (!item) continue;
    const { id, action, status } = item;
    if (!isCodexWebItemId(id) || ids.has(id) ||
        (action !== 'search' && action !== 'open_page' && action !== 'find_in_page' && action !== 'other') ||
        (status !== 'completed' && status !== 'failed' && status !== 'interrupted')) continue;
    ids.add(id);
    const detail = action === 'other' ? undefined : codexWebDetail(item.detail);
    items.push({ id, action, status, ...(detail && { detail }) });
  }
  if (items.length || truncated) return { items, ...(truncated && { truncated: true }) };
}

export function checkedWorkspaceChat(value: unknown): WorkspaceChatState | undefined {
  const chat = record(value);
  if (!chat) return;
  const incoming = Array.isArray(chat.branches) && chat.branches.length ? chat.branches : [[]];
  const active = typeof chat.branch === 'number' && Number.isSafeInteger(chat.branch) &&
    chat.branch >= 0 && chat.branch < incoming.length ? chat.branch : 0;
  const message = typeof chat.message === 'string' ? chat.message : '';
  let limited = chat.limited === true || message.length > maxWorkspaceChatComposerLength || incoming.length > maxChatBranches;
  let remaining = maxChatHistoryLength;
  let remainingWebItems = maxCodexWebItems * maxChatBranches;
  const indexes = new Set([active, 0]);
  for (let i = incoming.length - 1; indexes.size < Math.min(maxChatBranches, incoming.length); i--) indexes.add(i);
  const kept = new Map<number, WorkspaceChatExchange[]>();
  const resolutions: Record<number, WorkspaceChatResolution> = {};
  const storedResolutions = record(chat.resolutions);
  for (const i of indexes) {
    const branch = Array.isArray(incoming[i]) ? incoming[i] as unknown[] : [];
    const turns: WorkspaceChatExchange[] = [];
    const seen = new Set<number>();
    if (branch.length > maxChatTurns) limited = true;
    for (const input of branch.slice(-maxChatTurns).reverse()) {
      const turn = record(input);
      if (!turn || !positiveInteger(turn.id) || turn.id > 1e9 || seen.has(turn.id) ||
          typeof turn.question !== 'string' || turn.question.length > maxCodexMessageLength || !turn.question.trim() ||
          typeof turn.answer !== 'string' || turn.answer.length > maxCodexAnswerLength) continue;
      const length = turn.question.length + turn.answer.length;
      if (length > remaining) { limited = true; break; }
      remaining -= length;
      seen.add(turn.id);
      const prompt = record(turn.prompt);
      const text = typeof prompt?.text === 'string' && prompt.text.length <= maxCodexMessageLength ? prompt.text : '';
      const mentions = checkedChatMentions(text, prompt?.mentions, maxCodexMessageLength);
      const exchange: WorkspaceChatExchange = { id: turn.id, question: turn.question, answer: turn.answer };
      if (mentions.length) exchange.prompt = { text, mentions };
      const webActivity = checkedChatWebActivity(turn.webActivity, Math.min(maxCodexWebItems, remainingWebItems));
      if (webActivity) {
        exchange.webActivity = webActivity;
        remainingWebItems -= webActivity.items.length;
      }
      turns.push(exchange);
      const resolution = record(storedResolutions?.[turn.id]);
      if (resolution?.outcome === 'Applied' || resolution?.outcome === 'Discarded') {
        const summary = Array.isArray(resolution.summary) ?
          resolution.summary.slice(0, 3).flatMap(item => typeof item === 'string' ? [item.slice(0, 256)] : []) : [];
        resolutions[turn.id] = { outcome: resolution.outcome, summary };
      }
    }
    kept.set(i, turns.reverse());
  }
  const order = [...indexes].sort((a, b) => a - b);
  const branches = order.map(i => kept.get(i)!);
  if (!message && !branches.some(branch => branch.length) && !limited) return;
  const text = message.slice(0, maxWorkspaceChatComposerLength).replace(/[\uD800-\uDBFF]$/, '');
  const mentions = checkedChatMentions(text, chat.mentions, maxWorkspaceChatComposerLength);
  return { branches, branch: order.indexOf(active), message: text, ...(mentions.length ? { mentions } : {}),
    resolutions: Object.keys(resolutions).length ? resolutions : undefined, limited: limited || undefined };
}

export function checkedBounds(value: unknown): Box | undefined {
  const bounds = record(value);
  if (!bounds || !finite(bounds.x) || !finite(bounds.y) ||
      !finite(bounds.w) || !finite(bounds.h) || bounds.w <= 0 || bounds.h <= 0) return;
  const clamp = (n: number) => Math.round(Math.max(-100_000, Math.min(100_000, n)));
  return { x: clamp(bounds.x), y: clamp(bounds.y), w: Math.max(1, clamp(bounds.w)), h: Math.max(1, clamp(bounds.h)) };
}

function paneView(value: Record<string, unknown>): PaneViewState {
  const point = record(value.camera);
  const clamp = (n: number) => Math.max(-1e9, Math.min(1e9, n));
  const camera = point && finite(point.x) && finite(point.y) && finite(point.scale) && point.scale > 0 ?
    { x: clamp(point.x), y: clamp(point.y), scale: clampZoom(point.scale) } : undefined;
  const selection = Array.isArray(value.selection) ?
    [...new Set(value.selection.slice(0, 10_000).filter(objectId))] : undefined;
  return { camera, selection };
}

/** Removed leaves collapse their parent, preserving the remaining split axes, order and ratios. */
export function pruneWorkspace(layout: WorkspaceLayout, panes: WorkspacePane[]): WorkspaceLayout | undefined {
  const kept = new Set(panes.map(pane => pane.id));
  function prune(node: Layout): Layout | undefined {
    if (node.kind === 'leaf') return kept.has(node.id) ? node : undefined;
    const a = prune(node.a), b = prune(node.b);
    return a && b ? { ...node, a, b } : a ?? b;
  }
  const root = prune(layout.root);
  if (!root) return;
  const ids = leafIds(root);
  const byId = new Map(panes.map(pane => [pane.id, pane]));
  const visible = ids.map(id => byId.get(id)!);
  return { root, active: ids.includes(layout.active) ? layout.active : ids[0], panes: visible };
}

/** Only accept bounded, distinct layout nodes and known workspace metadata from IPC or disk. */
export function checkedWorkspaceLayout(value: unknown): WorkspaceLayout | undefined {
  const layout = record(value);
  if (!layout || !Array.isArray(layout.panes)) return;
  const seen = new Set<string>();
  function node(input: unknown, depth = 0): Layout | undefined {
    const value = record(input);
    if (!value || !isPaneId(value.id) || seen.has(value.id) ||
        depth >= maxWorkspacePanes || seen.size >= 2 * maxWorkspacePanes - 1) return;
    seen.add(value.id);
    if (value.kind === 'leaf') return { kind: 'leaf', id: value.id };
    if (value.kind !== 'split') return;
    const a = node(value.a, depth + 1), b = node(value.b, depth + 1);
    if (!a || !b) return a ?? b;
    const axis = value.axis === 'y' ? 'y' : 'x';
    const ratio = finite(value.ratio) ? Math.max(0, Math.min(1, value.ratio)) : .5;
    return { kind: 'split', id: value.id, axis, ratio, a, b };
  }
  function balance(nodes: Layout[], axis: 'x' | 'y', group: string): Layout {
    if (nodes.length === 1) return nodes[0];
    const middle = Math.floor(nodes.length / 2);
    let id = `recovered-${group}`;
    while (seen.has(id)) id += '-';
    seen.add(id);
    return { kind: 'split', id, axis, ratio: middle / nodes.length,
      a: balance(nodes.slice(0, middle), axis, group + 'a'), b: balance(nodes.slice(middle), axis, group + 'b') };
  }
  const ids = new Set<string>();
  const panes = layout.panes.slice(0, maxWorkspacePanes).flatMap((entry): WorkspacePane[] => {
    const pane = record(entry);
    if (!pane || !isPaneId(pane.id) || !isPaneId(pane.document) || ids.has(pane.id)) return [];
    let kind: WorkspacePane['kind'] = pane.kind === 'chat' || pane.kind === 'graph' || pane.kind === 'subwindow' || pane.kind === 'version'
      ? pane.kind : 'board';
    if (kind === 'chat' && pane.targetPath !== undefined && !isChatBoardPath(pane.targetPath)) return [];
    ids.add(pane.id);
    const marker = record(pane.version);
    const version = kind === 'version' && marker && positiveInteger(marker.id) &&
      (marker.frame === 0 || positiveInteger(marker.frame))
      ? { id: marker.id, frame: marker.frame } : undefined;
    const ownerPath = isChatBoardPath(pane.ownerPath) && pane.ownerPath.length ? [...pane.ownerPath] : undefined;
    if (kind === 'version' && !version) kind = ownerPath ? 'subwindow' : 'board';
    return [{
      id: pane.id, document: pane.document, kind, ...paneView(pane), version,
      source: isPaneId(pane.source) ? pane.source : undefined,
      owner: kind === 'subwindow' && objectId(pane.owner) ? pane.owner : undefined,
      ownerPath: kind === 'subwindow' || kind === 'version' ? ownerPath : undefined,
      targetPath: kind === 'chat' || kind === 'graph'
        ? isChatBoardPath(pane.targetPath) ? [...pane.targetPath] : kind === 'chat' ? [] : undefined
        : undefined,
    }];
  });
  if (!panes.length) return;
  const active = isPaneId(layout.active) ? layout.active : '';
  const root = node(layout.root);
  const nested = root && pruneWorkspace({ root, active, panes }, panes);
  if (nested && nested.panes.length === panes.length) {
    const { cols, rows } = metrics(nested.root);
    if (cols <= 4 && rows <= 4) return normalizeWorkspaceTools(nested);
  }
  // A damaged tree still has recoverable pane records in display order.
  for (const id of ids) seen.add(id);
  const groups: Layout[][] = [];
  for (let i = 0; i < panes.length; i += 4) groups.push(panes.slice(i, i + 4).map(({ id }) => ({ kind: 'leaf', id })));
  const repaired = balance(groups.map((row, i) => balance(row, 'x', String(i))), 'y', 'rows');
  return normalizeWorkspaceTools({ root: repaired, active: panes.some(pane => pane.id === active) ? active : panes[0].id, panes });
}

export function normalizeWorkspaceTools(layout: WorkspaceLayout): WorkspaceLayout {
  const tools = new Set<string>();
  const pathFor = (view: WorkspacePane) => view.kind === 'subwindow'
    ? view.ownerPath ?? (view.owner ? [view.owner] : undefined) : [];
  const panes = layout.panes.map(pane => {
    if (pane.kind !== 'chat' && pane.kind !== 'graph') return pane;
    const remembered = pane.kind === 'graph' && layout.panes.find(view => view.id === pane.source &&
      view.document === pane.document && (view.kind === 'board' || view.kind === 'subwindow'));
    const path = pane.targetPath ?? (remembered ? pathFor(remembered) : pane.kind === 'chat' ? [] : undefined);
    const key = JSON.stringify([pane.kind, pane.document, path ?? []]);
    if (!tools.has(key)) {
      tools.add(key);
      return { ...pane, targetPath: path };
    }
    return path?.length ? {
      id: pane.id, document: pane.document, kind: 'subwindow' as const, owner: path.at(-1), ownerPath: path,
    } : { id: pane.id, document: pane.document, kind: 'board' as const };
  });
  for (const pane of panes) {
    if (pane.kind !== 'chat' && pane.kind !== 'graph') continue;
    const boards = panes.filter(view => view.document === pane.document && (view.kind === 'board' || view.kind === 'subwindow'));
    if (pane.targetPath === undefined && pane.kind === 'graph') {
      pane.source = undefined;
      continue;
    }
    const key = chatScopeKey(pane.document, pane.targetPath);
    const matching = boards.filter(view => {
      const path = pathFor(view);
      return path && chatScopeKey(view.document, path) === key;
    });
    pane.source = matching.find(view => view.id === pane.source)?.id ?? matching[0]?.id;
  }
  return { ...layout, panes };
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** A reload can interrupt an attach, replace or close before the renderer commits its layout. */
export function workspaceForBindings(layout: WorkspaceLayout, bindings: ReadonlyMap<string, string>): WorkspaceLayout | undefined {
  const saved = new Map(layout.panes.map(pane => [pane.id, pane]));
  const ids = new Set([...layout.panes.map(pane => pane.id), ...bindings.keys()]);
  const panes: WorkspacePane[] = [];
  for (const id of ids) {
    const document = bindings.get(id);
    if (!document) continue;
    const prior = saved.get(id);
    panes.push(prior?.document === document ? { ...prior } : { id, document, kind: 'board' });
  }
  const current = checkedWorkspaceLayout({ ...layout, panes });
  if (!current) return;
  for (const pane of current.panes) {
    if (!pane.source || pane.kind === 'chat' || pane.kind === 'graph') continue;
    const boards = current.panes.filter(view =>
      view.kind !== 'chat' && view.kind !== 'graph' && view.kind !== 'version' && view.document === pane.document);
    if (!boards.some(view => view.id === pane.source)) pane.source = boards[0]?.id;
  }
  return current;
}
