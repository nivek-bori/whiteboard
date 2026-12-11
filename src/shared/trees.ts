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

const SIBLING_GAP = 56;
const BRANCH_GAP = 96;
const ROOT_GAP = 144;
const ROW_GAP = 64;
const FAN_OUT_GAP = 8;
const MAX_FAN_OUT_GAP = 56;

interface LayoutBranch<T> {
  node: TreeNode<T>;
  degree: number;
  parents: LayoutBranch<T>[];
  primaryParent?: LayoutBranch<T>;
  children: LayoutBranch<T>[];
  childSpan: number;
  width: number;
  offset: number;
  center: number;
}

function siblingGap<T>(left: LayoutBranch<T>, right: LayoutBranch<T>) {
  return left.children.length || right.children.length ? BRANCH_GAP : SIBLING_GAP;
}

/** Build outward from the busiest sibling, filling the shorter side first. */
function centerBusyBranches<T>(siblings: LayoutBranch<T>[]) {
  if (siblings.length < 3 || siblings.every(({ degree }) => degree === siblings[0].degree)) return;
  const [center, ...ranked] = [...siblings].sort((a, b) => b.degree - a.degree);
  const left: LayoutBranch<T>[] = [];
  const right: LayoutBranch<T>[] = [];
  let leftWidth = 0;
  let rightWidth = 0;
  for (const branch of ranked) {
    if (leftWidth <= rightWidth) {
      leftWidth += siblingGap(left.at(-1) ?? center, branch) + branch.width;
      left.push(branch);
    } else {
      rightWidth += siblingGap(right.at(-1) ?? center, branch) + branch.width;
      right.push(branch);
    }
  }

  let index = 0;
  for (let i = left.length - 1; i >= 0; i--) siblings[index++] = left[i];
  siblings[index++] = center;
  for (const branch of right) siblings[index++] = branch;
}

function measureFamily<T>(family: LayoutBranch<T>[], roots: boolean): number {
  let width = 0;
  for (const [index, branch] of family.entries()) {
    if (index > 0) width += roots ? ROOT_GAP : siblingGap(family[index - 1], branch);
    branch.offset = width + branch.width / 2;
    width += branch.width;
  }
  return width;
}

function positionBranches<T>(branches: LayoutBranch<T>[], roots: LayoutBranch<T>[], orderByDegree: boolean) {
  // Each branch gets the greater of its own width and its packed children's full span.
  // Reverse topological order computes that span once, even on deep chains.
  for (let i = branches.length - 1; i >= 0; i--) {
    const branch = branches[i];
    if (orderByDegree) centerBusyBranches(branch.children);
    branch.childSpan = measureFamily(branch.children, false);
    branch.width = Math.max(branch.node.bounds.w, branch.childSpan);
  }
  const forestWidth = measureFamily(roots, true);
  for (const root of roots) root.center = root.offset - forestWidth / 2;
  for (const parent of branches) {
    const left = parent.center - parent.childSpan / 2;
    for (const child of parent.children) child.center = left + child.offset;
  }
}

/** Let shared edges pull their endpoints toward one another within each sibling family. */
function orderSharedBranches<T>(branches: LayoutBranch<T>[]): boolean {
  const neighbors = new Map<LayoutBranch<T>, { sum: number; count: number }>();
  function include(branch: LayoutBranch<T>, neighbor: LayoutBranch<T>) {
    const entry = neighbors.get(branch) ?? { sum: branch.center, count: 1 };
    entry.sum += neighbor.center;
    entry.count++;
    neighbors.set(branch, entry);
  }
  for (const branch of branches) {
    for (const parent of branch.parents) {
      if (parent === branch.primaryParent) continue;
      include(branch, parent);
      include(parent, branch);
    }
  }
  if (neighbors.size === 0) return false;

  function barycenter(branch: LayoutBranch<T>) {
    const entry = neighbors.get(branch);
    return entry ? entry.sum / entry.count : branch.center;
  }
  let reordered = false;
  for (const { children } of branches) {
    if (children.length < 2 || !children.some((child) => neighbors.has(child))) continue;
    children.sort((a, b) => barycenter(a) - barycenter(b));
    reordered = true;
  }
  return reordered;
}

export function layoutTree<T>(
  nodes: readonly TreeNode<T>[],
  edges: readonly Arrow[],
  anchor: Point,
): { placements: { node: TreeNode<T>; rect: Rect }[] } {
  const placements: { node: TreeNode<T>; rect: Rect }[] = [];
  if (nodes.length === 0) return { placements };

  const children = treeChildren(nodes.map(({ id }) => id), edges);
  const depths = treeDepths(children);
  if (depths.size !== nodes.length) throw new Error('Arrows within a tree cannot form a cycle.');

  const byId = new Map<string, LayoutBranch<T>>();
  for (const node of nodes) {
    byId.set(node.id, {
      node, degree: children.get(node.id)!.size, parents: [], children: [],
      childSpan: 0, width: 0, offset: 0, center: 0,
    });
  }
  for (const [id, parent] of byId) {
    for (const child of children.get(id)!) byId.get(child)!.parents.push(parent);
  }
  const rows: LayoutBranch<T>[][] = [];
  for (const [id, branch] of byId) {
    const depth = depths.get(id)!;
    (rows[depth] ??= []).push(branch);
    // At least one parent is on the preceding rank. Use member order to break ties.
    const primary = branch.parents.find(({ node }) => depths.get(node.id) === depth - 1);
    if (primary) {
      branch.primaryParent = primary;
      primary.children.push(branch);
    }
  }
  const branches = Array.from(depths.keys(), (id) => byId.get(id)!);
  positionBranches(branches, rows[0], true);
  if (orderSharedBranches(branches)) positionBranches(branches, rows[0], false);

  let y = anchor.y;
  for (const members of rows) {
    let height = 0;
    let fanOut = 0;
    for (const { node, center, degree } of members) {
      const { w, h } = node.bounds;
      placements.push({ node, rect: { x: anchor.x + center - w / 2, y, w, h } });
      height = Math.max(height, h);
      fanOut = Math.max(fanOut, degree);
    }
    y += height + ROW_GAP + Math.min(MAX_FAN_OUT_GAP, Math.max(0, fanOut - 1) * FAN_OUT_GAP);
  }
  return { placements };
}

/** Returns effective bounds for grouped members, as overrides for the measured bounds. */
export function layoutTrees(
  board: Board,
  bounds: ReadonlyMap<string, Rect>,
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
    const { placements } = layoutTree(nodes, edges.get(treeId) ?? [], tree);
    for (const { node, rect } of placements) positions.set(node.id, rect);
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

export function materializeTreePositions(board: Board, bounds: ReadonlyMap<string, Rect>): Board {
  if (!board.trees) return board;
  const { positions } = layoutTrees(board, bounds);
  const boxes = placeBoxes(board, positions.keys(), positions);
  return boxes === board.boxes ? board : { ...board, boxes };
}
