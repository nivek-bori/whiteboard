import type { Board } from './board';
import { normalizeActiveTopology } from './board-topology';

export const graphColumnGap = 48;
export const graphRowGap = 56;

export function localGraph(board: Board, selection: readonly string[]): Board | null {
  const exists = (id: string) => Object.hasOwn(board.boxes, id);
  let linked: Set<string> | undefined;
  const hasArrow = (id: string) => (linked ??= new Set(Object.values(board.arrows).flatMap(({ from, to }) => [from, to]))).has(id);
  const seeds = new Set<string>();
  for (const id of selection) {
    if (exists(id) && hasArrow(id)) seeds.add(id);
    const edge = Object.hasOwn(board.arrows, id) ? board.arrows[id] : undefined;
    if (edge && exists(edge.from) && exists(edge.to)) {
      seeds.add(edge.from);
      seeds.add(edge.to);
    }
  }
  if (!seeds.size) return null;
  const nodes = new Set(seeds);
  const arrows: Board['arrows'] = Object.create(null);
  for (const [id, edge] of Object.entries(board.arrows)) {
    if ((!seeds.has(edge.from) && !seeds.has(edge.to)) || !exists(edge.from) || !exists(edge.to)) continue;
    nodes.add(edge.from);
    nodes.add(edge.to);
    arrows[id] = edge;
  }
  const boxes = Object.fromEntries([...nodes].map(id => [id, board.boxes[id]]));
  if (board.schemaVersion === 1) return { schemaVersion: board.schemaVersion, boxes, arrows };
  const projected = normalizeActiveTopology({ schemaVersion: board.schemaVersion, boxes, arrows, trees: board.trees });
  return projected.ok ? projected.board : null;
}

export interface GraphNode { id: string; w: number; h: number }

/** Layers by longest path from the sources, one centered row per rank. An edge that would close a cycle is ignored.
 * Connected components sit side by side, tops aligned. Positions are each node's top-left corner. */
export function layerGraph(nodes: readonly GraphNode[], edges: readonly (readonly [string, string])[]) {
  const index = new Map(nodes.map(({ id }, position) => [id, position]));
  const out: number[][] = nodes.map(() => []);
  const indegree = nodes.map(() => 0);
  const parent = nodes.map((_, position) => position);
  const root = (position: number): number => {
    while (parent[position] !== position) position = parent[position] = parent[parent[position]];
    return position;
  };
  const seen = new Set<string>();
  for (const [from, to] of edges) {
    const source = index.get(from), target = index.get(to);
    if (source === undefined || target === undefined || source === target || seen.has(source + ',' + target)) continue;
    seen.add(source + ',' + target);
    out[source].push(target);
    indegree[target]++;
    parent[root(source)] = root(target);
  }

  const rank = nodes.map(() => 0);
  const done = nodes.map(() => false);
  const queue = indegree.flatMap((count, position) => count ? [] : [position]);
  let head = 0, cursor = 0;
  for (let processed = 0; processed < nodes.length; processed++) {
    if (head === queue.length) {
      while (done[cursor]) cursor++;
      queue.push(cursor);
    }
    const current = queue[head++];
    done[current] = true;
    for (const next of out[current]) {
      if (done[next]) continue;
      rank[next] = Math.max(rank[next], rank[current] + 1);
      if (--indegree[next] === 0) queue.push(next);
    }
  }

  const components = new Map<number, number[]>();
  for (let position = 0; position < nodes.length; position++) {
    const members = components.get(root(position));
    if (members) members.push(position);
    else components.set(root(position), [position]);
  }
  const positions = new Map<string, { x: number; y: number }>();
  let left = 0, height = 0;
  for (const members of components.values()) {
    const rows = new Map<number, number[]>();
    for (const position of members) {
      const row = rows.get(rank[position]);
      if (row) row.push(position);
      else rows.set(rank[position], [position]);
    }
    const ordered = [...rows].sort(([first], [second]) => first - second).map(([, row]) => row);
    const widths = ordered.map(row => row.reduce((sum, position) => sum + nodes[position].w, 0) + graphColumnGap * (row.length - 1));
    const width = Math.max(...widths);
    let top = 0;
    ordered.forEach((row, rowIndex) => {
      const rowHeight = Math.max(...row.map(position => nodes[position].h));
      let x = left + (width - widths[rowIndex]) / 2;
      for (const position of row) {
        positions.set(nodes[position].id, { x, y: top + (rowHeight - nodes[position].h) / 2 });
        x += nodes[position].w + graphColumnGap;
      }
      top += rowHeight + graphRowGap;
    });
    height = Math.max(height, top - graphRowGap);
    left += width + graphColumnGap;
  }
  return { positions, width: Math.max(0, left - graphColumnGap), height };
}
