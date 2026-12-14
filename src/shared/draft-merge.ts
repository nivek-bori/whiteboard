import { sameFormats } from './inline-format';
import {
  hasOwn, internalTreeEdges, treeMembership, validateBoard,
  type Arrow, type Board, type Box, type Tree,
} from './board';

const boxFields = [['x'], ['y'], ['text', 'formats'], ['width'], ['z'], ['color'], ['font']] as const;
const arrowFields = [['from', 'to'], ['color']] as const;
const treeFields = [['members'], ['x'], ['y']] as const;
const anchor = ['x', 'y'] as const;
const measuredBoxFields = ['text', 'formats', 'width', 'font'] as const;
const emptyTrees: Record<string, Tree> = Object.create(null);

function own<T>(records: Record<string, T>, id: string): T | undefined {
  return hasOwn(records, id) ? records[id] : undefined;
}

function equalValue(a: unknown, b: unknown): boolean {
  return a === b || (Array.isArray(a) && Array.isArray(b) &&
    a.length === b.length && a.every((value, index) => value === b[index]));
}

function sameFields<T>(a: T, b: T, fields: readonly (keyof T)[]): boolean {
  return fields.every((field) => field === 'formats'
    ? sameFormats((a as Box).formats, (b as Box).formats) : equalValue(a[field], b[field]));
}

function mergeRecords<T extends object>(
  base: Record<string, T>, candidate: Record<string, T>, live: Record<string, T>,
  fieldGroups: readonly (readonly (keyof T)[])[], label: string,
): Record<string, T> {
  let merged = live;
  function write(id: string, value: T | undefined) {
    if (merged === live) merged = Object.assign(Object.create(null), live);
    if (value === undefined) delete merged[id];
    else merged[id] = value;
  }
  for (const id of new Set([...Object.keys(base), ...Object.keys(candidate)])) {
    const before = own(base, id);
    const proposed = own(candidate, id);
    const current = own(live, id);
    const entity = `${label} “${id}”`;
    if (!before) {
      if (current) throw new Error(`${entity} already exists.`);
      write(id, proposed);
      continue;
    }
    if (!proposed) {
      if (!current) continue;
      if (!fieldGroups.every((fields) => sameFields(before, current, fields))) {
        throw new Error(`${entity} was edited after the draft removed it.`);
      }
      write(id, undefined);
      continue;
    }
    if (before === proposed) continue;
    let updated = current;
    for (const fields of fieldGroups) {
      if (sameFields(before, proposed, fields)) continue;
      if (!current || !updated) throw new Error(`${entity} was removed from the board.`);
      if (sameFields(proposed, current, fields)) continue;
      if (!sameFields(before, current, fields)) {
        throw new Error(`${entity} has conflicting changes to ${fields.join(' and ')}.`);
      }
      if (updated === current) updated = { ...current };
      for (const field of fields) {
        if (proposed[field] === undefined) delete updated[field];
        else updated[field] = proposed[field];
      }
    }
    if (updated !== current) write(id, updated);
  }
  return merged;
}

function treeOfArrow(arrow: Arrow, membership: ReadonlyMap<string, string>): string | undefined {
  const tree = membership.get(arrow.from);
  return tree === membership.get(arrow.to) ? tree : undefined;
}

function sameTreeEdges(a: readonly Arrow[], b: readonly Arrow[]): boolean {
  if (a.length !== b.length) return false;
  const pairs = new Set(a.map(({ from, to }) => `${from}\0${to}`));
  return b.every(({ from, to }) => pairs.has(`${from}\0${to}`));
}

