import { describe, expect, it } from 'vitest';
import { type ArrowEndpoint } from '../../src/shared/arrow-routing';
import { emptyBoard, type Board } from '../../src/shared/board';
import {
  arrowSegments, arrowStrokeWidth, ARROW_OBSTACLE_PADDING, clipArrow, segmentIntersectsRect,
  shaftSegments, type ArrowGeometry, type Rect,
} from '../../src/shared/geometry';
import { marqueeSelection } from '../../src/renderer/editor/marquee';
import { arrowPath, canvasArrowRouter, getArrowRoutes, hitArrow, type ArrowRouteMemory } from '../../src/renderer/editor/viewport';

const endpoint = (id: string, x: number, y: number, w = 60, h = 40): ArrowEndpoint => ({ id, rect: { x, y, w, h } });
const source = endpoint('source', 0, 0);
const target = endpoint('target', 380, 0);
const wall = endpoint('wall', 120, -25, 160, 110);

function assertClear(geometry: ArrowGeometry, obstacles: readonly ArrowEndpoint[], padding: number) {
  for (const { id, rect } of obstacles) {
    for (const [a, b] of arrowSegments(geometry)) {
      expect(segmentIntersectsRect(a, b, rect, padding), id).toBe(false);
    }
  }
}

function boardFor(boxes: readonly ArrowEndpoint[]): Board {
  const board = emptyBoard();
  for (const { id, rect } of boxes) board.boxes[id] = { x: rect.x, y: rect.y, text: id, width: rect.w };
  board.arrows.edge = { from: source.id, to: target.id };
  return board;
}

