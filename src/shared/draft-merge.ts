import { sameFormats } from './inline-format';
import { AiProtectionError, assertAiEditAllowed, setAiProtection } from './ai-protection';
import { normalizeActiveTopology, preflightTopology, type TopologyEdit } from './board-topology';
import { sameBoard } from './subboard';
import {
  emptyBoard, hasOwn, isEmptyBoard, pruneLegacyTreeMembers, validateBoard,
  type ActiveBoard, type ActiveComponent, type Arrow, type Board, type Box,
} from './board';

const boxFields = [['x'], ['y'], ['text', 'formats'], ['width'], ['z'], ['color'], ['font'], ['aiProtected'], ['subboard'], ['image']] as const;
const arrowFields = [['from', 'to'], ['color'], ['aiProtected']] as const;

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
    const merged = mergeBoards(base ?? emptyBoard(candidate.schemaVersion), candidate, live);
    return (merged.schemaVersion === 2 ? isEmptyBoard(merged) : !Object.keys(merged.boxes).length) ? undefined : merged;
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'The merged graph is invalid.';
    throw new Error(`In the subboard of ${entity}, ${detail}`);
  }
}

function componentIndex(board: ActiveBoard): Map<string, ActiveComponent> {
  return new Map(Object.values(board.trees ?? {}).flatMap(component =>
    component.members.map(id => [id, component] as const)));
}

function rebaseOrder(
  before: readonly string[], proposed: readonly string[], current: readonly string[], label: string,
): string[] {
  const proposedIds = new Set(proposed);
  const currentIds = new Set(current);
  const common = new Set(before.filter(id => proposedIds.has(id) && currentIds.has(id)));
  const beforeShared = before.filter(id => common.has(id));
  const proposedShared = proposed.filter(id => common.has(id));
  const currentShared = current.filter(id => common.has(id));
  const liveReordered = !equalValue(beforeShared, currentShared);
  const proposedReordered = !equalValue(beforeShared, proposedShared);
  if (liveReordered && proposedReordered && !equalValue(currentShared, proposedShared)) {
    throw new Error(`Conflicting changes to Tree order for ${label}.`);
  }

  const preferred = liveReordered && !proposedReordered ? current : proposed;
  const remaining = preferred === current ? proposed : current;
  const positions = new Map(preferred.map((id, index) => [id, index]));
  const insertions = new Map<number, string[]>();
  let next = preferred.length;
  for (let index = remaining.length - 1; index >= 0; index--) {
    const id = remaining[index];
    const position = positions.get(id);
    if (position !== undefined) {
      next = Math.min(next, position);
    } else {
      const pending = insertions.get(next) ?? [];
      pending.push(id);
      insertions.set(next, pending);
    }
  }
  const merged = preferred.flatMap((id, index) => [...(insertions.get(index)?.reverse() ?? []), id]);
  return merged.concat(insertions.get(preferred.length)?.reverse() ?? []);
}

function treeRoots(component: ActiveComponent | undefined): readonly string[] {
  return component?.layout === 'tree' ? component.order.roots : [];
}

function treeChildren(component: ActiveComponent | undefined, id: string): readonly string[] {
  return component?.layout === 'tree' ? own(component.order.children, id) ?? [] : [];
}

function changedOrder(before: ActiveComponent, after: ActiveComponent): boolean {
  if (before.layout !== 'tree' || after.layout !== 'tree') return false;
  const reordered = (previous: string[], next: string[]) =>
    !equalValue(previous.filter(id => next.includes(id)), next.filter(id => previous.includes(id)));
  return reordered(before.order.roots, after.order.roots) || Object.entries(before.order.children).some(([id, previous]) =>
    reordered(previous, own(after.order.children, id) ?? []));
}

function rebaseSingleConnection(
  base: ActiveBoard, candidate: ActiveBoard, live: ActiveBoard, merged: ActiveBoard,
): ActiveBoard | undefined {
  const changed = [...new Set([...Object.keys(base.arrows), ...Object.keys(candidate.arrows)])].filter(id => {
    const before = own(base.arrows, id);
    const after = own(candidate.arrows, id);
    return before?.from !== after?.from || before?.to !== after?.to;
  });
  if (changed.length !== 1) return;
  const [id] = changed;
  const proposed = own(candidate.arrows, id);
  if (!proposed) return;
  const operation = (board: ActiveBoard): TopologyEdit => hasOwn(board.arrows, id)
    ? { kind: 'redirect', id, from: proposed.from, to: proposed.to }
    : { kind: 'connect', id, arrow: proposed };
  const staged = preflightTopology({ ...base, boxes: candidate.boxes, detached: candidate.detached }, operation(base));
  if (!staged.ok) return;
  const intended = componentIndex(candidate);
  const predicted = componentIndex(staged.board);
  if (intended.size !== predicted.size || [...intended].some(([member, component]) =>
    component.layout !== predicted.get(member)?.layout)) return;
  const result = preflightTopology({ ...live, boxes: merged.boxes, detached: merged.detached }, operation(live));
  if (!result.ok) throw new Error(result.message);
  return result.board;
}