// Grouping uses existing box bounds. Ungrouping materializes a position from the
// source tree, including its other boxes and arrows. A field merge alone would
// retain positions calculated for a tree that no longer has the same layout.
function checkTreeDependencies(base: Board, changed: Board, other: Board) {
  const beforeTrees = base.trees ?? emptyTrees;
  const changedTrees = changed.trees ?? emptyTrees;
  const otherTrees = other.trees ?? emptyTrees;
  const beforeMembership = treeMembership(base);
  const changedMembership = treeMembership(changed);
  const otherMembership = treeMembership(other);
  const releaseTrees = new Set<string>();
  for (const [id, before] of Object.entries(base.boxes)) {
    const changedBox = own(changed.boxes, id);
    const otherBox = own(other.boxes, id);
    if (!changedBox || !otherBox) continue;
    const beforeTree = beforeMembership.get(id);
    const changedTree = changedMembership.get(id);
    const otherTree = otherMembership.get(id);
    if (beforeTree === changedTree || changedTree === otherTree) continue;
    const creatingTree = changedTree !== undefined && !hasOwn(beforeTrees, changedTree);
    if (!sameFields(before, otherBox, anchor) ||
        (creatingTree && !sameFields<Box>(before, otherBox, measuredBoxFields))) {
      throw new Error(`Box “${id}” changed position or size while its tree membership changed.`);
    }
    if (beforeTree !== undefined && (changedTree === undefined || creatingTree)) releaseTrees.add(beforeTree);
  }

  for (const [id, before] of Object.entries(beforeTrees)) {
    const tree = own(changedTrees, id);
    const otherTree = own(otherTrees, id);
    if (tree && otherTree && !equalValue(tree.members, before.members) &&
        !equalValue(tree.members, otherTree.members) && !sameFields(before, otherTree, anchor)) {
      throw new Error(`Tree “${id}” moved while its membership changed.`);
    }
  }

  if (releaseTrees.size > 0) {
    const beforeEdges = internalTreeEdges(base, beforeMembership);
    const otherEdges = internalTreeEdges(other, otherMembership);
    for (const id of releaseTrees) {
      const before = beforeTrees[id];
      const tree = own(otherTrees, id);
      if (!tree || !equalValue(tree.members, before.members) || !sameFields(before, tree, anchor) ||
          tree.members.some((member) => !sameFields(base.boxes[member], other.boxes[member], measuredBoxFields)) ||
          !sameTreeEdges(beforeEdges.get(id) ?? [], otherEdges.get(id) ?? [])) {
        throw new Error(`Tree “${id}” changed layout while a member was detached.`);
      }
    }
  }

  if (beforeMembership.size === 0 && otherMembership.size === 0) return;
  for (const id of new Set([...Object.keys(base.arrows), ...Object.keys(changed.arrows)])) {
    const before = own(base.arrows, id);
    const after = own(changed.arrows, id);
    if (before && after && sameFields(before, after, arrowFields[0])) continue;
    for (const arrow of [before, after]) {
      if (!arrow) continue;
      const otherTree = treeOfArrow(arrow, otherMembership);
      if (otherTree !== treeOfArrow(arrow, beforeMembership) && otherTree !== treeOfArrow(arrow, changedMembership)) {
        throw new Error(`Arrow “${id}” changed while the tree relationship of its endpoints changed.`);
      }
    }
  }
}

export function mergeDraft(
  base: Board, candidate: Board, live: Board,
): { ok: true; board: Board } | { ok: false; error: string } {
  try {
    const boxes = mergeRecords(base.boxes, candidate.boxes, live.boxes, boxFields, 'Box');
    const arrows = mergeRecords(base.arrows, candidate.arrows, live.arrows, arrowFields, 'Arrow');
    const liveTrees = live.trees ?? emptyTrees;
    const trees = mergeRecords(base.trees ?? emptyTrees, candidate.trees ?? emptyTrees, liveTrees, treeFields, 'Tree');
    if (base !== live && base !== candidate) {
      checkTreeDependencies(base, candidate, live);
      checkTreeDependencies(base, live, candidate);
    }
    const merged: Board = boxes === live.boxes && arrows === live.arrows && trees === liveTrees ? live : {
      schemaVersion: 1, boxes, arrows,
      ...(trees === liveTrees ? (live.trees && { trees }) : Object.keys(trees).length > 0 && { trees }),
    };
    // Validate the assembled graph so cross-kind ID collisions, missing endpoints,
    // duplicate ordered arrows, invalid membership and new cycles fail atomically.
    validateBoard(merged);
    return { ok: true, board: merged };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'The merged graph is invalid.';
    return { ok: false, error: `The draft conflicts with the current board. ${detail}` };
  }
}
