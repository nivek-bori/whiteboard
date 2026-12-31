import { hasOwn, validateActiveBoard, validateBoard, type ActiveBoard, type ActiveComponent,
  type Arrow, type Board, type Box, type LegacyBoard, type Tree, type TreeOrder } from './board';

export type TopologyEdit =
  | { kind: 'connect'; id: string; arrow: Arrow }
  | { kind: 'redirect'; id: string; from: string; to: string }
  | { kind: 'remove'; ids: readonly string[] }
  | { kind: 'set-mode'; id: string; layout: ActiveComponent['layout'] };

export type TopologyErrorCode = 'invalid-board' | 'unknown-id' | 'id-conflict' | 'missing-endpoint'
  | 'self-loop' | 'duplicate-edge' | 'reverse-pair' | 'cycle' | 'mode-conflict';

interface CycleWitness {
  boxIds: string[];
  arrowIds: string[];
}

type TopologyFailure = {
  ok: false;
  code: TopologyErrorCode;
  message: string;
  witness?: CycleWitness;
};

export type TopologyResult = { ok: true; board: ActiveBoard } | TopologyFailure;

type Layout = ActiveComponent['layout'];
type Reference = Omit<Tree, 'layout'> & { layout?: Layout; order?: TreeOrder };

interface ReferenceOrder {
  roots: Map<string, number>;
  children: TreeOrder['children'];
}

interface Link { id: string; to: string }
interface NodeLinks { out: Link[]; incoming: string[] }
type Adjacency = Map<string, NodeLinks>;

const compareIds = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const record = <T>(entries: Iterable<readonly [string, T]> = []): Record<string, T> =>
  Object.assign(Object.create(null), Object.fromEntries(entries));

function failure(code: TopologyErrorCode, message: string, witness?: CycleWitness): TopologyFailure {
  return { ok: false, code, message, ...(witness && { witness }) };
}

function indexTopology(board: Board, prefix = ''): Adjacency | TopologyFailure {
  const nodes: Adjacency = new Map(Object.keys(board.boxes).sort().map(id => [id, { out: [], incoming: [] }]));
  const pairs = new Map<string, string>();
  for (const id of Object.keys(board.arrows).sort()) {
    const { from, to } = board.arrows[id];
    const path = `${prefix}arrows.${id}`;
    const source = nodes.get(from);
    const target = nodes.get(to);
    if (!source) return failure('missing-endpoint', `${path}.from: box "${from}" does not exist; use an existing box ID`);
    if (!target) return failure('missing-endpoint', `${path}.to: box "${to}" does not exist; use an existing box ID`);
    if (from === to) return failure('self-loop', `${path}.to: self-loop; choose a different destination box`);
    const pair = `${from}\0${to}`;
    const duplicate = pairs.get(pair);
    if (duplicate !== undefined) {
      return failure('duplicate-edge', `${path}: duplicate ordered edge; keep only one of "${duplicate}" and "${id}"`);
    }
    const reverse = pairs.get(`${to}\0${from}`);
    if (reverse !== undefined) {
      return failure('reverse-pair', `${path}: reverse pair; keep only one of "${reverse}" and "${id}"`);
    }
    pairs.set(pair, id);
    source.out.push({ id, to });
    target.incoming.push(from);
  }
  for (const links of nodes.values()) links.out.sort((a, b) => compareIds(a.to, b.to) || compareIds(a.id, b.id));
  return nodes;
}

function connectedGroups(nodes: Adjacency): string[][] {
  const seen = new Set<string>();
  const groups: string[][] = [];
  for (const id of nodes.keys()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const group = [id];
    for (let i = 0; i < group.length; i++) {
      const links = nodes.get(group[i])!;
      for (const neighbor of [...links.incoming, ...links.out.map(edge => edge.to)]) {
        if (seen.has(neighbor)) continue;
        seen.add(neighbor);
        group.push(neighbor);
      }
    }
    if (group.length > 1) groups.push(group.sort());
  }
  return groups;
}

function walkBackEdges(
  members: Iterable<string>,
  nodes: Adjacency,
  encounter: (edge: Link, stack: readonly { id: string; via?: string }[], start: number) => boolean,
): void {
  const seen = new Set<string>();
  const active = new Map<string, number>();
  const stack: Array<{ id: string; next: number; via?: string }> = [];
  for (const id of members) {
    if (seen.has(id)) continue;
    active.set(id, 0);
    seen.add(id);
    stack.push({ id, next: 0 });
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const edge = nodes.get(frame.id)!.out[frame.next++];
      if (!edge) {
        active.delete(frame.id);
        stack.pop();
        continue;
      }
      const ancestor = active.get(edge.to);
      if (ancestor !== undefined && encounter(edge, stack, ancestor)) return;
      if (seen.has(edge.to)) continue;
      active.set(edge.to, stack.length);
      seen.add(edge.to);
      stack.push({ id: edge.to, next: 0, via: edge.id });
    }
  }
}

