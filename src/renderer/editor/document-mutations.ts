import { emptyBoard, hasOwn, isEmptyBoard, type ActiveBoard, type ActiveComponent, type Board, type Box, type Tree } from '../../shared/board';
import type { DocumentHead, EditorTransactionAck, EditorTransactionRequest, PositionMap, SaveTarget } from '../../shared/ipc';
import { layoutMetrics, recordLayoutMetric } from './layout-metrics';
import { boardAtPath, ownerBox, sameStructure } from '../../shared/subboard';

export function scopeReducer(before: Board, after: Board): (current: Board) => Board {
  function mergeFields<T extends object>(old: T, next: T, current: T): T {
    const result = { ...current };
    for (const key of new Set([...Object.keys(old), ...Object.keys(next)]) as Set<keyof T>) {
      if (sameStructure(old[key], next[key])) continue;
      if (!Object.hasOwn(next, key)) delete result[key];
      else result[key] = next[key];
    }
    return result;
  }
  function mergeRecords<T extends object>(old: Record<string, T> = {}, next: Record<string, T> = {},
    current: Record<string, T> = {}, merge = mergeFields<T>): Record<string, T> {
    const result: Record<string, T> = Object.assign(Object.create(null), current);
    for (const id of new Set([...Object.keys(old), ...Object.keys(next)])) {
      if (!hasOwn(next, id)) delete result[id];
      else if (!hasOwn(old, id)) result[id] = next[id];
      else if (!sameStructure(old[id], next[id]) && hasOwn(current, id)) result[id] = merge(old[id], next[id], current[id]);
    }
    return result;
  }
  function mergeBox(old: Box, next: Box, current: Box): Box {
    const result = mergeFields(old, next, current);
    if (old.subboard && next.subboard && current.subboard && !sameStructure(old.subboard, next.subboard)) {
      result.subboard = scopeReducer(old.subboard, next.subboard)(current.subboard);
    }
    return result;
  }
  return current => {
    const board = { ...current, boxes: mergeRecords(before.boxes, after.boxes, current.boxes, mergeBox),
      arrows: mergeRecords(before.arrows, after.arrows, current.arrows) } as Board;
    if (!sameStructure(before.trees, after.trees)) {
      Object.assign(board, { trees: mergeRecords<Tree | ActiveComponent>(before.trees, after.trees, current.trees) });
    }
    if (!sameStructure(before.detached, after.detached)) {
      board.detached = mergeRecords(before.detached, after.detached, current.detached, mergeBox);
    }
    return board;
  };
}

export function releaseGeometry(before: ActiveBoard, after: ActiveBoard, current: Board, heldResize: boolean): Board {
  if (current.schemaVersion !== 2) return current;
  let boxes = current.boxes;
  for (const [id, next] of Object.entries(after.boxes)) {
    if (!hasOwn(boxes, id)) continue;
    const previous = Object.hasOwn(before.boxes, id) ? before.boxes[id] : undefined;
    const x = previous?.x !== next.x ? next.x : boxes[id].x;
    const y = previous?.y !== next.y ? next.y : boxes[id].y;
    const resize = heldResize && previous && previous.width !== next.width;
    if (x === boxes[id].x && y === boxes[id].y && !resize) continue;
    if (boxes === current.boxes) boxes = Object.assign(Object.create(null), boxes);
    const box = boxes[id] = { ...boxes[id], x, y };
    if (resize) {
      if (next.width === undefined) delete box.width;
      else box.width = next.width;
    }
  }
  let trees = current.trees;
  for (const [id, next] of Object.entries(after.trees ?? {})) {
    if (next.layout !== 'tree' || !trees || !Object.hasOwn(trees, id)) continue;
    const tree = trees[id];
    const previous = before.trees?.[id];
    if (tree.layout !== 'tree' || sameStructure(tree.order, next.order) ||
      (previous?.layout === 'tree' && sameStructure(previous.order, next.order))) continue;
    trees = { ...trees, [id]: { ...tree, order: next.order } };
  }
  return boxes === current.boxes && trees === current.trees ? current : { ...current, boxes, trees };
}

