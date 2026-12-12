import { describe, expect, it } from 'vitest';
import { createArrowRouter, type ArrowEndpoint } from '../../src/shared/arrow-routing';
import { emptyBoard, type Board } from '../../src/shared/board';
import {
  arrowSegments, arrowStrokeWidth, ARROW_OBSTACLE_PADDING, clipArrow, segmentIntersectsRect,
  shaftSegments, type ArrowGeometry, type Rect,
} from '../../src/shared/geometry';
import { makeBoardMiniature } from '../../src/shared/board-library-preview';
import { previewArrowStrokeWidth } from '../../src/shared/board-library';
import { marqueeSelection } from '../../src/renderer/editor/marquee';
import { arrowPath, canvasArrowRouter, getArrowRoutes, hitArrow } from '../../src/renderer/editor/viewport';

const endpoint = (id: string, x: number, y: number, w = 60, h = 40): ArrowEndpoint => ({ id, rect: { x, y, w, h } });
const source = endpoint('source', 0, 0);
const target = endpoint('target', 380, 0);
const wall = endpoint('wall', 120, -25, 160, 110);
const membership = new Map([[source.id, 'tree']]);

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
  board.trees = { tree: { x: 0, y: 0, members: [source.id] } };
  board.arrows.edge = { from: source.id, to: target.id };
  return board;
}

describe('tree connector routing', () => {
  it('preserves direct arrow positions and the short-shaft margin rule', () => {
    const shortTarget = endpoint('target', 66, 0);
    const router = canvasArrowRouter([source, target], membership, 1);
    expect(router.bound(source, target)).toEqual(clipArrow(source.rect, target.rect, { startClearance: 9, minimumArm: 3 }));
    expect(router.bound(source, shortTarget)).toMatchObject({ start: { x: 63, y: 20 }, end: { x: 66, y: 20 } });
    const twoGrouped = createArrowRouter([source, shortTarget], new Map([...membership, [target.id, 'tree']]), { strokeRadius: 2 });
    expect(twoGrouped.bound(source, shortTarget)).toMatchObject({ start: { x: 61.5, y: 20 }, end: { x: 64.5, y: 20 } });
  });

  it('protects all shaft legs and both chevrons against interfering and overlapping boxes at overview zoom', () => {
    const obstacles = [
      wall, endpoint('overlap', 190, -50, 140, 40),
      endpoint('last', 300, 15, 30, 25), endpoint('below', 120, 97, 110, 40),
    ];
    const boxes = [source, target, ...obstacles];
    const scale = 0.1;
    const result = canvasArrowRouter(boxes, membership, scale).bound(source, target)!;
    expect(result.pieces?.filter(piece => piece.control).length).toBeGreaterThan(1);
    expect(canvasArrowRouter([...boxes].reverse(), membership, scale).bound(source, target)).toEqual(result);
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
    const direct = clipArrow(source.rect, target.rect, { startClearance: 9, minimumArm: 3 / scale })!;
    expect(segmentIntersectsRect(direct.start, direct.end, nearArm.rect, pad)).toBe(false);
    expect(segmentIntersectsRect(direct.end, direct.left, nearArm.rect, pad)
      || segmentIntersectsRect(direct.end, direct.right, nearArm.rect, pad)).toBe(true);
    const routed = canvasArrowRouter(boxes, membership, scale).bound(source, target)!;
    expect(routed.pieces?.filter(piece => piece.control).length).toBeGreaterThan(0);
    assertClear(routed, [nearArm], pad);
  });

  it('returns no path for an enclosed endpoint while retaining the graph and ordinary clipping', () => {
    const covering = endpoint('covering', -40, -50, 130, 150);
    const boxes = [source, target, covering];
    const board = boardFor(boxes);
    expect(getArrowRoutes(board, boxes)).toEqual({ arrows: [], blocked: ['edge'] });
    expect(board.arrows.edge).toEqual({ from: source.id, to: target.id });
    expect(canvasArrowRouter(boxes, membership, 1).free(source, { x: 370, y: 20 })).toBeNull();
    delete board.trees;
    const ordinary = getArrowRoutes(board, boxes);
    expect(ordinary).toEqual({
      arrows: [{ id: 'edge', geometry: clipArrow(source.rect, target.rect, { minimumArm: 3 }) }], blocked: [],
    });
  });

  it('never jumps the endpoint gap across an object that fully contains the source', () => {
    const covering = endpoint('cover', source.rect.x - 1, source.rect.y - 1, source.rect.w + 2, source.rect.h + 2);
    const router = canvasArrowRouter([source, target, covering], membership, 1);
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
    const free = canvasArrowRouter(boxes, membership, 1).free(source, { x: 340, y: 20 })!;
    expect(free.pieces?.filter(piece => piece.control).length).toBeGreaterThan(0);
    for (const [start, end] of shaftSegments(free)) {
      expect(segmentIntersectsRect(start, end, wall.rect, 7.25)).toBe(false);
    }
  });

  it('includes unsampled measured bounds as thumbnail obstacles', () => {
    const board = emptyBoard();
    const measured = new Map<string, Rect>();
    for (let i = 0; i <= 160; i++) {
      const id = `b${i}`;
      const rect = i === 0 ? source.rect : i === 160 ? target.rect : i === 1 ? wall.rect
        : { x: 450 + i, y: 190, w: 16, h: 30 };
      board.boxes[id] = { x: rect.x, y: rect.y, width: rect.w, text: id };
      measured.set(id, rect);
    }
    board.trees = { tree: { x: 0, y: 0, members: ['b0'] } };
    board.arrows.edge = { from: 'b0', to: 'b160' };
    const miniature = makeBoardMiniature(board, 'compact', measured);
    expect(miniature.boxes.some(({ id }) => id === 'b1')).toBe(false);
    expect(miniature.arrows[0]?.pieces?.filter(piece => piece.control).length).toBeGreaterThan(0);
    const origin = miniature.boxes[0];
    const scale = origin.w / source.rect.w;
    const clippedWall = endpoint('wall', origin.x + wall.rect.x * scale, origin.y + wall.rect.y * scale,
      wall.rect.w * scale, wall.rect.h * scale);
    assertClear(miniature.arrows[0], [clippedWall], ARROW_OBSTACLE_PADDING * scale + previewArrowStrokeWidth / 2);
  });
});
