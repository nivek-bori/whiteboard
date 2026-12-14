import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { hasOwn, treeMembership, type Board } from '../../shared/board';
import type { CodexDraft } from '../../shared/codex-chat';
import { mergeDraft } from '../../shared/draft-merge';
import type { Camera, Point, Rect } from '../../shared/geometry';
import type { TreeLayoutMode } from '../../shared/tree-layout-mode';
import { measureBoxes, positionBoxes, type BoxLayoutCache, type PositionedBox } from '../editor/layout';
import { arrowPath, arrowStrokeWidth, getArrowRoutes } from '../editor/viewport';
import { RichLabel } from './RichLabel';
import { sameFormats } from '../../shared/inline-format';
import './DraftOverlay.css';

interface DraftOverlayProps {
  visible: boolean;
  onAffected(mask: { draftId:string; boxes:Set<string>; arrows:Set<string> }): void;
  draft: CodexDraft;
  live: Board;
  camera: Camera;
  layoutMode: TreeLayoutMode;
  maxTextWidth?: number | null;
}

export interface DraftOverlayHandle {
  bounds(): Rect | undefined;
}

function sameRect(a: Rect, b: Rect) {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function changedLabel(a: PositionedBox, b: PositionedBox) {
  return a.box.text !== b.box.text || a.box.width !== b.box.width || a.box.font !== b.box.font
    || !sameFormats(a.box.formats, b.box.formats) || a.box.color !== b.box.color || a.box.z !== b.box.z;
}

function atBoxEdge(rect: Rect): Point {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h };
}

function crossPath(point: Point, radius: number) {
  const { x, y } = point;
  return `M ${x - radius} ${y - radius} l ${2 * radius} ${2 * radius} M ${x + radius} ${y - radius} l ${-2 * radius} ${2 * radius}`;
}

function routeChanges(before: Board, after: Board, beforeBoxes: PositionedBox[], afterBoxes: PositionedBox[], scale: number) {
  const oldRoutes = new Map(getArrowRoutes(before, beforeBoxes, scale).arrows.map(({ id, geometry }) => [id, geometry]));
  const newRoutes = new Map(getArrowRoutes(after, afterBoxes, scale).arrows.map(({ id, geometry }) => [id, geometry]));
  const oldBoxes = new Map(beforeBoxes.map(({ id, rect }) => [id, rect]));
  const newBoxes = new Map(afterBoxes.map(({ id, rect }) => [id, rect]));
  return [...new Set([...Object.keys(before.arrows), ...Object.keys(after.arrows)])].flatMap((id) => {
    const oldArrow = hasOwn(before.arrows, id) ? before.arrows[id] : undefined;
    const newArrow = hasOwn(after.arrows, id) ? after.arrows[id] : undefined;
    const oldGeometry = oldRoutes.get(id);
    const newGeometry = newRoutes.get(id);
    const oldPath = oldGeometry && arrowPath(oldGeometry);
    const newPath = newGeometry && arrowPath(newGeometry);
    const sameEndpoints = oldArrow?.from === newArrow?.from && oldArrow?.to === newArrow?.to;
    if (sameEndpoints && oldArrow?.color === newArrow?.color && oldPath === newPath) return [];

    return [{
      id,
      oldPath: !newArrow ? oldPath : undefined,
      newPath,
      color: newArrow?.color,
      removedAt: !newArrow && oldArrow && (oldGeometry?.end ?? atBoxEdge(oldBoxes.get(oldArrow.to)!)),
      blockedAt: newArrow && !newPath ? [newArrow.from, newArrow.to].map((end) => atBoxEdge(newBoxes.get(end)!)) : [],
    }];
  });
}

