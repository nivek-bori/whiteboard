import {
  BOARD_COORDINATE_LIMIT, hasOwn, internalTreeEdges, treeChildren, treeDepths, treeMembership,
  validateBoard, type Arrow, type Board, type Box, type Tree,
} from './board';
import type { Point, Rect } from './geometry';
import { arrangeTree, type LayoutNode } from './tree-layout';
import { defaultTreeLayoutMode, treeLayoutBlend, treeLayoutEngine, treeLayoutSpacing, type TreeLayoutMode } from './tree-layout-mode';

export class TreeNode<T> {
  constructor(
    readonly id: string,
    readonly drawable: T,
    readonly bounds: Rect,
  ) {}
}

export function layoutTree<T>(
  nodes: readonly TreeNode<T>[],
  edges: readonly Arrow[],
  anchor: Point,
  mode: TreeLayoutMode = defaultTreeLayoutMode,
): { placements: { node: TreeNode<T>; rect: Rect }[] } {
  const byId = new Map<string, LayoutNode>();
  const children = treeChildren(nodes.map(({ id }) => id), edges);
  const depths = treeDepths(children);
  if (depths.size !== nodes.length) throw new Error('Arrows within a tree cannot form a cycle.');

  const ranks: LayoutNode[][] = [];
  for (const [index, { id, bounds: { w, h } }] of nodes.entries()) {
    const rank = depths.get(id)!;
    const node: LayoutNode = { index, rank, w, h, parents: [], children: [] };
    byId.set(id, node);
    (ranks[rank] ??= []).push(node);
  }
  for (const [id, parent] of byId) {
    for (const child of children.get(id)!) byId.get(child)!.parents.push(parent);
  }
  // Each target's parent list is already in member order. Build the reverse
  // lists in target member order so input arrow order cannot change geometry.
  for (const child of byId.values()) {
    for (const parent of child.parents) parent.children.push(child);
  }
  const ranked = ranks.flat();
  const rectangles = arrangeTree(ranked, anchor, mode);
  return { placements: ranked.map(({ index }) => ({ node: nodes[index], rect: rectangles[index] })) };
}

// Repainting, committing and dragging a tree often request the same layout.
// Cache positions relative to its anchor. The key includes every solver input.
const previousLayouts = new WeakMap<readonly string[], { key: string; offsets: Rect[] }>();

/** Returns effective bounds for grouped members, as overrides for the measured bounds. */
export function layoutTrees(
  board: Board,
  bounds: ReadonlyMap<string, Rect>,
  mode: TreeLayoutMode = defaultTreeLayoutMode,
): { positions: Map<string, Rect> } {
  const positions = new Map<string, Rect>();
  if (!board.trees) return { positions };

  const edges = internalTreeEdges(board, treeMembership(board));
  for (const treeId of Object.keys(board.trees).sort()) {
    const tree = board.trees[treeId];
    const nodes: TreeNode<Box>[] = [];
    for (const id of tree.members) {
      const rect = bounds.get(id);
      if (rect) nodes.push(new TreeNode(id, board.boxes[id], rect));
    }
    // A partial measurement would reorder or overlap members while the caller measures them.
    if (nodes.length !== tree.members.length) continue;
    const connections = edges.get(treeId) ?? [];
    const key = JSON.stringify([treeLayoutEngine(mode), treeLayoutBlend(mode), treeLayoutSpacing(mode),
      nodes.map(n => [n.id, n.bounds.w, n.bounds.h]), connections.map(e => [e.from, e.to]).sort(([a,b], [c,d]) =>
        a < c ? -1 : a > c ? 1 : b < d ? -1 : b > d ? 1 : 0)]);
    let cached = previousLayouts.get(tree.members);
    if (cached?.key !== key) {
      const { placements } = layoutTree(nodes, connections, { x: 0, y: 0 }, mode);
      const byId = new Map(placements.map(({ node, rect }) => [node.id, rect]));
      cached = { key, offsets: tree.members.map(id => byId.get(id)!) };
      previousLayouts.set(tree.members, cached);
    }
    for (const [i, id] of tree.members.entries()) {
      const rect = cached.offsets[i];
      positions.set(id, { ...rect, x: tree.x + rect.x, y: tree.y + rect.y });
    }
  }
  return { positions };
}

/** Checks the tree-specific cycle rule. General arrow rules are checked in canConnect. */
export function canTreeConnect(board: Board, from: string, to: string): boolean {
  if (!board.trees) return true;
  const membership = treeMembership(board);
  const treeId = membership.get(from);
  if (treeId === undefined || treeId !== membership.get(to)) return true;

  const edges = internalTreeEdges(board, membership).get(treeId) ?? [];
  const children = treeChildren(board.trees[treeId].members, edges);
  const visited = new Set<string>([to]);
  const pending = [to];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id === from) return false;
    for (const child of children.get(id)!) {
      if (visited.has(child)) continue;
      visited.add(child);
      pending.push(child);
    }
  }
  return true;
}

function clampCoordinate(value: number): number {
  return Math.max(-BOARD_COORDINATE_LIMIT, Math.min(BOARD_COORDINATE_LIMIT, value));
}

function copyRecords<T>(records?: Record<string, T>): Record<string, T> {
  return Object.assign(Object.create(null), records);
}

