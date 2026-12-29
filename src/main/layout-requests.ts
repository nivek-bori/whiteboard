import { createHash } from 'node:crypto';
import { isEmptyBoard, SUBBOARD_MAX_DEPTH, type Board } from '../shared/board';
import type { DocumentHead, EditorTransactionRequest, LayoutBinding, LayoutIdentity, ScopePath } from '../shared/ipc';
import { ownerBox } from '../shared/subboard';

export function wireObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function wireId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

function counter(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }

export function wireHead(value: unknown): value is DocumentHead {
  return wireObject(value) && counter(value.revision) && counter(value.generation);
}

function path(value: unknown): value is ScopePath {
  return Array.isArray(value) && value.length <= SUBBOARD_MAX_DEPTH && value.every(wireId);
}

function identity(value: unknown): value is LayoutIdentity {
  return wireObject(value) && wireId(value.epoch) && wireId(value.transactionId);
}

function binding(value: unknown): value is LayoutBinding {
  return wireObject(value) && path(value.path) && wireId(value.track) && counter(value.frame) && value.frame > 0 && identity(value);
}

export function isEditorTransaction(value: unknown): value is EditorTransactionRequest {
  if (!wireObject(value) || !wireId(value.requestId) || !wireId(value.token) || !wireHead(value.expected) ||
      !counter(value.activityVersion) || typeof value.active !== 'boolean') return false;
  switch (value.kind) {
    case 'action':
      return path(value.path) && wireObject(value.board) && (value.layout === undefined || identity(value.layout)) &&
        (value.restore === undefined || (value.restore === true && value.layout === undefined && value.textEdit === undefined)) &&
        (value.textEdit === undefined || (wireObject(value.textEdit) && wireId(value.textEdit.id) && value.textEdit.phase === 'update'));
    case 'layoutPose':
      return binding(value.binding) && counter(value.sequence) && value.sequence > 0 && wireObject(value.positions);
    case 'layoutSeal':
      return path(value.path) && identity(value.layout) && counter(value.sequence) &&
        (value.binding === undefined || binding(value.binding));
    case 'textFinish':
      return path(value.path) && wireId(value.session);
    case 'reloadResolution':
      return typeof value.acceptExternal === 'boolean' && value.board === undefined;
    default:
      return false;
  }
}

export function fingerprint(value: unknown) {
  const canonical = (item: unknown): string => {
    if (Array.isArray(item)) return '[' + item.map(canonical).join(',') + ']';
    if (wireObject(item)) {
      const keys = Object.keys(item).filter(key => item[key] !== undefined).sort();
      return '{' + keys.map(key => JSON.stringify(key) + ':' + canonical(item[key])).join(',') + '}';
    }
    if (typeof item === 'number' && !Number.isFinite(item)) return 'number:' + String(item);
    return JSON.stringify(item) ?? String(item);
  };
  return createHash('sha256').update(canonical(value)).digest('hex');
}

export function hasLayoutScope(board: Board, path: ScopePath) {
  for (let i = 0; i < path.length; i++) {
    const owner = ownerBox(board, path[i]);
    if (!owner) return false;
    if (!owner.subboard) return i === path.length - 1;
    board = owner.subboard;
  }
  return true;
}

export function replaceLayoutScope(root: Board, path: ScopePath, board: Board): Board {
  if (!path.length) return board;
  const [id, ...rest] = path;
  const owner = ownerBox(root, id);
  if (!owner) throw new Error('The edited scope is no longer installed.');
  const field = Object.hasOwn(root.boxes, id) ? 'boxes' : 'detached';
  const child = rest.length ? replaceLayoutScope(owner.subboard!, rest, board) : board;
  const updated: typeof owner = { ...owner, subboard: child };
  if (field === 'boxes' && isEmptyBoard(child)) delete updated.subboard;
  return { ...root, [field]: { ...root[field], [id]: updated } };
}
