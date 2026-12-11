import {
  BOARD_COORDINATE_LIMIT, hasOwn, internalTreeEdges, treeChildren, treeDepths, treeMembership,
  validateBoard, type Arrow, type Board, type Box, type Tree,
} from './board';
import type { Point, Rect } from './geometry';

export class TreeNode<T> {
  constructor(
    readonly id: string,
    readonly drawable: T,
    readonly bounds: Rect,
  ) {}
}

type RowGuide = { row: number; x1: number; x2: number; y: number };

const COLUMN_GAP = 36;
const ROW_GAP = 36;
const GUIDE_OVERHANG = 12;
const GUIDE_OFFSET = 8;

export function layoutTree<T>(
  nodes: readonly TreeNode<T>[],
  edges: readonly Arrow[],
  anchor: Point,
): { placements: { node: TreeNode<T>; rect: Rect }[]; guides: RowGuide[] } {
  const placements: { node: TreeNode<T>; rect: Rect }[] = [];
  const guides: RowGuide[] = [];
  if (nodes.length === 0) return { placements, guides };

  const children = treeChildren(nodes.map(({ id }) => id), edges);
  const depths = treeDepths(children);
  if (depths.size !== nodes.length) throw new Error('Arrows within a tree cannot form a cycle.');

  const rows: TreeNode<T>[][] = [];
  for (const node of nodes) (rows[depths.get(node.id)!] ??= []).push(node);

  let treeRadius = 0;
  let y = anchor.y;
  for (const [row, members] of rows.entries()) {
    // Stable sort keeps the declared member order when child counts match.
    members.sort((a, b) => children.get(b.id)!.size - children.get(a.id)!.size);
    const [center, ...remaining] = members;
    const { w: centerWidth, h: centerHeight } = center.bounds;
    placements.push({ node: center, rect: { x: anchor.x - centerWidth / 2, y, w: centerWidth, h: centerHeight } });
    let leftExtent = centerWidth / 2;
    let rightExtent = centerWidth / 2;
    let rankRadius = 0;
    let previousDegree = children.get(center.id)!.size;
    let height = centerHeight;
    for (const node of remaining) {
      const { w, h } = node.bounds;
      const onLeft = leftExtent <= rightExtent;
      const sideExtent = onLeft ? leftExtent : rightExtent;
      // A wide, higher-ranked member can set a larger radius than the opposite side needs for clearance.
      const degree = children.get(node.id)!.size;
      const rankGap = degree < previousDegree ? 8 : 0;
      rankRadius = Math.max(rankRadius + rankGap, sideExtent + COLUMN_GAP + w / 2);
      previousDegree = degree;
      const extent = rankRadius + w / 2;
      if (onLeft) leftExtent = extent;
      else rightExtent = extent;
      const x = anchor.x + (onLeft ? -rankRadius : rankRadius) - w / 2;
      placements.push({ node, rect: { x, y, w, h } });
      height = Math.max(height, h);
    }
    treeRadius = Math.max(treeRadius, leftExtent, rightExtent);
    guides.push({ row, x1: 0, x2: 0, y: y + height + GUIDE_OFFSET });
    y += height + ROW_GAP;
  }

  for (const guide of guides) {
    guide.x1 = anchor.x - treeRadius - GUIDE_OVERHANG;
    guide.x2 = anchor.x + treeRadius + GUIDE_OVERHANG;
  }
  return { placements, guides };
}

/** Returns effective bounds for grouped members, as overrides for the measured bounds. */
export function layoutTrees(
  board: Board,
  bounds: ReadonlyMap<string, Rect>,
): { positions: Map<string, Rect>; guides: (RowGuide & { treeId: string })[] } {
  const positions = new Map<string, Rect>();
  const guides: (RowGuide & { treeId: string })[] = [];
  if (!board.trees) return { positions, guides };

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
    const layout = layoutTree(nodes, edges.get(treeId) ?? [], tree);
    for (const { node, rect } of layout.placements) positions.set(node.id, rect);
    for (const guide of layout.guides) guides.push({ treeId, ...guide });
  }
  return { positions, guides };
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

export function materializeTreePositions(board: Board, bounds: ReadonlyMap<string, Rect>): Board {
  if (!board.trees) return board;
  const { positions } = layoutTrees(board, bounds);
  const boxes = placeBoxes(board, positions.keys(), positions);
  return boxes === board.boxes ? board : { ...board, boxes };
}
