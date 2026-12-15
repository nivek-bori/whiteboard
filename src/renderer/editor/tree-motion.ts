import { useLayoutEffect, useRef } from 'react';
import { internalTreeEdges, treeMembership, type Board } from '../../shared/board';
import type { Point, Rect } from '../../shared/geometry';
import { treeLayoutEngine, treeLayoutSpacing, type TreeLayoutMode } from '../../shared/tree-layout-mode';
import { animateTree, TREE_NODE_GAP } from '../../shared/tree-layout-physics';
import type { PositionedBox } from './layout';

type Simulation = NonNullable<ReturnType<typeof animateTree<string>>>;
type MovingTree = { simulation: Simulation; pins: Map<string, Point> };
const MAX_ANIMATED_MEMBERS = 384;

function moved(from: Point, to: Point) {
  return Math.abs(from.x - to.x) >= 0.05 || Math.abs(from.y - to.y) >= 0.05;
}

export function useTreeMotion(publish: (layout: PositionedBox[]) => void) {
  const frame = useRef<number | null>(null);
  const moving = useRef(new Map<string, MovingTree>());

  function stop() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    moving.current.clear();
  }

  useLayoutEffect(() => stop, []);

  function display(board: Board, next: PositionedBox[], prior: readonly PositionedBox[],
    mode: TreeLayoutMode, pins: ReadonlyMap<string, Point>, dragOffsets: ReadonlyMap<string, Point>) {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!board.trees || treeLayoutEngine(mode) !== 'physics' || preference.matches || !prior.length) {
      stop();
      publish(next);
      return;
    }

    const previous = moving.current;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    const motion = new Map<string, MovingTree>();
    moving.current = motion;
    const membership = treeMembership(board);
    const edges = internalTreeEdges(board, membership);
    const targetById = new Map(next.map(item => [item.id, item]));
    const priorById = new Map(prior.map(item => [item.id, item.rect]));
    const gap = TREE_NODE_GAP * treeLayoutSpacing(mode);
    let budget = MAX_ANIMATED_MEMBERS;
    for (const [treeId, { members }] of Object.entries(board.trees)) {
      if (members.length > budget || members.length < 2) continue;
      const target = new Map<string, Rect>();
      const start = new Map<string, Rect>();
      const pinned = new Map<string, Point>();
      const offset = dragOffsets.get(treeId);
      let changed = false;
      for (const id of members) {
        const item = targetById.get(id);
        if (!item) continue;
        const last = priorById.get(id) ?? item.box;
        const pin = pins.get(id);
        // A partial drag stretches the tree around its existing anchor until release.
        const rest = offset ? { ...item.rect, x: item.rect.x - offset.x, y: item.rect.y - offset.y } : item.rect;
        if (pin) pinned.set(id, pin);
        target.set(id, rest);
        start.set(id, { ...item.rect, x: last.x, y: last.y });
        changed ||= moved(last, rest) || (pin !== undefined && moved(rest, pin));
      }
      if (!changed || target.size !== members.length) continue;
      const links = (edges.get(treeId) ?? []).map(({ from, to }) => [from, to] as const);
      const simulation = animateTree(target, start, links, gap, previous.get(treeId)?.simulation);
      if (!simulation) continue;
      simulation.pin(pinned);
      motion.set(treeId, { simulation, pins: pinned });
      budget -= members.length;
    }
    if (!motion.size) {
      publish(next);
      return;
    }

    function paint() {
      const positions = new Map<string, Rect>();
      for (const { simulation } of motion.values()) {
        for (const [id, rect] of simulation.positions()) positions.set(id, rect);
      }
      publish(next.map(item => {
        const rect = positions.get(item.id);
        return rect ? { ...item, rect } : item;
      }));
    }

    function tick() {
      frame.current = null;
      if (preference.matches) {
        stop();
        publish(next);
        return;
      }
      let running = false;
      for (const [id, { simulation, pins }] of motion) {
        if (!simulation.settled && !simulation.step(pins)) motion.delete(id);
        else if (simulation.settled && !pins.size) motion.delete(id);
        else running ||= !simulation.settled;
      }
      paint();
      if (running) frame.current = requestAnimationFrame(tick);
    }

    paint();
    frame.current = requestAnimationFrame(tick);
  }

  return { display, stop };
}