export const DraftOverlay = forwardRef<DraftOverlayHandle, DraftOverlayProps>(function DraftOverlay(
  { draft, live, camera, onAffected, layoutMode, maxTextWidth, visible }, ref,
) {
  const mirror = useRef<HTMLDivElement>(null);
  const drawing = useRef<SVGGElement>(null);
  const beforeCache = useRef<BoxLayoutCache>(new Map());
  const afterCache = useRef<BoxLayoutCache>(new Map());
  const comparison = useMemo(() => {
    const merged = mergeDraft(draft.base, draft.candidate, live);
    // If changes conflict, keep showing the original proposal for revision or discard.
    return merged.ok ? { before: live, after: merged.board } : { before: draft.base, after: draft.candidate };
  }, [draft, live]);
  const [measured, setMeasured] = useState<{
    comparison: typeof comparison;
    layoutMode: TreeLayoutMode;
    before: PositionedBox[];
    after: PositionedBox[];
  } | null>(null);

  useLayoutEffect(() => {
    const element = mirror.current;
    if (!element) return;
    const { before, after } = comparison;
    setMeasured({
      comparison,
      layoutMode,
      before: positionBoxes(before, measureBoxes(before, element, beforeCache.current, maxTextWidth), layoutMode),
      after: positionBoxes(after, measureBoxes(after, element, afterCache.current, maxTextWidth), layoutMode),
    });
  }, [comparison, layoutMode, maxTextWidth]);

  const { before, after } = comparison;
  const layouts = measured?.comparison === comparison && measured.layoutMode === layoutMode ? measured : null;
  const boxes = useMemo(() => {
    if (!layouts) return [];
    const oldBoxes = new Map(layouts.before.map((item) => [item.id, item]));
    const newBoxes = new Map(layouts.after.map((item) => [item.id, item]));
    const oldMembership = treeMembership(before);
    const newMembership = treeMembership(after);
    return [...new Set([...oldBoxes.keys(), ...newBoxes.keys()])].flatMap((id) => {
      const oldBox = oldBoxes.get(id);
      const newBox = newBoxes.get(id);

      if (oldBox && newBox && sameRect(oldBox.rect, newBox.rect) && !changedLabel(oldBox, newBox)
          && oldMembership.get(id) === newMembership.get(id)) return [];
      return [{ id, removed: !newBox, oldBox: !newBox ? oldBox : undefined, newBox }];
    });
  }, [before, after, layouts]);
  const arrows = useMemo(() => layouts ? routeChanges(before, after, layouts.before, layouts.after, camera.scale) : [],
    [before, after, layouts, camera.scale]);

  useLayoutEffect(() => {
    if (layouts) onAffected({draftId:draft.id, boxes:new Set(boxes.map(b=>b.id)), arrows:new Set(arrows.map(a=>a.id))});
  }, [layouts, boxes, arrows, draft.id, onAffected]);

  useImperativeHandle(ref, () => ({
    bounds() {
      if (!drawing.current || (!boxes.length && !arrows.length)) return;
      const { x, y, width, height } = drawing.current.getBBox();
      let left = x, top = y, right = x + width, bottom = y + height;
      if (layouts) {
        // Include the labels a changed connector joins, even when those labels
        // have no draft mark of their own.
        for (const [graph, items] of [[before, layouts.before], [after, layouts.after]] as const) {
          const ends = new Set<string>();
          for (const { id } of arrows) {
            if (!hasOwn(graph.arrows, id)) continue;
            ends.add(graph.arrows[id].from);
            ends.add(graph.arrows[id].to);
          }
          for (const { id, rect } of items) {
            if (!ends.has(id)) continue;
            left = Math.min(left, rect.x);
            top = Math.min(top, rect.y);
            right = Math.max(right, rect.x + rect.w);
            bottom = Math.max(bottom, rect.y + rect.h);
          }
        }
      }
      return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
    },
  }), [boxes, arrows, layouts, before, after]);

  return (
    <div className="wb-draft-overlay" aria-hidden="true" style={{ visibility: visible ? undefined : 'hidden', '--draft-ink':draft.color ?? 'var(--wb-selection)' } as React.CSSProperties}>
      <div ref={mirror} className="wb-text wb-measure" />
      <svg className="wb-draft-geometry">
        <g ref={drawing} transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>
          {arrows.map(({ id, oldPath, newPath, color, removedAt, blockedAt }) => (
            <g key={id} data-draft-arrow-id={id}>
              {oldPath && <path className="wb-draft-connector is-removed" d={oldPath}
                style={{ strokeWidth: Math.min(1.5, arrowStrokeWidth(camera.scale) * camera.scale) }} />}
              {newPath && <path className="wb-draft-connector" data-board-color={color}
                strokeWidth={Math.min(2, arrowStrokeWidth(camera.scale) * camera.scale)} d={newPath} />}
              {removedAt && <path className="wb-draft-mark is-removed" d={crossPath(removedAt, 5 / camera.scale)} />}
              {blockedAt.length > 0 && (
                <g className="wb-draft-blocked">
                  <title>Draft connector is obstructed</title>
                  {blockedAt.map((point, index) => (
                    <circle className="wb-draft-mark" key={index} cx={point.x} cy={point.y} r={4 / camera.scale} />
                  ))}
                </g>
              )}
            </g>
          ))}
          {boxes.map(({ id, oldBox, newBox, removed }) => (
            <g key={id} data-draft-box-outline={id}>
              {oldBox && <>
                <rect className="wb-draft-outline is-removed" x={oldBox.rect.x} y={oldBox.rect.y}
                  width={oldBox.rect.w} height={oldBox.rect.h} rx={3 / camera.scale} />
                {removed && <path className="wb-draft-mark is-removed"
                  d={`M ${oldBox.rect.x} ${oldBox.rect.y + oldBox.rect.h / 2} h ${oldBox.rect.w}`} />}
              </>}
              {newBox && <rect className="wb-draft-outline" x={newBox.rect.x} y={newBox.rect.y}
                width={newBox.rect.w} height={newBox.rect.h} rx={3 / camera.scale} />}
            </g>
          ))}
        </g>
      </svg>
      <div className="wb-world wb-draft-labels"
        style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})` }}>
        {boxes.map(({ id, newBox }) => newBox && (
          <div key={id} className={`wb-text wb-label wb-draft-box${newBox.box.width === undefined && maxTextWidth == null ? '' : ' wb-text-fixed'}`}
            data-draft-box-id={id} data-board-color={newBox.box.color} data-board-font={newBox.box.font}
            style={{ left: newBox.rect.x, top: newBox.rect.y, minWidth: Math.min(16, newBox.rect.w), width: newBox.rect.w, height: newBox.rect.h }}>
            <RichLabel box={newBox.box} />
          </div>
        ))}
      </div>
    </div>
  );
});