/** Bounds are the selection's current effective world-space boxes. */
export function groupNodes(
  board: Board,
  ids: readonly string[],
  newTreeId: string,
  bounds: ReadonlyMap<string, Rect>,
): Board {
  const selected = new Set(ids.filter((id) => hasOwn(board.boxes, id)));
  if (selected.size === 0) return board;

  const membership = treeMembership(board);
  const existing = new Set<string>();
  for (const id of selected) {
    const treeId = membership.get(id);
    if (treeId !== undefined) existing.add(treeId);
  }
  const [primary] = existing;
  if (existing.size === 1 && [...selected].every((id) => membership.get(id) === primary)) return board;

  const trees = copyRecords(board.trees);
  const members: string[] = [];
  for (const treeId of existing) {
    for (const member of trees[treeId].members) members.push(member);
  }
  for (const id of selected) {
    if (!membership.has(id)) members.push(id);
  }

  const treeId = primary ?? newTreeId;
  let anchor: Point;
  if (primary !== undefined) {
    anchor = trees[primary];
    for (const id of existing) delete trees[id];
  } else {
    if (hasOwn(trees, treeId) || hasOwn(board.boxes, treeId) || hasOwn(board.arrows, treeId)) {
      throw new Error(`Tree ID "${treeId}" is already in use.`);
    }
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    for (const id of selected) {
      const box = board.boxes[id];
      const { x, y, w } = bounds.get(id) ?? { ...box, w: box.width ?? 0 };
      left = Math.min(left, x);
      right = Math.max(right, x + w);
      top = Math.min(top, y);
    }
    anchor = { x: clampCoordinate(left + (right - left) / 2), y: clampCoordinate(top) };
  }
  trees[treeId] = { members, x: anchor.x, y: anchor.y };
  const next = { ...board, trees };
  validateBoard(next);
  return next;
}

function placeBoxes(board: Board, ids: Iterable<string>, bounds: ReadonlyMap<string, Rect>): Record<string, Box> {
  let boxes = board.boxes;
  for (const id of ids) {
    const rect = bounds.get(id);
    if (!rect) continue;
    const box = board.boxes[id];
    const x = clampCoordinate(rect.x);
    const y = clampCoordinate(rect.y);
    if (x === box.x && y === box.y) continue;
    if (boxes === board.boxes) boxes = copyRecords(boxes);
    boxes[id] = { ...box, x, y };
  }
  return boxes;
}

/** Released boxes keep their effective world-space positions. */
export function ungroupNodes(board: Board, ids: readonly string[], bounds: ReadonlyMap<string, Rect>): Board {
  if (!board.trees || ids.length === 0) return board;

  const membership = treeMembership(board);
  const released = new Set(ids.filter((id) => membership.has(id)));
  if (released.size === 0) return board;

  const trees = copyRecords(board.trees);
  const changed = new Set([...released].map((id) => membership.get(id)!));
  for (const treeId of changed) {
    const tree = trees[treeId];
    const members = tree.members.filter((id) => !released.has(id));
    if (members.length > 0) trees[treeId] = { ...tree, members };
    else delete trees[treeId];
  }
  const next: Board = { ...board, boxes: placeBoxes(board, released, bounds), trees };
  if (Object.keys(trees).length === 0) delete next.trees;
  return next;
}

export function moveNodes(board: Board, ids: readonly string[], dx: number, dy: number): Board {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return board;
  const membership = treeMembership(board);
  const treeIds = new Set<string>();
  const boxIds = new Set<string>();
  for (const id of ids) {
    const treeId = membership.get(id);
    if (treeId !== undefined) treeIds.add(treeId);
    else if (hasOwn(board.boxes, id)) boxIds.add(id);
  }
  if (treeIds.size === 0 && boxIds.size === 0) return board;

  let minDx = -Infinity;
  let minDy = -Infinity;
  let maxDx = Infinity;
  let maxDy = Infinity;
  function include({ x, y }: Point) {
    minDx = Math.max(minDx, -BOARD_COORDINATE_LIMIT - x);
    maxDx = Math.min(maxDx, BOARD_COORDINATE_LIMIT - x);
    minDy = Math.max(minDy, -BOARD_COORDINATE_LIMIT - y);
    maxDy = Math.min(maxDy, BOARD_COORDINATE_LIMIT - y);
  }
  for (const id of treeIds) {
    const tree = board.trees![id];
    include(tree);
    for (const member of tree.members) boxIds.add(member);
  }
  for (const id of boxIds) include(board.boxes[id]);

  const xDelta = Math.max(minDx, Math.min(maxDx, dx));
  const yDelta = Math.max(minDy, Math.min(maxDy, dy));
  if (xDelta === 0 && yDelta === 0) return board;

  const boxes = copyRecords(board.boxes);
  for (const id of boxIds) {
    const box = boxes[id];
    // The limiting subtraction and addition can round to just outside the schema range.
    boxes[id] = { ...box, x: clampCoordinate(box.x + xDelta), y: clampCoordinate(box.y + yDelta) };
  }
  if (treeIds.size === 0) return { ...board, boxes };

  const trees = copyRecords<Tree>(board.trees);
  for (const id of treeIds) {
    const tree = trees[id];
    trees[id] = { ...tree, x: clampCoordinate(tree.x + xDelta), y: clampCoordinate(tree.y + yDelta) };
  }
  return { ...board, boxes, trees };
}

export function materializeTreePositions(
  board: Board,
  bounds: ReadonlyMap<string, Rect>,
  mode: TreeLayoutMode = defaultTreeLayoutMode,
): Board {
  if (!board.trees) return board;
  const { positions } = layoutTrees(board, bounds, mode);
  const boxes = placeBoxes(board, positions.keys(), positions);
  return boxes === board.boxes ? board : { ...board, boxes };
}
