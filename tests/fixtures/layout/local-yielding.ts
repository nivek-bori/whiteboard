import { LAYOUT_STEP, LayoutPhysics, reorderLayoutLists, type LayoutBox, type LayoutEdge, type LayoutOrder } from '../../../src/shared/layout-physics';
import type { Point } from '../../../src/shared/geometry';
import { sharedChild } from './physics';

export interface DragScene {
  name: string;
  boxes: LayoutBox[];
  edges: LayoutEdge[];
  orders: LayoutOrder[];
  held: string;
  descendants: string[];
  unrelated: string[];
  targets: readonly Point[];
}

const box = (id: string, x: number, y: number): LayoutBox => ({ id, x, y, w: 56, h: 32 });
const tree = (from: string, ...children: string[]): LayoutEdge[] => children.map(to => ({ from, to, mode: 'tree' }));
const line = (waypoints: readonly Point[], ticksPerLeg: number) => waypoints.slice(1).flatMap(({ x, y }, leg) => {
  const start = waypoints[leg];
  return Array.from({ length: ticksPerLeg }, (_, tick) => ({
    x: start.x + (x - start.x) * (tick + 1) / ticksPerLeg,
    y: start.y + (y - start.y) * (tick + 1) / ticksPerLeg,
  }));
});

export function dragScenes(): DragScene[] {
  const { boxes, edges, orders, drag } = sharedChild;
  const start = boxes.find(({ id }) => id === drag.id)!;
  const branches = [box('r', 150, 0), box('left', 45, 90), box('right', 255, 90),
    box('a', 0, 180), box('b', 100, 180), box('s', 186, 200), box('c', 288, 185), box('d', 186, 295),
    box('n', 410, 126), box('m', 410, 216)];
  const branchEdges = [...tree('r', 'left', 'right'), ...tree('left', 'a', 'b', 's'), ...tree('right', 's', 'c'),
    ...tree('s', 'd'), ...tree('n', 'm')];
  const branchOrders = [{ id: 'r', members: ['left', 'right'] }, { id: 'left', members: ['a', 'b', 's'] },
    { id: 'right', members: ['s', 'c'] }];
  const graph = [box('a', 0, 0), box('b', 124, 0), box('c', 124, 124), box('d', 0, 124)];
  const graphEdges = graph.map(({ id }, i): LayoutEdge => ({ from: id, to: graph[(i + 1) % graph.length].id, mode: 'graph' }));
  return [
    { name: 'shared-child', boxes, edges, orders, held: 's', descendants: ['d'], unrelated: [], targets: line([start, drag], 24) },
    { name: 'loop-and-back', boxes: branches, edges: branchEdges, orders: branchOrders, held: 'b', descendants: [],
      unrelated: ['n', 'm'], targets: line([branches[4], { x: 455, y: 180 }, { x: 455, y: -81 },
        { x: -105, y: -81 }, { x: -105, y: 180 }, branches[4]], 36) },
    { name: 'tree-excursion', boxes: branches, edges: branchEdges, orders: branchOrders, held: 'b', descendants: [],
      unrelated: ['n', 'm'], targets: line([branches[4], { x: -800, y: 180 }, { x: -800, y: -1680 },
        { x: -800, y: 180 }, branches[4]], 45) },
    { name: 'distant-drop', boxes: branches, edges: branchEdges, orders: branchOrders, held: 'b', descendants: [],
      unrelated: ['n', 'm'], targets: line([branches[4], { x: -210, y: 180 }], 36) },
    { name: 'parent-drag', boxes: branches, edges: branchEdges, orders: branchOrders, held: 'left',
      descendants: ['a', 'b', 's', 'd'], unrelated: ['right', 'c', 'n', 'm'],
      targets: line([branches[1], { x: 350, y: 137 }, { x: 398, y: 160 }], 30) },
    { name: 'graph-loop', boxes: graph, edges: graphEdges, orders: [], held: 'a', descendants: [], unrelated: [],
      targets: line([graph[0], { x: 224, y: 0 },
      { x: 224, y: 206 }, { x: -80, y: 206 }, { x: -80, y: 0 }, graph[0]], 28) },
    { name: 'graph-excursion', boxes: graph, edges: graphEdges, orders: [], held: 'a', descendants: [], unrelated: [],
      targets: line([graph[0], { x: -2000, y: -500 }, graph[0]], 60) },
    { name: 'graph-local-drop', boxes: graph, edges: graphEdges, orders: [], held: 'a', descendants: [], unrelated: [],
      targets: line([graph[0], { x: -75, y: -20 }], 24) },
    { name: 'graph-far-drop', boxes: graph, edges: graphEdges, orders: [], held: 'a', descendants: [], unrelated: [],
      targets: line([graph[0], { x: -2000, y: -500 }], 60) },
  ];
}

