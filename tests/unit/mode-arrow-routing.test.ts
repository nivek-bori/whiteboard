import { describe, expect, it, vi } from 'vitest';
import { crossingPaintPaths, hasShallowCrossing } from '../../src/shared/arrow-crossings';
import { type ArrowEndpoint } from '../../src/shared/arrow-routing';
import { emptyBoard, type ActiveBoard } from '../../src/shared/board';
import { arrowhead, arrowSegments, clipArrow, segmentIntersectsRect, type ArrowGeometry, type ArrowShaft, type Point } from '../../src/shared/geometry';
import {
  arrowPath, boundArrowPreview, canvasArrowRouter, freeArrowPath, getArrowRoutes, hitArrow,
  selectionHaloWidth, type ArrowRouteMemory,
} from '../../src/renderer/editor/viewport';

const settled = { kind: 'managed', settled: true } as const;
const live = { kind: 'managed', settled: false } as const;
const endpoint = (id: string, x: number, y: number, w = 16, h = 16): ArrowEndpoint =>
  ({ id, rect: { x: x - w / 2, y: y - h / 2, w, h } });

function line(degrees: number): ArrowGeometry {
  const radians = degrees * Math.PI / 180;
  const x = Math.cos(radians) * 100, y = Math.sin(radians) * 100;
  return arrowhead({ start: { x: -x, y: -y }, end: { x, y } })!;
}

function twoEdges(boxes: readonly ArrowEndpoint[], mode: 'tree' | 'graph'): ActiveBoard {
  const board = emptyBoard(2);
  for (const { id, rect } of boxes) board.boxes[id] = { x: rect.x, y: rect.y, text: id };
  board.arrows = { a: { from: 'a1', to: 'a2' }, b: { from: 'b1', to: 'b2' } };
  board.trees = {
    a: { x: 0, y: 0, members: ['a1', 'a2'], layout: 'graph' },
    b: mode === 'graph' ? { x: 0, y: 0, members: ['b1', 'b2'], layout: mode }
      : { x: 0, y: 0, members: ['b1', 'b2'], layout: mode, order: { roots: ['b1'], children: { b1: ['b2'] } } },
  };
  return board;
}