function cycleFailure(id: string, members: readonly string[], nodes: Adjacency, prefix = ''): TopologyFailure | undefined {
  let result: TopologyFailure | undefined;
  walkBackEdges(members, nodes, (edge, stack, start) => {
    const path = stack.slice(start);
    const boxIds = [...path.map(node => node.id), edge.to];
    const arrowIds = [...path.slice(1).map(node => node.via!), edge.id];
    result = failure('cycle', `${prefix}trees.${id}: Tree has a directed cycle (${boxIds.join(' → ')})`, { boxIds, arrowIds });
    return true;
  });
  return result;
}

function sameIds(actual: readonly string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) return false;
  const ids = new Set(actual);
  return expected.every(id => ids.has(id));
}

export function validateActiveTopology(board: ActiveBoard, scope: string): void {
  const prefix = scope ? `${scope}.` : '';
  const nodes = indexTopology(board, prefix);
  if (!(nodes instanceof Map)) throw new Error(nodes.message);
  const memberships = new Map<string, string>();
  for (const [id, component] of Object.entries(board.trees ?? {})) {
    for (const member of component.members) memberships.set(member, id);
  }
  const matched = new Set<string>();
  for (const group of connectedGroups(nodes)) {
    const id = memberships.get(group[0]);
    if (id === undefined) throw new Error(`${prefix}trees: add a component for the connected boxes starting at "${group[0]}"`);
    const component = board.trees![id];
    const path = `${prefix}trees.${id}`;
    if (!sameIds(component.members, group)) throw new Error(`${path}.members: list exactly the members of one connected group`);
    matched.add(id);
    if (component.layout !== 'tree') continue;
    const cycle = cycleFailure(id, group, nodes, prefix);
    if (cycle) throw new Error(cycle.message);
    const roots = group.filter(member => !nodes.get(member)!.incoming.length);
    if (!sameIds(component.order.roots, roots)) throw new Error(`${path}.order.roots: list exactly the zero-indegree members`);
    const remainingParents = new Set(Object.keys(component.order.children));
    for (const parent of group) {
      const { out } = nodes.get(parent)!;
      if (!out.length) continue;
      const children = component.order.children[parent];
      if (!hasOwn(component.order.children, parent) || !sameIds(children, out.map(edge => edge.to))) {
        throw new Error(`${path}.order.children.${parent}: list exactly the immediate targets`);
      }
      remainingParents.delete(parent);
    }
    for (const parent of remainingParents) {
      throw new Error(`${path}.order.children.${parent}: remove the list for a box without immediate targets in this component`);
    }
  }
  for (const id of Object.keys(board.trees ?? {})) {
    if (!matched.has(id)) throw new Error(`${prefix}trees.${id}: remove the record without a connected group`);
  }
}

function seedOrder(ids: string[], previous: Iterable<string>, boxes: Board['boxes']): string[] {
  const remaining = new Set(ids);
  const retained = Array.from(previous).filter(id => remaining.delete(id));
  const compare = (a: string, b: string) => boxes[a].x - boxes[b].x || compareIds(a, b);
  const pending = [...remaining].sort(compare);
  const ordered: string[] = [];
  let cursor = 0;
  for (const id of retained) {
    while (cursor < pending.length && compare(pending[cursor], id) < 0) ordered.push(pending[cursor++]);
    ordered.push(id);
  }
  return ordered.concat(pending.slice(cursor));
}

function buildComponent(
  members: string[], layout: Layout, winner: Reference | undefined, board: ActiveBoard, nodes: Adjacency,
  retainedRoots: string[], previousChildren: (id: string) => string[],
): ActiveComponent {
  const fields: Tree = { members, x: winner?.x ?? 0, y: winner?.y ?? 0 };
  const offsets = winner?.offsets;
  if (offsets !== undefined) {
    fields.offsets = record(members.filter(id => hasOwn(offsets, id)).map(id => [id, offsets[id]]));
  }
  if (layout !== 'tree') return { ...fields, layout };
  const order: TreeOrder = {
    roots: seedOrder(members.filter(member => !nodes.get(member)!.incoming.length), retainedRoots, board.boxes),
    children: record(),
  };
  for (const id of members) {
    const { out } = nodes.get(id)!;
    if (out.length) order.children[id] = seedOrder(out.map(edge => edge.to), previousChildren(id), board.boxes);
  }
  return { ...fields, layout, order };
}