export function runDragScene({ name, boxes, edges, held, targets, descendants, unrelated, orders: originalOrders }: DragScene, baseline = false) {
  const physics = new LayoutPhysics(boxes, edges, originalOrders);
  const selection = new Set([held]);
  let orders: readonly LayoutOrder[] = originalOrders;
  let maxPinnedDeviation = 0;
  const capture = () => ({
    tick: physics.diagnostics.ticks, sleeping: physics.sleeping, boxes: physics.boxes(), orders,
    constraints: physics.orderConstraints(), diagnostics: { ...physics.diagnostics },
  });
  const frames = [capture()];
  if (!baseline) physics.beginDrag(selection);
  for (const point of targets) {
    physics.pin(held, point);
    if (baseline) {
      const centers = new Map(physics.boxes().map(box => [box.id, box.x + box.w / 2]));
      orders = reorderLayoutLists(orders, centers, selection);
      physics.setOrder(orders, selection);
    }
    physics.tick();
    if (!baseline) orders = physics.orderLists();
    const frame = capture();
    frames.push(frame);
    const box = frame.boxes.find(({ id }) => id === held)!;
    maxPinnedDeviation = Math.max(maxPinnedDeviation, Math.abs(box.x - point.x), Math.abs(box.y - point.y));
  }
  physics.release();
  for (let i = 0; i < 720 && physics.tick(); i += 1) frames.push(capture());
  const final = frames.at(-1)!;
  const drop = frames[targets.length];
  const origin = frames[0].boxes.find(({ id }) => id === held)!;
  const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const sourceGap = (frame: typeof final) => Math.min(...frame.boxes.filter(({ id }) => id !== held && !unrelated.includes(id))
    .map(box => distance({ x: origin.x + origin.w / 2, y: origin.y + origin.h / 2 },
      { x: box.x + box.w / 2, y: box.y + box.h / 2 })));
  const paths = final.boxes.map(({ id, x, y }, index) => {
    const start = frames[0].boxes[index];
    let heldPath = 0;
    let releasePath = 0;
    let heldPeak = 0;
    let releasePeak = 0;
    let maxStep = 0;
    for (let i = 1; i < frames.length; i += 1) {
      const current = frames[i].boxes[index];
      const step = distance(current, frames[i - 1].boxes[index]);
      if (i <= targets.length) {
        heldPath += step;
        heldPeak = Math.max(heldPeak, distance(current, start));
      } else {
        releasePath += step;
        releasePeak = Math.max(releasePeak, distance(current, start));
      }
      maxStep = Math.max(maxStep, step);
    }
    const kind = id === held ? 'held' : descendants.includes(id) ? 'descendant' : unrelated.includes(id) ? 'unrelated' : 'neighbor';
    return { id, kind, heldPath, releasePath, heldPeak, releasePeak, maxStep, dx: x - start.x, dy: y - start.y };
  });
  const idle = physics.tick();
  const stats = {
    asleep: final.sleeping, releaseMs: (final.tick - drop.tick) * LAYOUT_STEP * 1000,
    dropDrift: distance(final.boxes.find(({ id }) => id === held)!, drop.boxes.find(({ id }) => id === held)!),
    sourceGap: { before: sourceGap(frames[0]), drop: sourceGap(drop), final: sourceGap(final) },
    peakPenetration: Math.max(...frames.map(frame => frame.diagnostics.maxPenetration)),
    residualTicks: frames.filter(frame => frame.diagnostics.movableOverlaps > 0).length,
    idleTickRan: idle, paths,
  };
  return { name, boxes, edges, drag: { id: held, ...targets.at(-1)! }, tickHz: 1 / LAYOUT_STEP,
    releaseAfterTick: targets.length, maxPinnedDeviation, stats, frames };
}