export function scopePose(board: Board, base: PositionMap, positions: PositionMap): Board {
  const boxes: Record<string, Box> = Object.assign(Object.create(null), board.boxes);
  for (const [id, point] of Object.entries(base)) {
    const next = hasOwn(positions, id) ? positions[id] : point;
    if (hasOwn(boxes, id) && (boxes[id].x !== next.x || boxes[id].y !== next.y)) {
      boxes[id] = { ...boxes[id], ...next };
    }
  }
  return { ...board, boxes };
}

export function replaceScope(root: Board, path: readonly string[], board: Board): Board {
  if (!path.length) return board;
  const [id, ...rest] = path;
  const owner = ownerBox(root, id);
  if (!owner) throw new Error('The edited board no longer has an owner');
  const subboard = replaceScope(boardAtPath(root, [id]), rest, board);
  const field = hasOwn(root.boxes, id) ? 'boxes' : 'detached';
  const replacement = { ...owner, subboard };
  if (field === 'boxes' && isEmptyBoard(subboard)) delete (replacement as Box).subboard;
  return { ...root, [field]: { ...root[field], [id]: replacement } };
}

export type ScopeIntent = {
  path: readonly string[];
  apply(scope: Board): Board;
  keepOwners?: ReadonlySet<string>;
};

export class DocumentMutations {
  readonly pending: ScopeIntent[] = [];
  save?: SaveTarget;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(public head: DocumentHead, public board: Board) {}

  get optimistic(): Board {
    return this.pending.reduce((root, intent) => replaceScope(root, intent.path, this.scope(root, intent)), this.board);
  }

  scope(root: Board, { path, apply, keepOwners }: ScopeIntent): Board {
    const current = boardAtPath(root, path);
    const wanted = apply(current);
    const detached: Record<string, Box> = Object.assign(Object.create(null), wanted.detached);
    for (const [id, box] of Object.entries(current.boxes)) {
      if (hasOwn(wanted.boxes, id) || hasOwn(detached, id)) continue;
      if (box.subboard) detached[id] = box;
      else if (keepOwners?.has(id)) detached[id] = { ...box, subboard: emptyBoard(current.schemaVersion) };
    }
    for (const id of Object.keys(detached)) if (hasOwn(wanted.boxes, id)) delete detached[id];
    const { detached: _old, ...scope } = wanted;
    return Object.keys(detached).length ? { ...scope, detached } : scope;
  }

  serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  async send(request: EditorTransactionRequest): Promise<EditorTransactionAck> {
    const metrics = layoutMetrics();
    const start = metrics ? performance.now() : 0;
    try {
      let ack: EditorTransactionAck;
      try { ack = await window.boards.transact(request); }
      catch { ack = await window.boards.transact(request); }
      if (ack.status === 'rejected' && ack.retry === 'same-request') ack = await window.boards.transact(request);
      if (ack.requestId !== request.requestId || (ack.status === 'accepted' &&
        (ack.kind !== request.kind || ack.save.token !== request.token))) {
        throw new Error('The board acknowledgement did not match its request');
      }
      if (ack.status === 'accepted' && (ack.head.revision > this.head.revision ||
        ack.head.revision === this.head.revision && ack.head.generation >= this.head.generation)) {
        this.head = ack.head;
        this.save = ack.save;
      }
      return ack;
    } finally {
      if (metrics) recordLayoutMetric(metrics, 'acceptance', performance.now() - start);
    }
  }
}

export async function waitForLayoutDurability(target: SaveTarget) {
  const metrics = layoutMetrics();
  const start = metrics ? performance.now() : 0;
  try {
    return await window.boards.awaitDurability({ requestId: crypto.randomUUID(), target });
  } finally {
    if (metrics) recordLayoutMetric(metrics, 'durability', performance.now() - start);
  }
}