interface Normalization {
  references?: Record<string, Reference>;
  addition?: Arrow;
  winner?: string;
  mode?: { id: string; layout: Layout };
  migration?: boolean;
  reserved?: string[];
}

function normalize(board: ActiveBoard, settings: Normalization = {}): TopologyResult {
  if (board.schemaVersion !== 2) return failure('invalid-board', 'schemaVersion: expected schemaVersion 2');
  const nodes = indexTopology(board);
  if (!(nodes instanceof Map)) return nodes;
  const groups = connectedGroups(nodes);
  const references = settings.references ?? board.trees ?? {};
  const byMember = new Map<string, string>();
  const previousOrders = new Map<string, ReferenceOrder>();
  const referenceIds = Object.keys(references).sort();
  for (const id of referenceIds) {
    const { members, order } = references[id];
    for (const member of members) {
      if (byMember.has(member)) return failure('invalid-board', `trees.${id}.members: box "${member}" has more than one component reference`);
      byMember.set(member, id);
    }
    if (order) previousOrders.set(id, {
      roots: new Map(order.roots.map((root, position) => [root, position])),
      children: order.children,
    });
  }
  const reserved = new Set([
    ...Object.keys(board.boxes), ...Object.keys(board.arrows), ...Object.keys(board.detached ?? {}),
    ...referenceIds, ...(settings.reserved ?? []),
  ]);
  const trees = record<ActiveComponent>();
  const used = new Set<string>();
  const addition = settings.addition;
  const retainWinner = settings.winner;
  if (retainWinner !== undefined) used.add(retainWinner);
  let serial = 0;
  for (const members of groups) {
    const matching = [...new Set(members.flatMap(member => {
      const id = byMember.get(member);
      return id === undefined ? [] : [id];
    }))].sort();
    const merged = addition !== undefined && members.includes(addition.from);
    const preferred = merged && retainWinner !== undefined ? retainWinner
      : matching.find(id => !used.has(id)) ?? matching[0];
    const winner = preferred === undefined ? undefined : references[preferred];
    if (!settings.migration && !merged && new Set(matching.map(id => references[id].layout)).size > 1) {
      return failure('mode-conflict', `trees: conflicting modes in the connected group starting at "${members[0]}"`);
    }
    const mode = settings.mode;
    const layout = settings.migration ? 'tree'
      : mode && mode.id === preferred ? mode.layout
      : winner?.layout ?? 'graph';
    let id = preferred;
    if (id === undefined || (used.has(id) && !(merged && id === retainWinner))) {
      do { id = `Component${++serial}`; } while (reserved.has(id));
      reserved.add(id);
    }
    used.add(id);
    if (layout === 'tree') {
      const cycle = cycleFailure(id, members, nodes);
      if (cycle) return cycle;
    }
    const prior = (member: string) => previousOrders.get(byMember.get(member) ?? '');
    const previousRoots = layout === 'tree' ? members.flatMap(member => {
      const position = prior(member)?.roots.get(member);
      return position === undefined ? [] : [{ member, position, reference: byMember.get(member)! }];
    }) : [];
    previousRoots.sort((a, b) => a.reference === b.reference ? a.position - b.position
      : a.reference === preferred ? -1 : b.reference === preferred ? 1 : compareIds(a.reference, b.reference));
    const membership = !settings.migration && winner && sameIds(winner.members, members) ? winner.members : members;
    trees[id] = buildComponent(membership, layout, winner, board, nodes, previousRoots.map(root => root.member), member => {
      const children = prior(member)?.children;
      return children && hasOwn(children, member) ? children[member] : [];
    });
  }
  const { trees: _previous, ...fields } = board;
  const next: ActiveBoard = Object.keys(trees).length ? { ...fields, trees } : fields;
  try {
    validateActiveBoard(next);
    return { ok: true, board: next };
  } catch (error) {
    return failure('invalid-board', error instanceof Error ? error.message : String(error));
  }
}

export function normalizeActiveTopology(board: ActiveBoard): TopologyResult {
  return normalize(board);
}