function mergeActiveTopology(base: ActiveBoard, candidate: ActiveBoard, live: ActiveBoard, merged: ActiveBoard): ActiveBoard {
  const beforeByMember = componentIndex(base);
  const proposedByMember = componentIndex(candidate);
  const currentByMember = componentIndex(live);
  const singleConnection = rebaseSingleConnection(base, candidate, live, merged);
  const references: Record<string, ActiveComponent> = Object.assign(Object.create(null), (singleConnection ?? live).trees);
  const proposedComponents = Object.entries(candidate.trees ?? {});
  for (const [id, proposed] of proposedComponents) {
    const before = own(base.trees ?? {}, id);
    const current = own(live.trees ?? {}, id);
    if (before && current && ((before.layout !== current.layout && changedOrder(before, proposed)) ||
        (before.layout !== proposed.layout && changedOrder(before, current)))) {
      throw new Error(`Conflicting changes to mode and Tree order for “${id}”.`);
    }
  }
  const reserved = new Set([...Object.keys(references), ...Object.keys(candidate.trees ?? {}),
    ...Object.keys(merged.boxes), ...Object.keys(merged.arrows), ...Object.keys(merged.detached ?? {})]);
  let serial = 0;
  let ambiguousMode: string | undefined;

  for (const [id, proposed] of singleConnection ? [] : proposedComponents) {
    const before = own(base.trees ?? {}, id);
    const current = own(references, id);
    const changesMembership = !before || !equalValue([...before.members].sort(), [...proposed.members].sort());
    const changesMode = before && before.layout !== proposed.layout;
    if (!changesMembership && !changesMode) continue;
    const sameLineage = current && current.members.some(member => proposed.members.includes(member));
    if (changesMembership) {
      const beforeGroups = new Set(proposed.members.map(member => beforeByMember.get(member)));
      const liveGroups = new Set(proposed.members.map(member => currentByMember.get(member)));
      const modes = new Set([...beforeGroups, ...liveGroups, proposed].flatMap(group => group ? [group.layout] : []));
      const liveLineageChanged = [...liveGroups].some(group => {
        if (!group) return proposed.members.some(member => !currentByMember.has(member) && beforeByMember.has(member));
        const previous = beforeByMember.get(group.members[0]);
        return previous?.layout !== group.layout || previous.members.length !== group.members.length ||
          group.members.some(member => beforeByMember.get(member) !== previous);
      });
      if (modes.size > 1 && liveLineageChanged) ambiguousMode ??= id;
    }
    const liveModes = new Set(proposed.members.flatMap(member => {
      const previous = beforeByMember.get(member);
      const liveComponent = currentByMember.get(member);
      return liveComponent && ((previous && previous.layout !== liveComponent.layout) || (!before && !previous))
        ? [liveComponent.layout] : [];
    }));
    const retainedMode = liveModes.size === 1 ? [...liveModes][0] : undefined;
    if (liveModes.size > 1 || (changesMode && retainedMode && retainedMode !== proposed.layout)) {
      throw new Error(`Conflicting changes to component mode for “${id}”.`);
    }
    if (changesMode && !changesMembership) {
      if (!sameLineage || !current) throw new Error(`Component “${id}” was removed from the board.`);
      const { order: _oldOrder, ...fields } = current;
      references[id] = proposed.layout === 'tree' ? { ...fields, layout: 'tree', order: proposed.order }
        : { ...fields, layout: proposed.layout };
      continue;
    }

    let targetId = id;
    if ((current && !sameLineage) || hasOwn(merged.boxes, id) || hasOwn(merged.arrows, id) ||
        (merged.detached && hasOwn(merged.detached, id))) {
      do { targetId = `Component${++serial}`; } while (reserved.has(targetId));
      reserved.add(targetId);
    }
    const members = new Set(proposed.members);
    if (sameLineage && current) for (const member of current.members) {
      if (!before?.members.includes(member) || !proposedByMember.has(member)) members.add(member);
    }
    for (const [otherId, reference] of Object.entries(references)) {
      if (otherId === targetId) continue;
      const unclaimed = reference.members.filter(member => !members.has(member));
      if (unclaimed.length === reference.members.length) continue;
      if (unclaimed.length) references[otherId] = { ...reference, members: unclaimed };
      else delete references[otherId];
    }
    const fields = { x: (sameLineage ? current?.x : undefined) ?? proposed.x,
      y: (sameLineage ? current?.y : undefined) ?? proposed.y, members: [...members] };
    const offsets = (sameLineage ? current?.offsets : undefined) ?? proposed.offsets;
    const layout = changesMode ? proposed.layout : retainedMode ?? proposed.layout;
    references[targetId] = layout !== 'tree' ? { ...fields, ...(offsets && { offsets }), layout } : {
      ...fields, ...(offsets && { offsets }), layout, order: { roots: [], children: Object.create(null) },
    };
  }

  const targets = new Map<string, Set<string>>();
  const incoming = new Set<string>();
  for (const { from, to } of Object.values(merged.arrows)) {
    const children = targets.get(from) ?? new Set<string>();
    children.add(to);
    targets.set(from, children);
    incoming.add(to);
  }
  for (const [id, reference] of Object.entries(references)) {
    if (reference.layout !== 'tree') continue;
    const before = own(base.trees ?? {}, id);
    const proposed = own(candidate.trees ?? {}, id);
    const current = own(live.trees ?? {}, id);
    const memberIds = new Set(reference.members);
    const liveComponents = new Set([current, ...reference.members.map(member => currentByMember.get(member))]);
    const liveRoots = [...new Set([...liveComponents].flatMap(component => [...treeRoots(component)]))].filter(root => memberIds.has(root));
    const proposedRootOrder = proposed?.layout === 'tree' && proposed.members.some(member => memberIds.has(member))
      ? proposed.order.roots : treeRoots(proposedByMember.get(reference.members[0]));
    const survivesAsRoot = (member: string) => memberIds.has(member) && !incoming.has(member);
    const roots = rebaseOrder(treeRoots(before), proposedRootOrder.filter(survivesAsRoot),
      liveRoots.filter(survivesAsRoot), `component “${id}” roots`);
    const children: Record<string, string[]> = Object.create(null);
    for (const member of reference.members) {
      const currentComponent = currentByMember.get(member);
      const isChild = (child: string) => targets.get(member)?.has(child);
      const proposedChildren = treeChildren(proposedByMember.get(member), member).filter(isChild);
      children[member] = currentComponent?.layout === 'tree'
        ? rebaseOrder(treeChildren(beforeByMember.get(member), member), proposedChildren,
          treeChildren(currentComponent, member).filter(isChild), `children of “${member}”`)
        : [...proposedChildren];
    }
    references[id] = { ...reference, order: { roots, children } };
  }

  const normalized = normalizeActiveTopology({ ...merged, trees: references });
  if (!normalized.ok) throw new Error(normalized.message);
  if (ambiguousMode !== undefined) throw new Error(`Conflicting changes to component mode for “${ambiguousMode}”.`);
  return sameBoard(normalized.board, live) ? live : normalized.board;
}

