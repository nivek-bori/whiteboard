import type { FormatRun } from './inline-format';
import type { TreeLayoutMode } from './tree-layout-mode';
import { treeMembership, type Board } from './board';
import { estimateBoardLayout, estimatedCharacterWidth } from './estimated-bounds';
import { orderedBoxes } from './commands';
import { createArrowRouter } from './arrow-routing';
import { ARROW_OBSTACLE_PADDING, TREE_ARROW_CLEARANCE, type Rect } from './geometry';

import { previewArrowStrokeWidth, previewSize, type BoardMiniature, type PreviewBox } from './board-library';

export function makeBoardMiniature(
  board: Board, mode?: TreeLayoutMode, measuredBounds?: ReadonlyMap<string, Rect>, maxTextWidth?: number | null,
): BoardMiniature {
  const ordered = orderedBoxes(board);
  if (ordered.length === 0) return { boxes: [], arrows: [] };

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const boxes: PreviewBox[] = [];
  const bounds = measuredBounds?.size === ordered.length && ordered.every(([id]) => measuredBounds.has(id))
    ? measuredBounds : estimateBoardLayout(board, mode, maxTextWidth).bounds;
  const sampleCount = Math.min(ordered.length, 80);
  const sampleInterval = (ordered.length - 1) / Math.max(1, sampleCount - 1);

  for (const [index, [id, box]] of ordered.entries()) {
    const rect = bounds.get(id)!;
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
    if (index === Math.round(boxes.length * sampleInterval)) {
      const label = box.text.trim().split(/\r\n?|\n/, 1)[0];
      const lines: string[] = [];
      const lineFormats: FormatRun[][] = [];
      const limit = box.width ?? maxTextWidth;
      const wrap = limit == null ? 96 : Math.max(1, Math.floor(limit / estimatedCharacterWidth(box.font)));
      for (const match of box.text.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)) {
        const characters = Array.from(match[1].slice(0, 384));
        let offset = match.index;
        for (let i = 0; i < Math.max(characters.length, 1) && lines.length < 4; i += wrap) {
          const line = characters.slice(i, i + Math.min(wrap, 96)).join('');
          lines.push(line);
          if (box.formats?.length) {
            lineFormats.push(box.formats.flatMap(run => {
              const start = Math.max(0, run.start - offset);
              const end = Math.min(line.length, run.end - offset);
              return start < end ? [{ ...run, start, end }] : [];
            }));
          }
          offset += characters.slice(i, i + wrap).join('').length;
        }
        if (lines.length === 4 || match[0] === match[1]) break;
      }
      boxes.push({
        ...rect, id, label: [...label.slice(0, 64)].slice(0, 24).join(''), lines, fontSize: 24,
        ...(lineFormats.length && { lineFormats }),
        ...(box.color === undefined ? {} : { color: box.color }),
        ...(box.font === undefined ? {} : { font: box.font }),
      });
    }
  }

  const margin = 14;
  const width = right - left;
  const height = bottom - top;
  const scale = Math.min(1.25, (previewSize.width - 2 * margin) / width, (previewSize.height - 2 * margin) / height);
  const offsetX = (previewSize.width - width * scale) / 2;
  const offsetY = (previewSize.height - height * scale) / 2;
  const membership = treeMembership(board);
  const transform = ({ x, y, w, h }: Rect): Rect => ({
    x: (x - left) * scale + offsetX,
    y: (y - top) * scale + offsetY,
    w: w * scale,
    h: h * scale,
  });
  const positioned = boxes.map((box) => ({
    ...box,
    ...transform(box),
    ...(membership.has(box.id) ? { labelPadding: ARROW_OBSTACLE_PADDING * scale } : {}),
    fontSize: box.fontSize * scale,
  }));

  const sampled = new Set(positioned.map(({ id }) => id));
  const endpoints = ordered.map(([id]) => ({ id, rect: transform(bounds.get(id)!) }));
  const byId = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint]));
  const router = createArrowRouter(endpoints, membership, {
    clearance: TREE_ARROW_CLEARANCE * scale,
    obstaclePadding: ARROW_OBSTACLE_PADDING * scale,
    standardArm: Math.max(2.5, 10.5 * scale),
    strokeRadius: previewArrowStrokeWidth / 2,
  });
  const arrows: BoardMiniature['arrows'] = [];
  for (const [id, { from, to, color }] of Object.entries(board.arrows)) {
    if (arrows.length >= 120) break;
    if (!sampled.has(from) || !sampled.has(to)) continue;
    const arrow = router.bound(byId.get(from)!, byId.get(to)!);
    if (arrow) arrows.push({ id, ...arrow, ...(color === undefined ? {} : { color }) });
  }

  return { boxes: positioned, arrows };
}
