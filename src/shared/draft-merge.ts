import { sameFormats } from './inline-format';
import { AiProtectionError, assertAiEditAllowed, setAiProtection } from './ai-protection';
import { sameBoard } from './subboard';
import {
  emptyBoard, hasOwn, pruneLegacyTreeMembers, validateBoard,
  type Arrow, type Board, type Box,
} from './board';

const boxFields = [['x'], ['y'], ['text', 'formats'], ['width'], ['z'], ['color'], ['font'], ['aiProtected'], ['subboard'], ['image']] as const;
const arrowFields = [['from', 'to'], ['color'], ['aiProtected']] as const;
const noSubboard = emptyBoard();

function own<T>(records: Record<string, T>, id: string): T | undefined {
  return hasOwn(records, id) ? records[id] : undefined;
}

function equalValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, index) => equalValue(value, b[index]));
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every((key) => hasOwn(right, key) && equalValue(left[key], right[key]));
}

function sameFields<T>(a: T, b: T, fields: readonly (keyof T)[]): boolean {
  return fields.every((field) => {
    if (field === 'formats') return sameFormats((a as Box).formats, (b as Box).formats);
    if (field === 'subboard') return sameBoard((a as Box).subboard, (b as Box).subboard);
    return equalValue(a[field], b[field]);
  });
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
      if (fields[0] === 'subboard') {
        const existing = (current as Box).subboard;
        const subboard = mergeSubboard((before as Box).subboard, (proposed as Box).subboard, existing, entity);
        if (subboard === existing) continue;
        if (updated === current) updated = { ...current };
        if (subboard === undefined) delete (updated as Box).subboard;
        else (updated as Box).subboard = subboard;
        continue;
      }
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

function mergeSubboard(
  base: Board | undefined, candidate: Board | undefined, live: Board | undefined, entity: string,
): Board | undefined {
  if (!candidate || !live) {
    if (candidate === live) return live;
    if (sameBoard(base, live)) return candidate;
    throw new Error(`${entity} has conflicting changes to its subboard because one side removed it.`);
  }
  try {
    const merged = mergeBoards(base ?? noSubboard, candidate, live);
    return Object.keys(merged.boxes).length ? merged : undefined;
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'The merged graph is invalid.';
    throw new Error(`In the subboard of ${entity}, ${detail}`);
  }
}

function mergeBoards(base: Board, candidate: Board, live: Board): Board {
  const boxes = mergeRecords(base.boxes, candidate.boxes, live.boxes, boxFields, 'Box');
  const arrows = mergeRecords(base.arrows, candidate.arrows, live.arrows, arrowFields, 'Arrow');
  if (boxes === live.boxes && arrows === live.arrows) return live;
  const merged = pruneLegacyTreeMembers({ ...live, boxes, arrows });
  validateBoard(merged);
  return merged;
}

export function mergeDraft(
  base: Board, candidate: Board, live: Board,
): { ok: true; board: Board } | { ok: false; error: string; protectionConflict?: true } {
  try {
    assertAiEditAllowed(base, candidate);
    const merged = mergeBoards(base, candidate, live);
    assertAiEditAllowed(live, merged);
    return { ok: true, board: merged };
  } catch (error) {
    const failure = error instanceof AiProtectionError ? error : protectionAfterConflict(base, candidate, live) ?? error;
    const detail = failure instanceof Error ? failure.message : 'The merged graph is invalid.';
    return { ok: false, error: `The draft conflicts with the current board. ${detail}`,
      ...(failure instanceof AiProtectionError && { protectionConflict: true }) };
  }
}

function firstProtectedObject(board: Board, path: string[] = []): { id: string; path: string[] } | undefined {
  for (const [id, box] of Object.entries(board.boxes)) {
    if (box.aiProtected) return { id, path };
    if (box.subboard) {
      const nested = firstProtectedObject(box.subboard, [...path, id]);
      if (nested) return nested;
    }
  }
  for (const [id, arrow] of Object.entries(board.arrows)) {
    if (arrow.aiProtected) return { id, path };
  }
}

function withNewProtection(board: Board, base: Board, live: Board, path: string[] = []): Board {
  if (base === live) return board;
  const newlyProtected: string[] = [];
  for (const kind of ['boxes', 'arrows'] as const) {
    for (const [id, record] of Object.entries(live[kind])) {
      const previous = own<Box | Arrow>(base[kind], id);
      if (record.aiProtected && previous && !previous.aiProtected) newlyProtected.push(id);
    }
  }
  const protectedBoard = setAiProtection(board, newlyProtected, true);
  let boxes = protectedBoard.boxes;
  let arrows = protectedBoard.arrows;
  for (const [id, arrow] of Object.entries(live.arrows)) {
    if (!arrow.aiProtected || hasOwn(base.arrows, id)) continue;
    if (!hasOwn(arrows, id)) {
      if (arrows === protectedBoard.arrows) arrows = Object.assign(Object.create(null), arrows);
      arrows[id] = arrow;
    }
    // Carry along live-only endpoints while leaving draft deletions visible to the protection check.
    for (const endpoint of [arrow.from, arrow.to]) {
      if (hasOwn(base.boxes, endpoint) || hasOwn(boxes, endpoint)) continue;
      if (boxes === protectedBoard.boxes) boxes = Object.assign(Object.create(null), boxes);
      boxes[endpoint] = live.boxes[endpoint];
    }
  }
  for (const [id, before] of Object.entries(base.boxes)) {
    const liveSubboard = own(live.boxes, id)?.subboard;
    if (!liveSubboard || before.subboard === liveSubboard) continue;
    const current = own(boxes, id);
    const childPath = [...path, id];
    if (!current || (before.subboard && !current.subboard)) {
      const protectedObject = firstProtectedObject(liveSubboard, childPath);
      if (protectedObject) throw new AiProtectionError(protectedObject.id, protectedObject.path);
    } else if (before.subboard && current.subboard) {
      const subboard = withNewProtection(current.subboard, before.subboard, liveSubboard, childPath);
      if (subboard === current.subboard) continue;
      if (boxes === protectedBoard.boxes) boxes = Object.assign(Object.create(null), boxes);
      boxes[id] = { ...current, subboard };
    }
  }
  return boxes === protectedBoard.boxes && arrows === protectedBoard.arrows
    ? protectedBoard : { ...protectedBoard, boxes, arrows };
}

function protectionAfterConflict(base: Board, candidate: Board, live: Board) {
  if (base === live || !firstProtectedObject(live)) return;
  // An ordinary merge conflict can mask protection added while the draft was being staged.
  try {
    assertAiEditAllowed(withNewProtection(base, base, live), withNewProtection(candidate, base, live));
  } catch (error) {
    if (error instanceof AiProtectionError) return error;
  }
}

export function assertDraftProtectionAfterTurn(base: Board, candidate: Board, live: Board) {
  if (base === live || !firstProtectedObject(live)) return;
  const merged = mergeDraft(base, candidate, live);
  if (!merged.ok && merged.protectionConflict) throw new Error(merged.error);
}