describe('crossing geometry', () => {
  it.each([false, true])('keeps the Tree angle floor against None routes regardless of lexical order (%s)', reverse => {
    const radians = 10 * Math.PI / 180;
    const boxes = [endpoint('a1', -200, 0), endpoint('a2', 200, 0),
      endpoint('b1', -200 * Math.cos(radians), -200 * Math.sin(radians)),
      endpoint('b2', 200 * Math.cos(radians), 200 * Math.sin(radians))];
    const board = twoEdges(boxes, 'tree');
    board.trees!.a = { x: 0, y: 0, members: ['a1', 'a2'], layout: 'tree', order: { roots: ['a1'], children: { a1: ['a2'] } } };
    board.trees!.b = { x: 0, y: 0, members: ['b1', 'b2'], layout: 'none' };
    if (reverse) board.arrows = { a: board.arrows.b, b: board.arrows.a };
    const memory: ArrowRouteMemory = new Map();
    for (const policy of [settled, live, settled]) {
      const routes = getArrowRoutes(board, boxes, 1, undefined, memory, policy);
      expect(routes.arrows).toHaveLength(2);
      expect(hasShallowCrossing(routes.arrows[0].geometry, routes.arrows[1].geometry)).toBe(false);
    }
  });
  it.each(['horizontal', 'vertical'] as const)('skips disjoint %s shafts before narrow-phase crossing work', axis => {
    const arrows = Array.from({ length: 300 }, (_, i) => ({ id: 'a' + i, geometry: arrowhead({
      start: axis === 'horizontal' ? { x: i * 100, y: 0 } : { x: 0, y: i * 100 },
      end: axis === 'horizontal' ? { x: i * 100 + 60, y: 0 } : { x: 0, y: i * 100 + 60 },
    })! }));
    const work = vi.fn();
    expect(crossingPaintPaths(arrows, 1, 6.5, work).size).toBe(0);
    expect(work).toHaveBeenCalledOnce();
    expect(work.mock.calls[0][1]).toBe(0);
  });

  it('retains curved crossings and exact gap paths when distant shafts change the index axis and input order', () => {
    const end = { x: 100, y: 100 };
    const local = [
      { id: 'm', geometry: arrowhead({ start: { x: -100, y: 100 }, end,
        pieces: [{ control: { x: 0, y: -240 }, end }] })! },
      { id: 'n', geometry: line(0) },
    ];
    for (const axis of ['x', 'y'] as const) {
      const far = Array.from({ length: 300 }, (_, i) => {
        const start = { x: 1000, y: 1000, [axis]: 1000 + i * 100 };
        return { id: (i % 2 ? 'a' : 'z') + i, geometry: arrowhead({ start,
          end: { x: start.x + 25, y: start.y + 25 } })! };
      });
      for (const scale of [1, .5, .2, .05]) {
        const expected = crossingPaintPaths(local, scale, 6.5);
        expect(expected.size).toBe(1);
        const work = vi.fn();
        const actual = crossingPaintPaths([...far, ...local].reverse(), scale, 6.5, work);
        expect([...actual]).toEqual([...expected]);
        expect(work.mock.calls[0][1]).toBe(1);
      }
    }
  });

  it.each([29, 30, 31, 90])('uses the angle floor on a straight %d° crossing', angle => {
    expect(hasShallowCrossing(line(0), line(angle))).toBe(angle < 30);
    const paint = crossingPaintPaths([{ id: 'a', geometry: line(0) }, { id: 'b', geometry: line(angle) }], 1, 6.5);
    expect(paint.has('a')).toBe(angle >= 30);
    expect(paint.has('b')).toBe(false);
  });

  it.each([29, 30, 31, 90])('measures the final quadratic tangent at %d°', angle => {
    const radians = angle * Math.PI / 180;
    const x = Math.cos(radians) * 100, y = Math.sin(radians) * 100;
    const shaft = { start: { x: -x, y: -y + 10 }, end: { x, y: y + 10 } };
    const curve = { ...shaft, pieces: [{ control: { x: 0, y: -10 }, end: shaft.end }] };
    expect(hasShallowCrossing(line(0), curve)).toBe(angle < 30);
    expect(hasShallowCrossing(curve, line(0))).toBe(angle < 30);
  });

  it('detects the audited rounded quadratic crossing at 27.7087°', () => {
    const curve = (start: Point, control: Point, end: Point): ArrowShaft => ({ start, end, pieces: [{ control, end }] });
    const a = curve({ x: 4.641197128935018, y: 0.40880547466248585 },
      { x: -0.2751590946904432, y: 0.9105571506984944 }, { x: -4.090878939554131, y: -2.2299197760594747 });
    const b = curve({ x: 1.4604785795712372, y: 2.383349657526698 },
      { x: 0.4734327271960108, y: -0.4813847518298909 }, { x: -2.407344033963259, y: -1.4205801538669163 });
    expect(hasShallowCrossing(a, b)).toBe(true);
    expect(hasShallowCrossing(b, a)).toBe(true);
  });

  it('certifies curved crossings with known tangents near 30° across subdivisions and world scales', () => {
    function curve(t: number, degrees: number, scale: number, bend: number, origin: Point): ArrowShaft {
      const angle = degrees * Math.PI / 180;
      const u = { x: Math.cos(angle) * scale, y: Math.sin(angle) * scale };
      const v = { x: -u.y * bend, y: u.x * bend };
      const point = (d: number): Point => ({
        x: origin.x + d * u.x + d * d * v.x, y: origin.y + d * u.y + d * d * v.y,
      });
      const start = point(-t), end = point(1 - t);
      const control = { x: start.x + u.x / 2 - t * v.x, y: start.y + u.y / 2 - t * v.y };
      return { start, end, pieces: [{ control, end }] };
    }
    for (const scale of [0.002, 4, 8000]) {
      for (const t of [0.25, 0.5 - 1e-8, 0.5, 0.5 + 1e-8, 0.75]) {
        for (const angle of [29.95, 30.05]) {
          const origin = { x: 932.5, y: -784.4 };
          const a = curve(t, 13, scale, 0.02, origin);
          const b = curve(1 - t, 13 + angle, scale, -0.018, origin);
          expect(hasShallowCrossing(a, b), `scale=${scale} t=${t} angle=${angle}`).toBe(angle < 30);
          expect(hasShallowCrossing(b, a)).toBe(angle < 30);
        }
      }
    }
  });

  it('uses the same solved quadratic crossing for safety and visible gaps at the threshold', () => {
    function geometry(degrees: number, span: number, offset: number): ArrowGeometry {
      const radians = degrees * Math.PI / 180;
      const ux = span * Math.cos(radians), uy = span * Math.sin(radians);
      const start = { x: offset - ux - uy * 0.05, y: offset - uy + ux * 0.05 };
      const end = { x: offset + ux - uy * 0.05, y: offset + uy + ux * 0.05 };
      return arrowhead({ start, end, pieces: [{ control: { x: offset + uy * 0.05, y: offset - ux * 0.05 }, end }] })!;
    }
    for (const span of [1, 100, 10000]) {
      for (const offset of [0, 500000]) {
        for (const degrees of [29.999, 30, 30.0001, 30.01]) {
          const a = geometry(0, span, offset), b = geometry(degrees, span, offset);
          const trace = `span=${span} offset=${offset} angle=${degrees}`;
          const translatedBelow = degrees === 30 && span === 100 && offset === 500000;
          const below = degrees < 30 || translatedBelow;
          expect(hasShallowCrossing(a, b), trace).toBe(below);
          expect(hasShallowCrossing(b, a), trace).toBe(below);
          const paths = crossingPaintPaths([{ id: 'a', geometry: a }, { id: 'b', geometry: b }], 1, 6.5);
          expect(paths.get('a')?.match(/M /g)?.length, trace).toBe(below ? undefined : 3);
        }
      }
    }
  });

  it('excludes a shared quadratic endpoint and detects a nearby true interior crossing', () => {
    const start = { x: 0, y: 0 }, end = { x: 200, y: 100 };
    const a = { start, end, pieces: [{ control: { x: 100, y: 0 }, end }] };
    const b = (rise: number) => {
      const end = { x: 200, y: 120 };
      return { start, end, pieces: [{ control: { x: 100, y: rise }, end }] };
    };
    expect(hasShallowCrossing(a, b(10))).toBe(false);
    expect(hasShallowCrossing(b(10), a)).toBe(false);
    expect(hasShallowCrossing(a, b(0))).toBe(false);
    expect(hasShallowCrossing(a, b(-0.001))).toBe(true);
    expect(hasShallowCrossing(b(-0.001), a)).toBe(true);
  });

  it('excludes shared endpoints, a fan on the endpoint, and collinear overlap', () => {
    const a = line(0);
    const overlap = { start: { x: -60, y: 0 }, end: { x: 60, y: 0 } };
    const shared = { start: a.start, end: { x: 120, y: 20 } };
    const fan = { start: { x: 0, y: 0 }, end: { x: 120, y: 20 } };
    for (const b of [overlap, shared, fan]) expect(hasShallowCrossing(a, b)).toBe(false);
  });

  it('merges visible gaps, preserves a compound path and head, and remains pickable in a gap', () => {
    const a = { id: 'a', geometry: line(0) };
    const b = { id: 'b', geometry: line(90) };
    const c = { id: 'c', geometry: arrowhead({ start: { x: 4, y: -100 }, end: { x: 4, y: 100 } })! };
    const paint = crossingPaintPaths([a, b, c], 1, selectionHaloWidth(1));
    expect(paint).toEqual(crossingPaintPaths([c, b, a], 1, selectionHaloWidth(1)));
    const visible = paint.get('a')!;
    expect(visible.match(/M /g)).toHaveLength(3);
    expect(visible.endsWith(arrowPath(a.geometry).split(' M ').at(-1)!)).toBe(true);
    expect(visible).not.toContain('L 0 0');
    expect(hitArrow([{ ...a, paintPath: visible }], { x: 0, y: 0 }, 1)).toBe('a');
  });

  it('orders two crossings of the same pair by arc length with intact quadratic fragments', () => {
    const end = { x: 100, y: 100 };
    const shaft: ArrowShaft = { start: { x: -100, y: 100 }, end, pieces: [{ control: { x: 0, y: -240 }, end }] };
    const owner = { id: 'a', geometry: arrowhead(shaft)! };
    const other = { id: 'b', geometry: line(0) };
    const path = crossingPaintPaths([other, owner], 1, 6.5).get(owner.id)!;
    expect(path.match(/M /g)).toHaveLength(4);
    expect(path).toContain(' Q ');
  });
});

