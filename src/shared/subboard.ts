import { emptyBoard, hasOwn, isEmptyBoard, validateBoard, type Board, type Box } from './board';

export function hasSubboard(box: Box | undefined): boolean {
  return box?.subboard !== undefined && !isEmptyBoard(box.subboard);
}

export function ownerBox(board: Board, id: string): Box | undefined {
  if (hasOwn(board.boxes, id)) return board.boxes[id];
  if (board.detached && hasOwn(board.detached, id)) return board.detached[id];
}

export function getSubboard(board: Board, ownerId: string): Board {
  return ownerBox(board, ownerId)?.subboard ?? emptyBoard(board.schemaVersion);
}

/** Resolve a board from its sequence of owning box IDs, with [] denoting the root. */
export function boardAtPath(root: Board, path: readonly string[]): Board {
  return path.reduce(getSubboard, root);
}

export function setBoardAtPath(root: Board, path: readonly string[], value: Board, keepOwners?: ReadonlySet<string>): Board {
  if (value.schemaVersion !== root.schemaVersion) {
    throw new Error(`schemaVersion: expected schemaVersion ${root.schemaVersion}`);
  }
  if (!path.length) return keepSubboards(root, value, keepOwners);
  const [owner, ...rest] = path;
  const current = getSubboard(root, owner);
  const next = setBoardAtPath(current, rest, value, keepOwners);
  return next === current ? root : writeSubboard(root, owner, next);
}

function keepSubboards(current: Board, next: Board, keepOwners?: ReadonlySet<string>): Board {
  if (next === current) return current;
  let changed = false;
  const boxes: Board['boxes'] = Object.create(null);
  for (const [id, box] of Object.entries(next.boxes)) {
    const owner = ownerBox(current, id);
    const subboard = owner ? owner.subboard : box.subboard;
    boxes[id] = box;
    if (box.subboard === subboard) continue;
    changed = true;
    boxes[id] = { ...box, subboard };
    if (!subboard) delete boxes[id].subboard;
  }
  const detached: Board['boxes'] = Object.create(null);
  for (const [id, box] of [...Object.entries(current.detached ?? {}), ...Object.entries(current.boxes)]) {
    if (hasOwn(next.boxes, id)) continue;
    if (box.subboard) detached[id] = box;
    else if (keepOwners?.has(id)) detached[id] = { ...box, subboard: emptyBoard(current.schemaVersion) };
  }
  const ids = Object.keys(detached);
  const previous = next.detached ?? {};
  if (!changed && ids.length === Object.keys(previous).length && ids.every(id => previous[id] === detached[id])) return next;
  const { detached: _stale, ...board } = next;
  return { ...board, boxes, ...(ids.length && { detached }) };
}

export function subboardPaths(board: Board, path: readonly string[] = []): string[][] {
  return [...Object.entries(board.boxes), ...Object.entries(board.detached ?? {})].flatMap(([id, box]) =>
    box.subboard ? [[...path, id], ...subboardPaths(box.subboard, [...path, id])] : []);
}

/** Structural equality of board data: ignores prototypes, key order and undefined-valued fields. */
export function sameStructure(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameStructure(value, right[index]));
  }
  const before = left as Record<string, unknown>;
  const after = right as Record<string, unknown>;
  const keys = Object.keys(before).filter((key) => before[key] !== undefined);
  return keys.length === Object.keys(after).filter((key) => after[key] !== undefined).length &&
    keys.every((key) => hasOwn(after, key) && sameStructure(before[key], after[key]));
}

export function sameBoard(a: Board | undefined, b: Board | undefined): boolean {
  return sameStructure(a, b);
}

export function setSubboard(board: Board, ownerId: string, sub: Board): Board {
  return hasOwn(board.boxes, ownerId) ? writeSubboard(board, ownerId, sub) : board;
}

function writeSubboard(board: Board, ownerId: string, sub: Board): Board {
  const owner = ownerBox(board, ownerId);
  const field = hasOwn(board.boxes, ownerId) ? 'boxes' : 'detached';
  if (sub.schemaVersion !== board.schemaVersion) {
    throw new Error(`${field}.${ownerId}.subboard.schemaVersion: expected schemaVersion ${board.schemaVersion}`);
  }
  const nextSubboard = isEmptyBoard(sub) && (field === 'boxes' || !owner) ? undefined : sub;
  if (sameBoard(owner?.subboard, nextSubboard)) return board;
  const updated: Box = { ...(owner ?? { x: 0, y: 0, text: 'Untitled' }), subboard: nextSubboard };
  if (!nextSubboard) delete updated.subboard;
  const next = { ...board, [field]: Object.assign(Object.create(null), board[field], { [ownerId]: updated }) };
  validateBoard(next);
  return next;
}

/** Compare or lay out the outer board independently of its nested contents. */
export function stripSubboards(board: Board): Board {
  let boxes: Board['boxes'] | undefined;
  for (const [id, box] of Object.entries(board.boxes)) {
    if (box.subboard === undefined) continue;
    boxes ??= Object.assign(Object.create(null), board.boxes) as Board['boxes'];
    const rest = { ...box };
    delete rest.subboard;
    boxes[id] = rest;
  }
  if (!boxes && !board.detached) return board;
  const { detached: _detached, ...own } = board;
  return { ...own, boxes: boxes ?? board.boxes };
}
