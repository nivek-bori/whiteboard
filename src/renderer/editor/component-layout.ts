import type { ActiveBoard, ActiveComponent, Board } from '../../shared/board';
import { preflightTopology, type TopologyResult } from '../../shared/board-topology';

export type ComponentMode = ActiveComponent['layout'];

export const componentModes = ['graph', 'tree', 'none'] as const;
export const componentModeLabels = { graph: 'Graph', tree: 'Tree', none: 'None' } as const;

export function nextComponentMode(mode?: ComponentMode): ComponentMode {
  return componentModes[(mode === undefined ? 0 : componentModes.indexOf(mode) + 1) % componentModes.length];
}

export function componentMode(board: ActiveBoard, id: string): ComponentMode | undefined {
  return Object.values(board.trees ?? {}).find(component => component.members.includes(id))?.layout;
}

export function componentSelection(board: Board, ids: readonly string[]) {
  if (board.schemaVersion !== 2) return;
  const selected = new Set(ids);
  const groups = Object.entries(board.trees ?? {}).filter(([, group]) => group.members.some(id => selected.has(id)));
  if (!groups.length) return;
  if (groups.some(([, group]) => !group.members.every(id => selected.has(id)))) {
    return { complete: false } as const;
  }
  const first = groups[0][1].layout;
  return {
    complete: true,
    ids: groups.map(([id]) => id),
    mode: groups.every(([, group]) => group.layout === first) ? first : undefined,
  } as const;
}

export function switchComponentSelection(board: ActiveBoard, selection: readonly string[], layout: ComponentMode): TopologyResult {
  const groups = componentSelection(board, selection);
  if (!groups?.complete) return { ok: true, board };
  let next = board;
  for (const id of groups.ids) {
    const change = preflightTopology(next, { kind: 'set-mode', id, layout });
    if (!change.ok) return change;
    next = change.board;
  }
  return { ok: true, board: next };
}

export function connectionMode(board: ActiveBoard, from: string, to: string): ComponentMode | undefined {
  let index = 0;
  while ([board.boxes, board.arrows, board.trees, board.detached]
    .some(group => group && Object.hasOwn(group, 'PreviewArrow' + index))) index++;
  const result = preflightTopology(board, { kind: 'connect', id: 'PreviewArrow' + index, arrow: { from, to } });
  if (result.ok) return componentMode(result.board, from);
}