describe('managed mode dispatch', () => {
  const source = endpoint('a1', -100, 0), target = endpoint('a2', 100, 0);
  const near = (degrees: number) => {
    const { start, end } = line(degrees);
    return [endpoint('b1', start.x, start.y), endpoint('b2', end.x, end.y)];
  };

  it('certifies isolated overview paint without replacing the continuous route', () => {
    const from = endpoint('b1', -100, 0), to = endpoint('b2', 100, 0);
    const boxes = [from, to];
    const board = twoEdges(boxes, 'tree');
    delete board.arrows.a;
    delete board.trees!.a;
    const scale = .05;
    const router = canvasArrowRouter(boxes, scale);
    const start = { x: -92, y: 0 }, end = { x: 92, y: 0 };
    const geometry = arrowhead({ start, end, pieces: [
      { control: { x: -40, y: 2 }, end: { x: 0, y: 0 } }, { end },
    ] }, 3 / scale)!;
    vi.spyOn(router, 'tree').mockReturnValue(geometry);
    const overview = getArrowRoutes(board, boxes, scale, router, undefined, { ...settled, detail: 'minimal' }).arrows[0];
    expect(overview.geometry).toBe(geometry);
    expect(overview.overviewPath).not.toContain(' Q ');
    expect(overview.overviewPath).toContain(' L ');
    expect(arrowPath(overview.geometry)).toContain(' Q ');

    const wall = endpoint('wall', 0, 0);
    const obstructed = canvasArrowRouter([...boxes, wall], scale);
    vi.spyOn(obstructed, 'tree').mockReturnValue(geometry);
    expect(getArrowRoutes(board, [...boxes, wall], scale, obstructed, undefined,
      { ...settled, detail: 'minimal' }).arrows[0].overviewPath).toBeUndefined();
  });

  it('never invokes the Tree router for Graph edges or previews, clears Tree memory, and keeps projection separate', () => {
    const wall = endpoint('wall', 0, 0, 40, 60);
    const boxes = [source, target, wall, ...near(80)];
    const memory: ArrowRouteMemory = new Map();
    const tree = twoEdges(boxes, 'tree');
    getArrowRoutes(tree, boxes, 1, canvasArrowRouter(boxes, 1), memory, settled);
    expect(memory.has('b')).toBe(true);
    const board = twoEdges(boxes, 'graph');
    const router = canvasArrowRouter(boxes, 1);
    const treeSearch = vi.spyOn(router, 'tree');
    const legacySearch = vi.spyOn(router, 'bound');
    const retain = vi.spyOn(router, 'retain');
    const free = vi.spyOn(router, 'free');
    const { arrows } = getArrowRoutes(board, boxes, 1, router, memory, settled);
    expect(arrows.map(arrow => arrow.geometry.pieces)).toEqual([undefined, undefined]);
    expect(memory.size).toBe(0);
    expect(boundArrowPreview(source, target, router, 1, 'graph')).toEqual(arrows[0].geometry);
    expect(freeArrowPath(source, target.rect, router, 'graph')).toMatch(/^M .* L /);
    expect(treeSearch).not.toHaveBeenCalled();
    expect(legacySearch).not.toHaveBeenCalled();
    expect(retain).not.toHaveBeenCalled();
    expect(free).not.toHaveBeenCalled();
    const projected = getArrowRoutes(board, boxes, 1, router, undefined, { kind: 'projection' });
    expect(projected.arrows[0].geometry.pieces).toBeDefined();
  });

  it('keeps a permanent shallow Graph crossing while trying a safe Tree route at the same positions', () => {
    const boxes = [source, target, ...near(29)];
    const graph = getArrowRoutes(twoEdges(boxes, 'graph'), boxes, 1, undefined, undefined, settled);
    expect(graph.arrows).toHaveLength(2);
    expect(hasShallowCrossing(graph.arrows[0].geometry, graph.arrows[1].geometry)).toBe(true);
    expect(graph.arrows.every(arrow => !arrow.paintPath)).toBe(true);
    const tree = getArrowRoutes(twoEdges(boxes, 'tree'), boxes, 1, undefined, undefined, settled);
    expect(tree.arrows[0].geometry).toEqual(graph.arrows[0].geometry);
    expect(tree.arrows).toHaveLength(2);
    expect(hasShallowCrossing(tree.arrows[0].geometry, tree.arrows[1].geometry)).toBe(false);
  });

  it('revalidates retained Tree routes against changed Graph shafts, by immutable edge identity', () => {
    const memory: ArrowRouteMemory = new Map();
    for (const angle of [31, 30, 29, 31]) {
      const boxes = [source, target, ...near(angle)];
      const board = twoEdges(boxes, 'tree');
      const result = getArrowRoutes(board, boxes, 1, undefined, memory, live);
      const fixed = clipArrow(source.rect, target.rect, { minimumArm: 3 })!;
      expect(result.arrows[0].geometry).toEqual(fixed);
      expect(result.arrows).toHaveLength(2);
      expect(hasShallowCrossing(fixed, result.arrows[1].geometry)).toBe(false);
      const reversed = { ...board, arrows: { b: board.arrows.b, a: board.arrows.a } };
      expect(getArrowRoutes(reversed, [...boxes].reverse(), 1, undefined, undefined, live).arrows.find(arrow => arrow.paintPath)?.id)
        .not.toBe('b');
    }
  });

  it('does no route searches for unchanged inputs and does not poll quality after settling', () => {
    const boxes = [source, target, ...near(72)];
    const board = twoEdges(boxes, 'tree');
    const memory: ArrowRouteMemory = new Map();
    const router = canvasArrowRouter(boxes, 1);
    getArrowRoutes(board, boxes, 1, router, memory, live);
    const tree = vi.spyOn(router, 'tree');
    const retain = vi.spyOn(router, 'retain');
    for (let i = 0; i < 24; i += 1) getArrowRoutes({ ...board }, [...boxes], 1, router, memory, settled);
    expect(tree).not.toHaveBeenCalled();
    expect(retain).not.toHaveBeenCalled();
  });

  it('reconsiders a safe detour once after an obstacle clears and reports quality work separately', () => {
    const a = endpoint('b1', 0, 0), b = endpoint('b2', 350, 0);
    const wall = endpoint('wall', 175, 0, 80, 180);
    const boxes = [a, b, wall];
    const board = twoEdges(boxes, 'tree');
    delete board.arrows.a;
    delete board.trees!.a;
    const memory: ArrowRouteMemory = new Map();
    expect(getArrowRoutes(board, boxes, 1, undefined, memory, settled).arrows[0].geometry.pieces).toBeDefined();
    const open = [a, b];
    const router = canvasArrowRouter(open, 1);
    const onWork = vi.fn();
    const retained = getArrowRoutes(board, open, 1, router, memory, { ...live, onWork });
    expect(retained.arrows[0].geometry.pieces).toBeDefined();
    expect(onWork).toHaveBeenLastCalledWith(expect.objectContaining({ safetyRepairs: 0, qualitySearches: 0 }));
    const search = vi.spyOn(router, 'tree');
    getArrowRoutes(board, open, 1, router, memory, { ...settled, onWork });
    expect(search).toHaveBeenCalledTimes(1);
    expect(onWork).toHaveBeenLastCalledWith(expect.objectContaining({ safetyRepairs: 0, qualitySearches: 1 }));
    getArrowRoutes(board, open, 1, router, memory, settled);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('retains queued settled quality work above a four-search batch', () => {
    const board = emptyBoard(2);
    const boxes: ArrowEndpoint[] = [];
    for (let i = 0; i < 6; i += 1) {
      const start = endpoint(`source-${i}`, 0, i * 2000);
      const finish = endpoint(`target-${i}`, 400, i * 2000);
      const wall = endpoint(`wall-${i}`, 200, i * 2000, 60, 800);
      boxes.push(start, finish, wall);
      for (const { id, rect } of [start, finish, wall]) board.boxes[id] = { ...rect, text: id };
      board.arrows[`arrow-${i}`] = { from: start.id, to: finish.id };
      board.trees ??= {};
      board.trees[`tree-${i}`] = { x: 0, y: 0, members: [start.id, finish.id], layout: 'tree',
        order: { roots: [start.id], children: { [start.id]: [finish.id] } } };
    }
    const memory: ArrowRouteMemory = new Map();
    expect(getArrowRoutes(board, boxes, 1, undefined, memory, settled).arrows.every(arrow => arrow.geometry.pieces)).toBe(true);
    const opened = boxes.filter(box => !box.id.startsWith('wall'));
    getArrowRoutes(board, opened, 1, undefined, memory, live);
    const onWork = vi.fn();
    const first = getArrowRoutes(board, opened, 1, undefined, memory, { ...settled, onWork });
    expect(first.arrows.filter(arrow => arrow.geometry.pieces)).toHaveLength(2);
    expect(onWork).toHaveBeenLastCalledWith(expect.objectContaining({ qualitySearches: 4, qualityRemaining: 2 }));
    const second = getArrowRoutes(board, opened, 1, undefined, memory, { ...settled, onWork });
    expect(second.arrows.every(arrow => !arrow.geometry.pieces)).toBe(true);
    expect(onWork).toHaveBeenLastCalledWith(expect.objectContaining({ qualitySearches: 2, qualityRemaining: 0 }));
    getArrowRoutes(board, opened, 1, undefined, memory, { ...settled, onWork });
    expect(onWork).toHaveBeenLastCalledWith(expect.objectContaining({ qualitySearches: 0, qualityRemaining: 0 }));
  });

  it('keeps a Tree lane through small movements and rejects blocked offsets in a narrowing corridor', () => {
    const a1 = endpoint('a1', 10, -11, 20, 10), a2 = endpoint('a2', 370, -11, 20, 10);
    const b1 = endpoint('b1', 10, 21, 20, 10), b2 = endpoint('b2', 370, 21, 20, 10);
    const wall = endpoint('wall', 175, 335, 100, 770);
    const boxes = [a1, a2, b1, b2, wall];
    const board = twoEdges(boxes, 'tree');
    board.trees!.a = { x: 0, y: 0, members: ['a1', 'a2'], layout: 'tree', order: { roots: ['a1'], children: { a1: ['a2'] } } };
    const memory: ArrowRouteMemory = new Map();
    const first = getArrowRoutes(board, boxes, 1, undefined, memory, settled);
    expect(first.arrows).toHaveLength(2);
    const lane = memory.get('b')?.lane;
    expect(lane).toBe(-1);
    const moved = [a1, a2, { ...b1, rect: { ...b1.rect, y: b1.rect.y + 0.1 } }, b2, wall];
    getArrowRoutes(board, moved, 1, undefined, memory, live);
    expect(memory.get('b')?.lane).toBe(lane);
    const ceiling = endpoint('ceiling', 175, -120, 180, 100);
    const narrow = getArrowRoutes(board, [...moved, ceiling], 1, undefined, memory, live);
    expect(narrow.arrows.length).toBeGreaterThan(0);
    expect(narrow.arrows.length + narrow.blocked.length).toBe(2);
    for (const { geometry } of narrow.arrows) {
      for (const [a, b] of arrowSegments(geometry)) {
        expect(segmentIntersectsRect(a, b, ceiling.rect, 7.25)).toBe(false);
        expect(segmentIntersectsRect(a, b, wall.rect, 7.25)).toBe(false);
      }
    }
  });

  it('uses distinct stable ports at high degree and still clears unrelated boxes', () => {
    const source = endpoint('center', 0, 0, 50, 26);
    const wall = endpoint('offscreen', 145, 20, 28, 35);
    const targets = Array.from({ length: 36 }, (_, i) => endpoint('leaf' + i, 310, i * 24 - 410, 6, 6));
    const boxes = [source, ...targets, wall];
    const board = emptyBoard(2);
    for (const { id, rect } of boxes) board.boxes[id] = { x: rect.x, y: rect.y, text: id };
    for (const leaf of targets) board.arrows[leaf.id] = { from: source.id, to: leaf.id };
    board.trees = { fan: { x: 0, y: 0, members: [source.id, ...targets.map(box => box.id)], layout: 'tree',
      order: { roots: [source.id], children: { [source.id]: targets.map(box => box.id) } } } };
    const memory: ArrowRouteMemory = new Map();
    const first = getArrowRoutes(board, boxes, 1, undefined, memory, settled);
    expect(first.arrows.length).toBeGreaterThan(32);
    const moved = [{ ...source, rect: { ...source.rect, h: 28 } }, ...targets, wall];
    const second = getArrowRoutes(board, moved, 1, undefined, memory, live);
    for (const arrow of second.arrows) {
      for (const [a, b] of arrowSegments(arrow.geometry)) expect(segmentIntersectsRect(a, b, wall.rect, 7.25)).toBe(false);
    }
    expect(new Set(second.arrows.map(({ geometry: { start } }) => [start.x, start.y].join(','))).size)
      .toBe(second.arrows.length);
  });
});
