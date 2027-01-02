import {
  emptyBoard, hasOwn, isEmptyBoard, pruneLegacyTreeMembers, validateBoard,
  type Arrow, type Board, type Box, type Tree,
} from './board';
import { maxBoxWidth } from './board-image';
import { appendRun, sameFormats, type FormatRun } from './inline-format';
import { sameBoard, sameStructure } from './subboard';
import { mergeText } from './text-merge';

export interface MergePolicy {
  prefer: 'ours' | 'theirs';
  oursDeletes: boolean;
  theirsDeletes: boolean;
  editing?: ReadonlySet<string>;
  deletions?: ReadonlyMap<string, 'app' | 'file'>;
}

export const appOverFile: MergePolicy = { prefer: 'ours', oursDeletes: true, theirsDeletes: false };
export const laterWindow: MergePolicy = { prefer: 'theirs', oursDeletes: true, theirsDeletes: true };

export class MergeFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MergeFailure';
  }
}

type Records<T> = Record<string, T>;
const scalarFields = ['width', 'z', 'color', 'font', 'aiProtected', 'image'] as const;

function own<T>(records: Records<T> | undefined, id: string): T | undefined {
  return records && hasOwn(records, id) ? records[id] : undefined;
}

function pick<T>(base: T | undefined, ours: T | undefined, theirs: T | undefined, policy: MergePolicy): T | undefined {
  if (sameStructure(ours, theirs) || sameStructure(theirs, base)) return ours;
  if (sameStructure(ours, base)) return theirs;
  return policy.prefer === 'ours' ? ours : theirs;
}

function canonicalFormats(formats: readonly FormatRun[] | undefined): FormatRun[] {
  const result: FormatRun[] = [];
  for (const run of formats ?? []) appendRun(result, run.start, run.end, run);
  return result;
}

function sameText(left: Box | undefined, right: Box | undefined): boolean {
  return (left?.text ?? '') === (right?.text ?? '') &&
    sameFormats(canonicalFormats(left?.formats), canonicalFormats(right?.formats));
}

function childPolicy(policy: MergePolicy, owner: string): MergePolicy {
  if (!policy.editing?.size && !policy.deletions?.size) return policy;
  const paths = [...policy.editing ?? []].filter(path => path.startsWith(owner + '/'));
  const removals = [...policy.deletions ?? []].filter(([path]) => path.startsWith(owner + '/'));
  return {
    ...policy, editing: new Set(paths.map(path => path.slice(owner.length + 1))),
    deletions: new Map(removals.map(([path, author]) => [path.slice(owner.length + 1), author])),
  };
}

function mergeSubboard(base: Board | undefined, ours: Board | undefined, theirs: Board | undefined, policy: MergePolicy) {
  if (sameBoard(ours, theirs) || sameBoard(theirs, base)) return ours;
  if (!policy.editing?.size && !policy.deletions?.size && sameBoard(ours, base)) return theirs;
  const merged = mergeBoards(base ?? emptyBoard(), ours ?? emptyBoard(), theirs ?? emptyBoard(), policy);
  return isEmptyBoard(merged) ? undefined : merged;
}

function mergeBox(base: Box | undefined, ours: Box, theirs: Box, policy: MergePolicy, id: string): Box {
  const position = pick(base && { x: base.x, y: base.y }, { x: ours.x, y: ours.y }, { x: theirs.x, y: theirs.y }, policy)!;
  let written: { text: string; formats?: FormatRun[] };
  if (sameText(ours, theirs) || sameText(theirs, base)) written = ours;
  else if (sameText(ours, base)) written = theirs;
  else if (ours.text !== theirs.text && !ours.formats && !theirs.formats && theirs.text.includes(ours.text)) written = theirs;
  else if (ours.text !== theirs.text && !ours.formats && !theirs.formats && ours.text.includes(theirs.text)) written = ours;
  else {
    written = mergeText({ text: base?.text ?? '', formats: base?.formats }, ours, theirs);
    if (!/\S/.test(written.text)) written = policy.prefer === 'ours' ? ours : theirs;
  }
  const merged: Box = { x: position.x, y: position.y, text: written.text };
  if (written.formats?.length) merged.formats = written.formats;
  for (const field of scalarFields) {
    const value = pick(base?.[field], ours[field], theirs[field], policy);
    if (value !== undefined) (merged as unknown as Record<string, unknown>)[field] = value;
  }
  const subboard = mergeSubboard(base?.subboard, ours.subboard, theirs.subboard, childPolicy(policy, id));
  if (subboard) merged.subboard = subboard;
  if (merged.image && merged.width) merged.width = Math.min(merged.width, maxBoxWidth(merged));
  return merged;
}