function mergeBoards(base: Board, candidate: Board, live: Board): Board {
  if (base.schemaVersion !== candidate.schemaVersion || base.schemaVersion !== live.schemaVersion) {
    throw new Error('The base, draft and current board must have the same schema version.');
  }
  const boxes = mergeRecords(base.boxes, candidate.boxes, live.boxes, boxFields, 'Box');
  const arrows = mergeRecords(base.arrows, candidate.arrows, live.arrows, arrowFields, 'Arrow');
  if (base.schemaVersion === 2 && candidate.schemaVersion === 2 && live.schemaVersion === 2) {
    if (sameBoard(base, live)) return candidate;
    const detached = mergeRecords(base.detached ?? {}, candidate.detached ?? {}, live.detached ?? {}, boxFields, 'Detached box');
    return mergeActiveTopology(base, candidate, live, { ...live, boxes, arrows,
      ...(Object.keys(detached).length || live.detached ? { detached } : {}) });
  }
  if (boxes === live.boxes && arrows === live.arrows) return live;
  const merged = pruneLegacyTreeMembers({ ...live, boxes, arrows });
  validateBoard(merged);
  return merged;
}

export function mergeDraft(
  base: Board, candidate: Board, live: Board,
): { ok: true; board: Board } | { ok: false; error: string; protectionConflict?: true } {
  if (base.schemaVersion !== candidate.schemaVersion || base.schemaVersion !== live.schemaVersion) {
    return { ok: false, error: 'The draft conflicts with the current board. The base, draft and current board must have the same schema version.' };
  }
  try {
    if (base.schemaVersion === 2) {
      validateBoard(base);
      validateBoard(candidate);
      validateBoard(live);
    }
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
