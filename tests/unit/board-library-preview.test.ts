import { describe, expect, it } from 'vitest';
import { emptyBoard } from '../../src/shared/board';
import { makeBoardMiniature } from '../../src/shared/board-library-preview';
import { previewSize } from '../../src/shared/board-library';

describe('board miniature', () => {
  it('centers and fits real boxes across extreme coordinates and clips the edge to them', () => {
    const board = emptyBoard();
    board.boxes.start = { x: -1_000_000, y: 100, text: 'Start', width: 80 };
    board.boxes.end = { x: 1_000_000, y: 100, text: 'End', width: 80 };
    board.arrows.edge = { from: 'start', to: 'end' };

    const { boxes, arrows } = makeBoardMiniature(board);
    const start = boxes.find(({ id }) => id === 'start')!;
    const end = boxes.find(({ id }) => id === 'end')!;
    expect(start.x).toBeCloseTo(14);
    expect(end.x + end.w).toBeCloseTo(previewSize.width - 14);
    expect(start.y + start.h / 2).toBeCloseTo(previewSize.height / 2);
    expect(arrows[0].start.x).toBeCloseTo(start.x + start.w);
    expect(arrows[0].end.x).toBeCloseTo(end.x);
    expect(arrows[0].left.x).toBeLessThan(arrows[0].end.x);
  });

  it('keeps layer order, estimates wrapped boxes, and omits overlapping edges', () => {
    const board = emptyBoard();
    board.boxes.a = { x: 0, y: 0, text: 'A long line that wraps', width: 32, z: 2 };
    board.boxes.b = { x: 0, y: 0, text: 'B', width: 32, z: 1 };
    board.arrows.edge = { from: 'a', to: 'b' };

    const { boxes, arrows } = makeBoardMiniature(board);
    expect(boxes.map(({ id }) => id)).toEqual(['b', 'a']);
    expect(boxes[1].h).toBeGreaterThan(boxes[0].h);
    expect(arrows).toEqual([]);
  });

  it('shows compact branches centered over their children and draws their arrows', () => {
    const board = emptyBoard();
    board.boxes.root = { x: 0, y: 0, text: 'Root' };
    board.boxes.left = { x: 0, y: 0, text: 'A wider child' };
    board.boxes.right = { x: 0, y: 0, text: 'Other child' };
    board.trees = { branch: { x: 0, y: 0, members: ['root', 'left', 'right'] } };
    board.arrows.first = { from: 'root', to: 'left' };
    board.arrows.second = { from: 'root', to: 'right' };

    const miniature = makeBoardMiniature(board, 'compact');
    expect(Object.keys(miniature)).toEqual(['boxes', 'arrows']);
    const { root, left, right } = Object.fromEntries(miniature.boxes.map((box) => [box.id, box]));
    expect(root.y + root.h).toBeLessThan(left.y);
    expect(left.y).toBeCloseTo(right.y);
    expect(left.x + left.w).toBeLessThan(right.x);
    expect(root.x + root.w / 2).toBeCloseTo((left.x + right.x + right.w) / 2);
    expect(miniature.arrows.map(({ id }) => id)).toEqual(['first', 'second']);
  });

  it('scales endpoint clearance with a miniature and keeps the ungrouped endpoint attached', () => {
    const board = emptyBoard();
    board.boxes.root = { x: 0, y: 0, text: 'Root', width: 100 };
    board.boxes.child = { x: 0, y: 0, text: 'Child', width: 100 };
    board.boxes.outside = { x: 1_000, y: 0, text: 'Outside', width: 100 };
    board.trees = { branch: { x: 0, y: 0, members: ['root', 'child'] } };
    board.arrows.internal = { from: 'root', to: 'child' };
    board.arrows.external = { from: 'root', to: 'outside' };

    const { boxes, arrows: [internal, external] } = makeBoardMiniature(board);
    const { root, child, outside } = Object.fromEntries(boxes.map((box) => [box.id, box]));
    const scale = root.w / 100;
    expect(scale).toBeLessThan(0.2);
    expect(internal.start.y - (root.y + root.h)).toBeCloseTo(9 * scale);
    expect(child.y - internal.end.y).toBeCloseTo(9 * scale);
    expect(external.start.x - (root.x + root.w)).toBeCloseTo(9 * scale);
    expect(external.end.x).toBeCloseTo(outside.x);
  });

  it('returns no fabricated shapes for a blank board and bounds dense previews', () => {
    const board = emptyBoard();
    expect(makeBoardMiniature(board)).toEqual({ boxes: [], arrows: [] });

    for (let index = 0; index < 170; index += 1) {
      board.boxes[`box${index}`] = { x: index * 100, y: -index * 50, text: 'Long label '.repeat(30) };
      for (let end = 0; end < index; end += 1) {
        board.arrows[`edge${index}-${end}`] = { from: `box${index}`, to: `box${end}` };
      }
    }
    const { boxes, arrows } = makeBoardMiniature(board);
    const allIds = new Set(boxes.map(({ id }) => id));
    expect(boxes).toHaveLength(80);
    expect(arrows.length).toBeLessThanOrEqual(120);
    expect(boxes.every(({ label }) => label.length <= 24)).toBe(true);
    for (const { id } of arrows) {
      const { from, to } = board.arrows[id];
      expect(allIds.has(from) && allIds.has(to)).toBe(true);
    }
  });
});