function mergeArrow(base: Arrow | undefined, ours: Arrow, theirs: Arrow, policy: MergePolicy): Arrow {
  const ends = pick(base && { from: base.from, to: base.to }, { from: ours.from, to: ours.to }, { from: theirs.from, to: theirs.to }, policy)!;
  const merged: Arrow = { from: ends.from, to: ends.to };
  const color = pick(base?.color, ours.color, theirs.color, policy);
  if (color !== undefined) merged.color = color;
  const aiProtected = pick(base?.aiProtected, ours.aiProtected, theirs.aiProtected, policy);
  if (aiProtected !== undefined) merged.aiProtected = aiProtected;
  return merged;
}

function mergeRecords<T extends object>(
  base: Records<T>, ours: Records<T>, theirs: Records<T>, policy: MergePolicy,
  combine: (base: T | undefined, ours: T, theirs: T, policy: MergePolicy, id: string) => T,
): Records<T> {
  const merged: Records<T> = Object.create(null);
  for (const id of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    const before = own(base, id);
    const mine = own(ours, id);
    const other = own(theirs, id);
    if (mine && other) merged[id] = mine === other || sameStructure(mine, other) ? mine : combine(before, mine, other, policy, id);
    else if (mine) {
      if (!before || policy.editing?.has(id) || (!policy.theirsDeletes && !sameStructure(before, mine))) merged[id] = mine;
    } else if (other) {
      const author = policy.deletions?.get(id);
      if (author !== 'app' && (!before || ((!policy.oursDeletes || author === 'file') && !sameStructure(before, other)))) {
        merged[id] = other;
      }
    }
  }
  return merged;
}

function freshId(id: string, taken: (candidate: string) => boolean): string {
  for (let suffix = 2; ; suffix++) {
    const ending = `_${suffix}`;
    const candidate = id.slice(0, 64 - ending.length) + ending;
    if (!taken(candidate)) return candidate;
  }
}

function repairArrows(arrows: Records<Arrow>, boxes: Records<Box>, base: Board, ours: Board, theirs: Board, policy: MergePolicy) {
  for (const id of Object.keys(arrows)) {
    if (!hasOwn(boxes, id)) continue;
    const renamed = freshId(id, candidate => hasOwn(boxes, candidate) || hasOwn(arrows, candidate));
    arrows[renamed] = arrows[id];
    delete arrows[id];
  }
  for (const [id, arrow] of Object.entries(arrows)) {
    for (const end of [arrow.from, arrow.to]) {
      if (hasOwn(boxes, end)) continue;
      const mine = own(ours.boxes, end);
      const other = own(theirs.boxes, end);
      if (mine && !other && !policy.theirsDeletes) boxes[end] = mine;
      else if (other && !mine && (!policy.oursDeletes || policy.deletions?.get(end) === 'file')) boxes[end] = other;
      else delete arrows[id];
    }
  }
  const pairs = new Map<string, string>();
  const rank = (id: string) => hasOwn(base.arrows, id) ? 0 : hasOwn((policy.prefer === 'ours' ? ours : theirs).arrows, id) ? 1 : 2;
  for (const id of Object.keys(arrows).sort((left, right) => rank(left) - rank(right) || (left < right ? -1 : 1))) {
    const pair = `${arrows[id].from}\0${arrows[id].to}`;
    if (pairs.has(pair)) delete arrows[id];
    else pairs.set(pair, id);
  }
}

