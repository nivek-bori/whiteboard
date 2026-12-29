import { LAYOUT_STEP, LayoutPhysics, reorderLayoutLists, type LayoutOrder } from '../../../src/shared/layout-physics';
import { branchedTree, ordinaryDrags, ordinaryScenes, restedWorkload, sharedChild, workload } from './physics';
import { dragScenes, runDragScene } from './local-yielding';

function replay() {
  const { boxes, edges, drag } = sharedChild;
  let orders: readonly LayoutOrder[] = sharedChild.orders;
  const physics = new LayoutPhysics(boxes, edges, orders);
  const frames = [];
  const start = boxes.find(box => box.id === drag.id)!;
  const selection = new Set([drag.id]);
  const capture = () => ({
    tick: physics.diagnostics.ticks, sleeping: physics.sleeping, boxes: physics.boxes(), orders,
    constraints: physics.orderConstraints(), diagnostics: { ...physics.diagnostics },
  });
  frames.push(capture());
  let maxPinnedDeviation = 0;
  for (let i = 1; i <= 24; i += 1) {
    const x = start.x + (drag.x - start.x) * i / 24;
    const y = start.y + (drag.y - start.y) * i / 24;
    physics.pin(drag.id, { x, y });
    const centers = new Map(physics.boxes().map(box => [box.id, box.x + box.w / 2]));
    orders = reorderLayoutLists(orders, centers, selection);
    physics.setOrder(orders, selection);
    physics.tick();
    const held = physics.boxes().find(box => box.id === drag.id)!;
    maxPinnedDeviation = Math.max(maxPinnedDeviation, Math.abs(held.x - x), Math.abs(held.y - y));
    frames.push(capture());
  }
  physics.release();
  for (let i = 0; i < 1800 && physics.tick(); i += 1) {
    if (i % 4 === 0 || physics.sleeping) frames.push(capture());
  }
  return { boxes, edges, drag, tickHz: 1 / LAYOUT_STEP, releaseAfterTick: 24, maxPinnedDeviation, frames };
}

function timeWorkloads() {
  const workloads = [
    [40, 39, 'tree'], [40, 60, 'tree'], [40, 120, 'tree'], [40, 40, 'graph'], [40, 120, 'graph'],
    [300, 299, 'tree'], [300, 450, 'graph'], [300, 900, 'tree'], [300, 900, 'graph'],
    [300, 1800, 'graph'], [300, 3000, 'graph'],
  ] as const;
  const selected = workloads.filter(([nodes, edges, mode]) => {
    if (process.argv.includes('--tree-only') && mode !== 'tree') return false;
    const only = process.argv.find(arg => arg.startsWith('--only='));
    return !only || [nodes, edges, mode].join('/').startsWith(only.slice(7));
  });
  return selected.map(([nodeCount, edgeCount, mode]) => {
    const typical = nodeCount === 40 && edgeCount === 39;
    const { boxes, edges } = typical ? branchedTree(nodeCount) : workload(nodeCount, edgeCount, mode);
    const run = (steps: number) => {
      const physics = new LayoutPhysics(boxes, edges, typical ? branchedTree(nodeCount).orders : []);
      const times: number[] = [];
      let peakPenetration = 0;
      let maxConcurrentOverlaps = 0;
      let maxMicrostep = 0;
      let tailStart: ReturnType<LayoutPhysics['boxes']> | undefined;
      let previous: ReturnType<LayoutPhysics['boxes']> | undefined;
      const paths = boxes.map(() => 0);
      for (let i = 0; i < steps; i += 1) {
        if (i < 24) {
          const box = boxes[Math.floor(nodeCount / 3)];
          physics.pin(box.id, { x: box.x + i * 4, y: box.y - i * 2 });
        }
        if (i === 24) physics.release();
        const start = performance.now();
        if (!physics.tick()) break;
        times.push(performance.now() - start);
        peakPenetration = Math.max(peakPenetration, physics.diagnostics.maxPenetration);
        maxConcurrentOverlaps = Math.max(maxConcurrentOverlaps, physics.diagnostics.movableOverlaps);
        if (steps > 120 && i >= steps - 121) {
          const current = physics.boxes();
          tailStart ??= current;
          if (previous) {
            maxMicrostep = Math.max(maxMicrostep, physics.diagnostics.maxSubstepMovement);
            for (const [index, { x, y }] of current.entries()) {
              paths[index] += Math.hypot(x - previous[index].x, y - previous[index].y);
            }
          }
          previous = current;
        }
      }
      const mostTravel = paths.indexOf(Math.max(...paths));
      const tail = previous && tailStart && {
        maxMicrostep,
        path: paths[mostTravel],
        net: Math.hypot(previous[mostTravel].x - tailStart[mostTravel].x, previous[mostTravel].y - tailStart[mostTravel].y),
      };
      return { times, diagnostics: physics.diagnostics, sleeping: physics.sleeping, peakPenetration, maxConcurrentOverlaps, tail };
    };
    run(60);
    const results = [run(120), run(120), run(120)];
    const times = results.flatMap(result => result.times).sort((a, b) => a - b);
    const percentile = (p: number) => times[Math.ceil(times.length * p) - 1];
    const settle = nodeCount === 40 ? run(24 + 720) : undefined;
    const result = {
      nodeCount, edgeCount, mode, samples: times.length, p95Ms: percentile(0.95), p99Ms: percentile(0.99), maxMs: times.at(-1),
      peakPenetration: results[0].peakPenetration, maxConcurrentOverlaps: results[0].maxConcurrentOverlaps,
      diagnosticRun: results[0].diagnostics,
      settle: settle && {
        asleep: settle.sleeping, postReleaseMs: (settle.diagnostics.ticks - 24) * LAYOUT_STEP * 1000,
        diagnostics: settle.diagnostics, tail: settle.tail,
      },
    };
    if (process.argv.includes('--jsonl')) console.log(JSON.stringify(result));
    return result;
  });
}