describe('connector routing', () => {
  it('retains obstacle-side topology while reattaching moving endpoints, and rejects a newly blocked route', () => {
    const memory: ArrowRouteMemory = new Map();
    const boxes = [source, target, wall];
    const board = boardFor(boxes);
    const first = getArrowRoutes(board, boxes, 1, canvasArrowRouter(boxes, 1), memory).arrows[0].geometry;
    const movedTarget = endpoint('target', 383, 2);
    const moved = [source, movedTarget, wall];
    const next = getArrowRoutes(board, moved, 1, canvasArrowRouter(moved, 1), memory).arrows[0].geometry;
    expect(next.pieces?.slice(0, -1)).toEqual(first.pieces?.slice(0, -1));
    expect(next.end).not.toEqual(first.end);
    assertClear(next, [wall], 7.25);
    const bend = next.pieces!.find(piece => piece.control)!.control!;
    const blocker = endpoint('new-blocker', bend.x - 10, bend.y - 10, 20, 20);
    const blockedScene = [...moved, blocker];
    const router = canvasArrowRouter(blockedScene, 1);
    expect(router.retain(source, movedTarget, next)).toBeNull();
    const rerouted = getArrowRoutes(board, blockedScene, 1, router, memory);
    if (rerouted.arrows.length) assertClear(rerouted.arrows[0].geometry, [wall, blocker], 7.25);
    else expect(rerouted.blocked).toEqual(['edge']);
  });

  it('translates retained bends with the whole scene and drops deleted arrow cache entries', () => {
    const memory: ArrowRouteMemory = new Map();
    const boxes = [source, target, wall];
    const board = boardFor(boxes);
    const first = getArrowRoutes(board, boxes, 1, canvasArrowRouter(boxes, 1), memory).arrows[0].geometry;
    const translated = boxes.map(box => ({ ...box, rect: { ...box.rect, x: box.rect.x + 700, y: box.rect.y - 150 } }));
    const next = getArrowRoutes(board, translated, 1, canvasArrowRouter(translated, 1), memory).arrows[0].geometry;
    expect(next.start.x - first.start.x).toBeCloseTo(700);
    expect(next.end.y - first.end.y).toBeCloseTo(-150);
    expect(next.pieces?.length).toBe(first.pieces?.length);
    expect(next.pieces![1].control!.x - first.pieces![1].control!.x).toBeCloseTo(700);
    getArrowRoutes({ ...board, arrows: {} }, translated, 1, canvasArrowRouter(translated, 1), memory);
    expect(memory.size).toBe(0);
  });

  it('preserves direct arrow positions at both long and short distances', () => {
    const shortTarget = endpoint('target', 66, 0);
    const router = canvasArrowRouter([source, target], 1);
    expect(router.bound(source, target)).toEqual(clipArrow(source.rect, target.rect, { minimumArm: 3 }));
    expect(router.bound(source, shortTarget)).toMatchObject({ start: { x: 60, y: 20 }, end: { x: 66, y: 20 } });
  });

  it('protects all shaft legs and both chevrons against interfering and overlapping boxes at overview zoom', () => {
    const obstacles = [
      wall, endpoint('overlap', 190, -50, 140, 40),
      endpoint('last', 300, 15, 30, 25), endpoint('below', 120, 97, 110, 40),
    ];
    const boxes = [source, target, ...obstacles];
    const scale = 0.1;
    const result = canvasArrowRouter(boxes, scale).bound(source, target)!;
    expect(result.pieces?.filter(piece => piece.control).length).toBeGreaterThan(1);
    expect(canvasArrowRouter([...boxes].reverse(), scale).bound(source, target)).toEqual(result);
    assertClear(result, obstacles, ARROW_OBSTACLE_PADDING + (arrowStrokeWidth(scale) + 3) / 2);
    const direct = clipArrow(source.rect, target.rect, { minimumArm: 3 / scale })!;
    expect(Math.hypot(result.left.x - result.end.x, result.left.y - result.end.y))
      .toBeCloseTo(Math.hypot(direct.left.x - direct.end.x, direct.left.y - direct.end.y), 5);
    const paths = getArrowRoutes(boardFor(boxes), boxes, scale);
    expect(paths).toEqual({ arrows: [{ id: 'edge', geometry: result }], blocked: [] });
  });

  it('bends when only the zoom-adjusted chevron hits an unrelated label', () => {
    const nearArm = endpoint('near-arm', 350, 39, 18, 16);
    const boxes = [source, target, nearArm];
    const scale = 0.1;
    const pad = ARROW_OBSTACLE_PADDING + (arrowStrokeWidth(scale) + 3) / 2;
    const direct = clipArrow(source.rect, target.rect, { minimumArm: 3 / scale })!;
    expect(segmentIntersectsRect(direct.start, direct.end, nearArm.rect, pad)).toBe(false);
    expect(segmentIntersectsRect(direct.end, direct.left, nearArm.rect, pad)
      || segmentIntersectsRect(direct.end, direct.right, nearArm.rect, pad)).toBe(true);
    const routed = canvasArrowRouter(boxes, scale).bound(source, target)!;
    expect(routed.pieces?.filter(piece => piece.control).length).toBeGreaterThan(0);
    assertClear(routed, [nearArm], pad);
  });

  it('returns no path for an enclosed endpoint while retaining the arrow record', () => {
    const covering = endpoint('covering', -40, -50, 130, 150);
    const boxes = [source, target, covering];
    const board = boardFor(boxes);
    expect(getArrowRoutes(board, boxes)).toEqual({ arrows: [], blocked: ['edge'] });
    expect(board.arrows.edge).toEqual({ from: source.id, to: target.id });
    expect(canvasArrowRouter(boxes, 1).free(source, { x: 370, y: 20 })).toBeNull();
  });

  it('never jumps the endpoint gap across an object that fully contains the source', () => {
    const covering = endpoint('cover', source.rect.x - 1, source.rect.y - 1, source.rect.w + 2, source.rect.h + 2);
    const router = canvasArrowRouter([source, target, covering], 1);
    expect(router.bound(source, target)).toBeNull();
  });

  it('shares routed segments with point hits, marquee, and free drag geometry', () => {
    const boxes = [source, target, wall];
    const { arrows } = getArrowRoutes(boardFor(boxes), boxes);
    const { geometry } = arrows[0];
    const [a, b] = shaftSegments(geometry)[1];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    expect(hitArrow(arrows, mid, 1)).toBe('edge');
    expect(hitArrow(arrows, { x: 200, y: 20 }, 1)).toBeUndefined();
    expect(marqueeSelection({ ...mid, w: 0, h: 0 }, [], arrows, [])).toEqual(['edge']);
    expect(marqueeSelection({ x: 199, y: 19, w: 2, h: 2 }, [], arrows, [])).toEqual([]);
    expect(arrowPath(geometry)).toContain(' Q ');
    const free = canvasArrowRouter(boxes, 1).free(source, { x: 340, y: 20 })!;
    expect(free.pieces?.filter(piece => piece.control).length).toBeGreaterThan(0);
    for (const [start, end] of shaftSegments(free)) {
      expect(segmentIntersectsRect(start, end, wall.rect, 7.25)).toBe(false);
    }
  });
});
