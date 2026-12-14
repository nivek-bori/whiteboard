import { treeMembership, type Board } from './board';

/** One hop within each selected tree. Arrow selection contributes both endpoints. */
export function localGraph(board: Board, selection: readonly string[], membership = treeMembership(board)): Board | null {
  const seeds = new Set<string>();
  for (const id of selection) {
    if (membership.has(id)) seeds.add(id);
    const edge = Object.hasOwn(board.arrows, id) ? board.arrows[id] : undefined;
    if (edge && membership.has(edge.from) && membership.get(edge.from) === membership.get(edge.to)) {
      seeds.add(edge.from);
      seeds.add(edge.to);
    }
  }
  if (!seeds.size) return null;
  const nodes = new Set(seeds);
  const arrows: Board['arrows'] = Object.create(null);
  for (const [id, edge] of Object.entries(board.arrows)) {
    if ((!seeds.has(edge.from) && !seeds.has(edge.to)) || membership.get(edge.from) !== membership.get(edge.to)) continue;
    nodes.add(edge.from);
    nodes.add(edge.to);
    arrows[id] = edge;
  }
  const trees: NonNullable<Board['trees']> = Object.create(null);
  for (const [id, tree] of Object.entries(board.trees ?? {})) {
    const members = tree.members.filter(node => nodes.has(node));
    if (members.length) trees[id] = { x: 0, y: 0, members };
  }
  return { schemaVersion: 1, boxes: Object.fromEntries([...nodes].map(id => [id, board.boxes[id]])), arrows, trees };
}