function measureOrdinaryReleases() {
  return ordinaryScenes().map(({ name, boxes, edges, orders, held }) => {
    const warm = new LayoutPhysics(boxes, edges, orders);
    warm.wake();
    for (let i = 0; i < 720 && warm.tick(); i += 1) {}
    if (!warm.sleeping || warm.diagnostics.movableOverlaps || warm.diagnostics.orderConflicts
      || warm.diagnostics.hierarchyConflicts) throw new Error(`${name} did not reach a feasible equilibrium`);
    const settled = warm.boxes();
    const start = settled.find(box => box.id === held)!;
    const selection = new Set([held]);
    const releases = ordinaryDrags.map(([dx, dy]) => {
      let movedOrders: readonly LayoutOrder[] = orders;
      const physics = new LayoutPhysics(settled, edges, orders);
      const baseline = process.argv.includes('--baseline');
      if (!baseline) physics.beginDrag(selection);
      for (let i = 1; i <= 24; i += 1) {
        physics.pin(held, { x: start.x + dx * i / 24, y: start.y + dy * i / 24 });
        if (baseline) {
          const centers = new Map(physics.boxes().map(box => [box.id, box.x + box.w / 2]));
          movedOrders = reorderLayoutLists(movedOrders, centers, selection);
          physics.setOrder(movedOrders, selection);
        }
        physics.tick();
      }
      physics.release();
      for (let i = 0; i < 720 && physics.tick(); i += 1) {}
      return {
        dx, dy, asleep: physics.sleeping, postReleaseMs: (physics.diagnostics.ticks - 24) * LAYOUT_STEP * 1000,
        diagnostics: physics.diagnostics,
      };
    });
    return { name, warmTicks: warm.diagnostics.ticks, releases };
  });
}