export function preflightTopology(board: ActiveBoard, edit: TopologyEdit): TopologyResult {
  if (board.schemaVersion !== 2) return failure('invalid-board', 'schemaVersion: expected schemaVersion 2');
  const same = { ok: true, board } as const;
  if (edit.kind === 'remove') {
    const removed = new Set(edit.ids.filter(id => hasOwn(board.boxes, id) || hasOwn(board.arrows, id)));
    if (!removed.size) return same;
    const boxes = [...removed].some(id => hasOwn(board.boxes, id))
      ? record(Object.entries(board.boxes).filter(([id]) => !removed.has(id))) : board.boxes;
    const arrows = record(Object.entries(board.arrows).filter(([id, arrow]) =>
      !removed.has(id) && !removed.has(arrow.from) && !removed.has(arrow.to)));
    const detached = record(Object.entries(board.detached ?? {}));
    for (const id of removed) {
      if (hasOwn(board.boxes, id) && board.boxes[id].subboard) detached[id] = board.boxes[id];
    }
    return normalize({ ...board, boxes, arrows, ...(Object.keys(detached).length && { detached }) },
      { reserved: [...removed] });
  }
  if (edit.kind === 'set-mode') {
    const trees = board.trees;
    if (!trees || !hasOwn(trees, edit.id)) return failure('unknown-id', `trees.${edit.id}: component does not exist`);
    if (trees[edit.id].layout === edit.layout) return same;
    return normalize(board, { mode: edit });
  }
  const { id } = edit;
  let arrow: Arrow;
  if (edit.kind === 'connect') {
    if ([board.boxes, board.arrows, board.trees, board.detached].some(group => group && hasOwn(group, id))) {
      return failure('id-conflict', `arrows.${id}: ID is already in use`);
    }
    arrow = edit.arrow;
  } else {
    if (!hasOwn(board.arrows, id)) return failure('unknown-id', `arrows.${id}: arrow does not exist`);
    const old = board.arrows[id];
    if (old.from === edit.from && old.to === edit.to) return same;
    arrow = { ...old, from: edit.from, to: edit.to };
  }
  const components = Object.entries(board.trees ?? {});
  const containing = (boxId: string) => components.find(([, component]) => component.members.includes(boxId))?.[0];
  const winner = containing(arrow.from) ?? containing(arrow.to);
  const arrows = record(Object.entries(board.arrows));
  arrows[id] = arrow;
  return normalize({ ...board, arrows }, { addition: arrow, winner });
}

export interface RemovedLegacyEdge {
  scopePath: string[];
  arrowId: string;
  reason: 'reverse-pair' | 'cycle';
}

export function migrateLegacyBoard(board: LegacyBoard): { board: ActiveBoard; removedEdges: RemovedLegacyEdge[] } {
  validateBoard(board);
  if (board.schemaVersion !== 1) throw new Error('schemaVersion: expected legacy schemaVersion 1');
  const removedEdges: RemovedLegacyEdge[] = [];

  function convert(legacy: LegacyBoard, scopePath: string[]): ActiveBoard {
    const remove = (arrows: Board['arrows'], arrowId: string, reason: RemovedLegacyEdge['reason']) => {
      delete arrows[arrowId];
      removedEdges.push({ scopePath, arrowId, reason });
    };
    function owners(source: Record<string, Box>) {
      return record(Object.keys(source).sort().map(id => {
        const box = source[id];
        if (box.subboard?.schemaVersion !== 1) return [id, box] as const;
        return [id, { ...box, subboard: convert(box.subboard, [...scopePath, id]) }] as const;
      }));
    }
    const arrows = record(Object.keys(legacy.arrows).sort().map(id => [id, legacy.arrows[id]]));
    const seen = new Set<string>();
    for (const id of Object.keys(arrows)) {
      const { from, to } = arrows[id];
      if (seen.has(`${to}\0${from}`)) remove(arrows, id, 'reverse-pair');
      else seen.add(`${from}\0${to}`);
    }
    const nodes = indexTopology({ ...legacy, arrows });
    if (!(nodes instanceof Map)) throw new Error(nodes.message);
    walkBackEdges(nodes.keys(), nodes, edge => {
      remove(arrows, edge.id, 'cycle');
      return false;
    });
    const next = normalize({
      schemaVersion: 2,
      boxes: owners(legacy.boxes),
      arrows,
      ...(legacy.detached && { detached: owners(legacy.detached) }),
    }, { migration: true, references: legacy.trees, reserved: Object.keys(legacy.arrows) });
    if (!next.ok) throw new Error(next.message);
    return next.board;
  }

  return { board: convert(board, []), removedEdges };
}
