import { describe, expect, it } from 'vitest';
import type { Board } from '../../src/shared/board';
import { screenToWorld, worldToScreen } from '../../src/shared/geometry';
import { marqueeSelection, rectBetween } from '../../src/renderer/editor/marquee';
import { arrowStrokeWidth, getVisibleArrows, hitArrow } from '../../src/renderer/editor/viewport';

const boxes = [
  { id: 'partial', rect: { x: 4, y: 4, w: 8, h: 8 } },
  { id: 'enclosed', rect: { x: 10, y: 10, w: 2, h: 2 } },
  { id: 'touching', rect: { x: 18, y: 14, w: 4, h: 4 } },
  { id: 'outside', rect: { x: 19, y: 14, w: 2, h: 2 } },
];

const diagonal = {
  id: 'diagonal',
  geometry: {
    start: { x: 0, y: 0 }, end: { x: 30, y: 30 },
    left: { x: 20, y: 27 }, right: { x: 27, y: 20 },
  },
};

describe('marquee geometry', () => {
  it('includes partial boxes, enclosed boxes and boundary contact in every direction after pan and zoom', () => {
    const camera = { x: 100, y: -40, scale: 2.5 };
    for (const [x, y] of [[8, 8], [18, 8], [8, 18], [18, 18]]) {
      const start = worldToScreen({ x, y }, camera);
      const end = worldToScreen({ x: 26 - x, y: 26 - y }, camera);
      const marquee = rectBetween(screenToWorld(start, camera), screenToWorld(end, camera));
      expect(marqueeSelection(marquee, boxes, [], [])).toEqual(['partial', 'enclosed', 'touching']);
    }
  });

  it('includes a diagonal shaft and both chevron arms while excluding unused space between stroke segments', () => {
    const selected = (x: number, y: number) =>
      marqueeSelection({ x, y, w: 1, h: 1 }, [], [diagonal], []);
    expect(selected(12, 13)).toEqual(['diagonal']);
    expect(selected(21, 27)).toEqual(['diagonal']);
    expect(selected(27, 21)).toEqual(['diagonal']);
    expect(selected(5, 15)).toEqual([]);
    expect(selected(20, 24)).toEqual([]);
  });

  it('uses the actual stroke radius and round cap, including exact contact and zero-width drags', () => {
    const horizontal = {
      id: 'horizontal',
      geometry: {
        start: { x: 0, y: 0 }, end: { x: 30, y: 0 },
        left: { x: 25, y: -3 }, right: { x: 25, y: 3 },
      },
    };
    const radius = arrowStrokeWidth(1) / 2;
    const selected = (x: number, y: number, h = 0) =>
      marqueeSelection({ x, y, w: 0, h }, [], [horizontal], []);
    expect(selected(10, radius, 8)).toEqual(['horizontal']);
    expect(selected(10, radius + 0.01, 8)).toEqual([]);
    expect(selected(-radius, 0)).toEqual(['horizontal']);
    expect(selected(-radius, radius)).toEqual([]);
  });

  it('excludes the cleared part of a tree arrow from marquee and point hits', () => {
    const board: Board = {
      schemaVersion: 1,
      boxes: { source: { x: 0, y: 0, text: 'Source' }, target: { x: 200, y: 0, text: 'Target' } },
      arrows: { edge: { from: 'source', to: 'target' } },
      trees: { branch: { x: 0, y: 0, members: ['source'] } },
    };
    const measured = Object.entries(board.boxes).map(([id, box]) => ({
      id, box, rect: { x: box.x, y: box.y, w: 100, h: 40 },
    }));
    const arrows = getVisibleArrows(board, measured);
    expect(arrows[0].geometry.start).toEqual({ x: 109, y: 20 });
    expect(arrows[0].geometry.end).toEqual({ x: 200, y: 20 });
    expect(hitArrow(arrows, { x: 102, y: 20 }, 1)).toBeUndefined();
    expect(hitArrow(arrows, { x: 110, y: 20 }, 1)).toBe('edge');
    expect(marqueeSelection({ x: 102, y: 19, w: 2, h: 2 }, measured, arrows, [])).toEqual([]);
    expect(marqueeSelection({ x: 110, y: 19, w: 2, h: 2 }, measured, arrows, [])).toEqual(['edge']);
  });

  it('adds to the original selection and drops provisional hits as the marquee shrinks', () => {
    const baseline = ['existing', 'partial'];
    expect(marqueeSelection({ x: 8, y: 8, w: 10, h: 10 }, boxes, [diagonal], baseline))
      .toEqual(['existing', 'partial', 'enclosed', 'touching', 'diagonal']);
    expect(marqueeSelection({ x: 8, y: 8, w: 0, h: 0 }, boxes, [], baseline)).toEqual(baseline);
    expect(baseline).toEqual(['existing', 'partial']);
  });
});