function mergeTrees(base: Board, ours: Board, theirs: Board, boxes: Records<Box>, arrows: Records<Arrow>, policy: MergePolicy) {
  if (ours.trees === undefined && theirs.trees === undefined) return undefined;
  const merged = mergeRecords<Tree>(base.trees ?? {}, ours.trees ?? {}, theirs.trees ?? {}, policy,
    (before, mine, other) => pick(before, mine, other, policy)!);
  for (const id of Object.keys(merged)) if (hasOwn(boxes, id) || hasOwn(arrows, id)) delete merged[id];
  const pruned = pruneLegacyTreeMembers({ schemaVersion: 1, boxes, arrows, trees: merged }).trees!;
  const trees: Records<Tree> = Object.create(null);
  const placed = new Set<string>();
  for (const id of Object.keys(pruned).sort()) {
    const members = pruned[id].members.filter(member => !placed.has(member));
    if (!members.length) continue;
    for (const member of members) placed.add(member);
    const tree: Tree = { ...pruned[id], members };
    if (tree.offsets) {
      tree.offsets = Object.fromEntries(Object.entries(tree.offsets).filter(([member]) => members.includes(member)));
    }
    trees[id] = tree;
  }
  return Object.keys(trees).length || (ours.trees !== undefined && theirs.trees !== undefined) ? trees : undefined;
}

export function mergeBoards(base: Board, ours: Board, theirs: Board, policy: MergePolicy): Board {
  if (ours === theirs || sameBoard(ours, theirs) || sameBoard(theirs, base)) return ours;
  if (!policy.editing?.size && !policy.deletions?.size && sameBoard(ours, base)) return theirs;
  const boxes = mergeRecords(base.boxes, ours.boxes, theirs.boxes, policy, mergeBox);
  const arrows = mergeRecords(base.arrows, ours.arrows, theirs.arrows, policy, mergeArrow);
  for (const [id, box] of Object.entries(boxes)) {
    if (box.text.length <= 32_768 || [...box.text].length <= 32_768) continue;
    const primary = (policy.prefer === 'ours' ? ours : theirs).boxes[id];
    const extra = (policy.prefer === 'ours' ? theirs : ours).boxes[id];
    boxes[id] = { ...box, text: primary.text, formats: primary.formats };
    const copy = freshId(id, candidate => [boxes, arrows, ours.detached, theirs.detached, ours.trees, theirs.trees]
      .some(records => records && hasOwn(records, candidate)));
    const offset = (box.width ?? 400) + 64;
    const x = box.x + offset > 1_000_000 ? box.x - offset : box.x + offset;
    boxes[copy] = { x, y: box.y, width: box.width ?? 400, text: extra.text, formats: extra.formats };
  }
  repairArrows(arrows, boxes, base, ours, theirs, policy);
  const merged: Board = { schemaVersion: 1, boxes, arrows };
  const trees = mergeTrees(base, ours, theirs, boxes, arrows, policy);
  if (trees) merged.trees = trees;
  const detached = mergeRecords(base.detached ?? {}, ours.detached ?? {}, theirs.detached ?? {}, policy, mergeBox);
  for (const id of new Set([...Object.keys(detached), ...Object.keys(boxes)])) {
    const owner = own(boxes, id) ?? own(detached, id)!;
    if (hasOwn(boxes, id)) delete detached[id];
    const mine = own(ours.boxes, id) ?? own(ours.detached, id);
    const other = own(theirs.boxes, id) ?? own(theirs.detached, id);
    if (!mine || !other || !!own(ours.boxes, id) === !!own(theirs.boxes, id)) continue;
    const prior = own(base.boxes, id) ?? own(base.detached, id);
    const subboard = mergeSubboard(prior?.subboard, mine.subboard, other.subboard, childPolicy(policy, id));
    const records = hasOwn(boxes, id) ? boxes : detached;
    records[id] = { ...owner, subboard: subboard ?? emptyBoard() };
  }
  if (Object.keys(detached).length) merged.detached = detached;
  try {
    validateBoard(merged);
  } catch (error) {
    throw new MergeFailure(error instanceof Error ? error.message : String(error));
  }
  if (sameBoard(merged, ours)) return ours;
  return sameBoard(merged, theirs) ? theirs : merged;
}
