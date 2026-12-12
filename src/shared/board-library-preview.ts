import type { TreeLayoutMode } from './tree-layout-mode';
import { treeMembership, type Board } from './board';
import { estimateBoardLayout, estimatedCharacterWidth } from './estimated-bounds';
import { orderedBoxes } from './commands';
import { clipArrow, TREE_ARROW_CLEARANCE } from './geometry';

import { previewSize, type BoardMiniature, type PreviewBox } from './board-library';

export function makeBoardMiniature(board: Board, mode?: TreeLayoutMode): BoardMiniature {
  const ordered = orderedBoxes(board);
  if (ordered.length === 0) return { boxes: [], arrows: [] };

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const boxes: PreviewBox[] = [];
  const { bounds } = estimateBoardLayout(board, mode);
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
      const wrap = box.width === undefined ? 96 : Math.max(1, Math.floor(box.width / estimatedCharacterWidth(box.font)));
      for (const line of box.text.replace(/\r\n?/g, '\n').split('\n', 4)) {
        const characters = Array.from(line.slice(0, 384));
        for (let i = 0; i < Math.max(characters.length, 1) && lines.length < 4; i += wrap) {
          lines.push(characters.slice(i, i + Math.min(wrap, 96)).join(''));
        }
        if (lines.length === 4) break;
      }
      boxes.push({
        ...rect, id, label: [...label.slice(0, 64)].slice(0, 24).join(''), lines, fontSize: 24,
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
  const positioned = boxes.map(({ x, y, w, h, ...box }) => ({
    ...box,
    ...(membership.has(box.id) ? { labelPadding: 4 * scale } : {}),
    fontSize: box.fontSize * scale,
    x: (x - left) * scale + offsetX,
    y: (y - top) * scale + offsetY,
    w: w * scale,
    h: h * scale,
  }));

  const byId = new Map(positioned.map((box) => [box.id, box]));
  const clearance = TREE_ARROW_CLEARANCE * scale;
  const arrows: BoardMiniature['arrows'] = [];
  for (const [id, { from, to, color }] of Object.entries(board.arrows)) {
    if (arrows.length >= 120) break;
    const start = byId.get(from);
    const end = byId.get(to);
    if (!start || !end) continue;
    const arrow = clipArrow(start, end, {
      startClearance: membership.has(from) ? clearance : 0,
      endClearance: membership.has(to) ? clearance : 0,
    });
    if (arrow) arrows.push({ id, ...arrow, ...(color === undefined ? {} : { color }) });
  }

  return { boxes: positioned, arrows };
}
