import type { LayoutBox, LayoutEdge, LayoutOrder } from '../../../src/shared/layout-physics';

export const sharedChild = {
  boxes: [
    { id: 'p', x: 65, y: 15, w: 58, h: 32 },
    { id: 'q', x: 220, y: 37, w: 76, h: 44 },
    { id: 'a', x: 25, y: 155, w: 45, h: 38 },
    { id: 's', x: 139, y: 152, w: 70, h: 38 },
    { id: 'b', x: 257, y: 163, w: 52, h: 30 },
    { id: 'c', x: 330, y: 172, w: 70, h: 31 },
    { id: 'd', x: 150, y: 286, w: 48, h: 31 },
  ],
  edges: [['p', 'a'], ['p', 's'], ['p', 'b'], ['q', 's'], ['q', 'b'], ['q', 'c'], ['s', 'd'], ['p', 'd']]
    .map(([from, to]): LayoutEdge => ({ from, to, mode: 'tree' })),
  orders: [
    { id: 'roots', members: ['p', 'q'] },
    { id: 'p', members: ['a', 's', 'b', 'd'] },
    { id: 'q', members: ['s', 'b', 'c'] },
    { id: 's', members: ['d'] },
  ],
  drag: { id: 's', x: 370, y: 145 },
} satisfies { boxes: LayoutBox[]; edges: LayoutEdge[]; orders: LayoutOrder[]; drag: { id: string; x: number; y: number } };

export function workload(count: number, edgeCount: number, mode: LayoutEdge['mode']) {
  const columns = Math.ceil(Math.sqrt(count));
  const id = (index: number) => String(index).padStart(3, '0');
  const boxes = Array.from({ length: count }, (_, i): LayoutBox => ({
    id: id(i), x: (i % columns) * 103 + (i * 13) % 19, y: Math.floor(i / columns) * 107 + i % 29,
    w: 40 + (i * 17) % 56, h: 24 + (i * 9) % 53,
  }));
  const edges: LayoutEdge[] = [];
  for (let offset = 1; edges.length < edgeCount && offset < count; offset += 1) {
    for (let i = 0; i + offset < count && edges.length < edgeCount; i += 1) {
      if (mode === 'graph' && i === 0 && offset === count - 1) continue;
      edges.push({ from: id(i), to: id(i + offset), mode });
      if (mode === 'graph' && offset === 1 && i + offset === count - 1 && edges.length < edgeCount) {
        edges.push({ from: id(i + offset), to: id(0), mode });
      }
    }
  }
  return { boxes, edges };
}

export function branchedTree(count: number) {
  const { boxes } = workload(count, count - 1, 'tree');
  const edges = boxes.slice(1).map(({ id }, i): LayoutEdge => ({
    from: boxes[i < 9 ? 0 : i < 20 ? i - 8 : i - 1].id, to: id, mode: 'tree',
  }));
  const children = new Map<string, string[]>();
  for (const { from, to } of edges) {
    const members = children.get(from) ?? [];
    members.push(to);
    children.set(from, members);
  }
  const orders = [...children].map(([id, members]) => ({ id, members }));
  return { boxes, edges, orders };
}

export function restedWorkload(count: number, mode: LayoutEdge['mode']) {
  const w = 48;
  const h = 32;
  const radius = (Math.hypot(w, h) + 66) / (2 * Math.sin(Math.PI / count));
  const id = (index: number) => String(index).padStart(3, '0');
  const boxes: LayoutBox[] = Array.from({ length: count }, (_, index) => {
    const angle = 2 * Math.PI * index / count;
    return { id: id(index), w, h, x: mode === 'tree' ? 0 : radius * Math.cos(angle),
      y: mode === 'tree' ? index * (h + 58) : radius * Math.sin(angle) };
  });
  const edges = Array.from({ length: mode === 'tree' ? count - 1 : count }, (_, index): LayoutEdge => ({
    from: id(index), to: id((index + 1) % count), mode,
  }));
  return { boxes, edges };
}

export const ordinaryDrags = [[0, 6], [6, 0], [12, -6], [18, 0], [0, 24], [24, -12]] as const;

export function ordinaryScenes() {
  const boxes = [
    { id: 'p', x: 100, y: 100, w: 80, h: 48 },
    { id: 'a', x: 20, y: 220, w: 80, h: 48 },
    { id: 'b', x: 110, y: 220, w: 80, h: 48 },
    { id: 'c', x: 210, y: 220, w: 80, h: 48 },
  ];
  const edges = ['a', 'b', 'c'].map((to): LayoutEdge => ({ from: 'p', to, mode: 'tree' }));
  return [
    { name: 'Tree siblings', boxes, edges, orders: [{ id: 'p', members: ['a', 'b', 'c'] }], held: 'b' },
    { name: 'Graph triangle', ...workload(3, 3, 'graph'), orders: [], held: '001' },
  ];
}