function measureInteractionWorkloads() {
  const baseline = process.argv.includes('--baseline');
  for (const count of [40, 300]) {
    for (const mode of ['tree', 'graph'] as const) {
      for (const rested of [false, true]) {
        const fixture = rested ? restedWorkload(count, mode)
          : mode === 'tree' && count === 40 ? branchedTree(count) : workload(count, mode === 'tree' ? count - 1 : count * 3 / (count === 40 ? 1 : 2), mode);
        const { boxes, edges } = fixture;
        const orders = 'orders' in fixture ? fixture.orders as LayoutOrder[] : [];
        const held = boxes[rested ? count - 1 : Math.floor(count / 3)];
        if (rested) {
          const check = new LayoutPhysics(boxes, edges, orders);
          check.wake();
          for (let i = 0; i < 36; i += 1) check.tick();
          if (check.diagnostics.maxSubstepMovement > 1e-6 || !check.sleeping) throw new Error(`${count} ${mode} initial pose moves`);
        }
        const samples: number[] = [];
        const run = (limit: number, timed = false) => {
          const physics = new LayoutPhysics(boxes, edges, orders);
          if (!baseline) physics.beginDrag(new Set([held.id]));
          let residualTicks = 0;
          let peakPenetration = 0;
          let maxHeldNeighbor = 0;
          let heldNeighborPaths = 0;
          let pinError = 0;
          let previous = new Map(boxes.map(box => [box.id, box]));
          const origins = previous;
          const paths = new Map<string, number>();
          for (let tick = 0; tick < limit; tick += 1) {
            const sample = (tick + 1) * 23 / 24;
            const point = { x: held.x + sample * 4, y: held.y - sample * 2 };
            if (tick < 24) physics.pin(held.id, point);
            if (tick === 24) physics.release();
            const start = performance.now();
            const active = physics.tick();
            const cost = performance.now() - start;
            if (!active) break;
            if (timed) samples.push(cost);
            if (physics.diagnostics.movableOverlaps) residualTicks += 1;
            peakPenetration = Math.max(peakPenetration, physics.diagnostics.maxPenetration);
            if (tick >= 24) continue;
            const current = new Map(physics.boxes().map(box => [box.id, box]));
            for (const [id, { x, y }] of current) {
              if (id === held.id) {
                pinError = Math.max(pinError, Math.abs(point.x - x), Math.abs(point.y - y));
                continue;
              }
              const origin = origins.get(id)!;
              const last = previous.get(id)!;
              maxHeldNeighbor = Math.max(maxHeldNeighbor, Math.hypot(x - origin.x, y - origin.y));
              const path = (paths.get(id) ?? 0) + Math.hypot(x - last.x, y - last.y);
              paths.set(id, path);
              heldNeighborPaths = Math.max(heldNeighborPaths, path);
            }
            previous = current;
          }
          const { ticks, fallbackPlacements, orderConflicts, hierarchyConflicts } = physics.diagnostics;
          return { ticks, asleep: physics.sleeping, fallbackPlacements, orderConflicts, hierarchyConflicts,
            residualTicks, peakPenetration, maxHeldNeighbor, heldNeighborPaths, pinError };
        };
        const limit = count === 300 ? 48 : 120;
        run(limit);
        const result = run(limit, true);
        run(limit, true);
        const settle = (count === 40 || rested) ? run(744) : undefined;
        samples.sort((a, b) => a - b);
        const percentile = (p: number) => samples[Math.ceil(samples.length * p) - 1];
        console.log(JSON.stringify({ count, mode, edges: edges.length, rested, baseline, samples: samples.length,
          p95: percentile(0.95), p99: percentile(0.99), result, settle }));
      }
    }
  }
}

if (process.argv.includes('--interaction-workloads')) measureInteractionWorkloads();

const result = process.argv.includes('--replay') ? replay()
  : process.argv.includes('--interaction') ? dragScenes()
    .filter(scene => !process.argv.some(arg => arg.startsWith('--scene=') && arg.slice(8) !== scene.name))
    .map(scene => runDragScene(scene, process.argv.includes('--baseline')))
  : process.argv.includes('--ordinary') ? measureOrdinaryReleases()
  : process.argv.includes('--interaction-workloads') ? undefined : timeWorkloads();
if (result && !process.argv.includes('--jsonl')) console.log(JSON.stringify(result, null, 2));
