import type { Point } from './geometry';
import { appendRun, marks, remapFormats, sameFormats, textSegments, type FormatRun, type Mark, type Marks } from './inline-format';
import { BOARD_COORDINATE_LIMIT, hasOwn, pruneLegacyTreeMembers, validateBoard, type Board, type Box } from './board';
import { preflightTopology } from './board-topology';
import { defaultColor, defaultFont, type BoardColor, type BoardStyle } from './board-style';
import { hasSubboard, sameBoard, sameStructure } from './subboard';

function copyMap<T>(records: Record<string, T>): Record<string, T> {
  return Object.assign(Object.create(null), records);
}

export function orderedBoxes(board: Board): [string, Box][] {
  return Object.entries(board.boxes).sort(([idA, a], [idB, b]) => {
    const layerDifference = (a.z ?? 0) - (b.z ?? 0);
    return layerDifference || (idA < idB ? -1 : idA > idB ? 1 : 0);
  });
}

export function addBox(board: Board, id: string, box: Box): Board {
  if (hasEntity(board, id)) {
    return board;
  }

  const boxes = copyMap(board.boxes);
  let topLayer = 0;
  for (const existing of Object.values(boxes)) {
    topLayer = Math.max(topLayer, existing.z ?? 0);
  }
  const z = box.z === undefined ? Math.min(Number.MAX_SAFE_INTEGER, topLayer + 1) : box.z;
  boxes[id] = { ...box, z };
  const next = { ...board, boxes };
  validateBoard(next);
  return next;
}

export function updateBox(board: Board, id: string, patch: Partial<Box>): Board {
  if (!hasOwn(board.boxes, id)) return board;

  const previous = board.boxes[id];
  const updated = { ...previous, ...patch };
  if (!hasOwn(patch, 'formats') && updated.text !== previous.text) {
    updated.formats = remapFormats(previous.text, updated.text, previous.formats);
  }
  if (!updated.formats?.length) delete updated.formats;
  if (updated.width === undefined) delete updated.width;
  if (updated.z === undefined) delete updated.z;
  if (updated.color === undefined) delete updated.color;
  if (updated.font === undefined) delete updated.font;
  if (updated.aiProtected === undefined) delete updated.aiProtected;
  if (updated.image === undefined) delete updated.image;
  if (!hasSubboard(updated)) delete updated.subboard;

  const boxes = copyMap(board.boxes);
  boxes[id] = updated;
  const next = { ...board, boxes };
  validateBoard(next);
  const sameProperties = updated.text === previous.text && sameFormats(updated.formats, previous.formats) && updated.width === previous.width
    && updated.z === previous.z && updated.color === previous.color && updated.font === previous.font
    && updated.aiProtected === previous.aiProtected && sameStructure(updated.image, previous.image)
    && sameBoard(updated.subboard, previous.subboard);
  if (updated.x === previous.x && updated.y === previous.y && sameProperties) return board;
  return next;
}

export function styleSelection(board: Board, ids: readonly string[], { color, font }: BoardStyle): Board {
  let boxes: Board['boxes'] | undefined;
  let arrows: Board['arrows'] | undefined;
  for (const id of ids) {
    if (hasOwn(board.boxes, id)) {
      const box = (boxes ?? board.boxes)[id];
      if (box.image) continue;
      const changeColor = color !== undefined && color !== (box.color ?? defaultColor);
      const changeFont = font !== undefined && font !== (box.font ?? defaultFont);
      if (!changeColor && !changeFont) continue;
      boxes ??= copyMap(board.boxes);
      boxes[id] = { ...box, ...(changeColor ? { color } : {}), ...(changeFont ? { font } : {}) };
    } else if (color !== undefined && hasOwn(board.arrows, id)) {
      const arrow = (arrows ?? board.arrows)[id];
      if (color === (arrow.color ?? defaultColor)) continue;
      arrows ??= copyMap(board.arrows);
      arrows[id] = { ...arrow, color };
    }
  }
  if (!boxes && !arrows) return board;
  const next = { ...board, boxes: boxes ?? board.boxes, arrows: arrows ?? board.arrows };
  validateBoard(next);
  return next;
}

export function setTextWidths(board: Board, widths: ReadonlyMap<string, number | undefined>): Board {
  let boxes: Board['boxes'] | undefined;
  for (const [id, width] of widths) {
    if (!hasOwn(board.boxes, id) || board.boxes[id].image || board.boxes[id].width === width) continue;
    boxes ??= copyMap(board.boxes);
    const box = { ...board.boxes[id] };
    if (width === undefined) delete box.width;
    else box.width = width;
    boxes[id] = box;
  }
  if (!boxes) return board;
  const next = { ...board, boxes };
  validateBoard(next);
  return next;
}

function hasEntity(board: Board, id: string): boolean {
  return hasOwn(board.boxes, id) || hasOwn(board.arrows, id) || !!(board.trees && hasOwn(board.trees, id))
    || (board.schemaVersion === 2 && !!board.detached && hasOwn(board.detached, id));
}

function hasAvailableEndpoints(board: Board, from: string, to: string, except?: string): boolean {
  return from !== to && hasOwn(board.boxes, from) && hasOwn(board.boxes, to)
    && !Object.entries(board.arrows).some(([id, arrow]) => id !== except && arrow.from === from && arrow.to === to);
}

export function canConnect(board: Board, from: string, to: string): boolean {
  if (board.schemaVersion === 1) return hasAvailableEndpoints(board, from, to);
  let index = 0;
  while (hasEntity(board, `PreviewArrow${index}`)) index++;
  return preflightTopology(board, { kind: 'connect', id: `PreviewArrow${index}`, arrow: { from, to } }).ok;
}

export function connect(
  board: Board, id: string, from: string, to: string, color?: BoardColor,
): Board {
  const connection = color === undefined ? { from, to } : { from, to, color };
  if (board.schemaVersion === 2) {
    const result = preflightTopology(board, { kind: 'connect', id, arrow: connection });
    return result.ok ? result.board : board;
  }
  if (hasEntity(board, id) || !hasAvailableEndpoints(board, from, to)) return board;
  const arrows = copyMap(board.arrows);
  arrows[id] = connection;
  const next = { ...board, arrows };
  validateBoard(next);
  return next;
}

export function redirectArrow(
  board: Board, id: string, from: string, to: string,
): Board {
  if (board.schemaVersion === 2) {
    const result = preflightTopology(board, { kind: 'redirect', id, from, to });
    return result.ok ? result.board : board;
  }
  if (!hasOwn(board.arrows, id) || !hasAvailableEndpoints(board, from, to, id)) return board;
  const previous = board.arrows[id];
  if (previous.from === from && previous.to === to) return board;

  const connection = { ...previous, from, to };
  const arrows = copyMap(board.arrows);
  arrows[id] = connection;
  const next = { ...board, arrows };
  validateBoard(next);
  return next;
}

export function removeEntities(board: Board, ids: readonly string[]): Board {
  if (board.schemaVersion === 2) {
    const result = preflightTopology(board, { kind: 'remove', ids });
    return result.ok ? result.board : board;
  }
  const removed = new Set(ids.filter((id) => hasOwn(board.boxes, id) || hasOwn(board.arrows, id)));
  if (!removed.size) return board;

  let boxes = board.boxes;
  for (const id of removed) {
    if (!hasOwn(board.boxes, id)) continue;
    if (boxes === board.boxes) boxes = copyMap(boxes);
    delete boxes[id];
  }
  let arrows = board.arrows;
  for (const [id, { from, to }] of Object.entries(board.arrows)) {
    if (!removed.has(id) && !removed.has(from) && !removed.has(to)) continue;
    if (arrows === board.arrows) arrows = copyMap(arrows);
    delete arrows[id];
  }
  const next = pruneLegacyTreeMembers({ ...board, boxes, arrows });
  validateBoard(next);
  return next;
}

export function removeEntity(board: Board, id: string): Board {
  return removeEntities(board, [id]);
}

export function toggleBoxesMark(board: Board, ids: readonly string[], mark: Mark): Board {
  const targets = [...new Set(ids)].filter(id => hasOwn(board.boxes, id) && !board.boxes[id].image && board.boxes[id].text !== '');
  if (!targets.length) return board;

  const segments = (box: Box) => textSegments(box.text, box.formats);
  const apply = !targets.every(id => segments(board.boxes[id]).every(({ style }) => style?.[mark]));
  let boxes: Board['boxes'] | undefined;
  for (const id of targets) {
    const box = board.boxes[id];
    const formats: FormatRun[] = [];
    for (const { start, text, style } of segments(box)) {
      const flags: Marks = {};
      for (const key of marks) if (style?.[key]) flags[key] = true;
      if (apply) flags[mark] = true;
      else delete flags[mark];
      appendRun(formats, start, start + text.length, flags);
    }
    if (sameFormats(formats, box.formats)) continue;
    boxes ??= copyMap(board.boxes);
    const updated: Box = { ...box, formats };
    if (!formats.length) delete updated.formats;
    boxes[id] = updated;
  }
  if (!boxes) return board;
  const next = { ...board, boxes };
  validateBoard(next);
  return next;
}

export function moveNodes(board: Board, ids: readonly string[], dx: number, dy: number): Board {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return board;
  const selected = new Set(ids.filter((id) => hasOwn(board.boxes, id)));
  if (!selected.size) return board;

  let minDx = -Infinity;
  let minDy = -Infinity;
  let maxDx = Infinity;
  let maxDy = Infinity;
  function include({ x, y }: Point) {
    minDx = Math.max(minDx, -BOARD_COORDINATE_LIMIT - x);
    maxDx = Math.min(maxDx, BOARD_COORDINATE_LIMIT - x);
    minDy = Math.max(minDy, -BOARD_COORDINATE_LIMIT - y);
    maxDy = Math.min(maxDy, BOARD_COORDINATE_LIMIT - y);
  }
  for (const id of selected) include(board.boxes[id]);
  const xDelta = Math.max(minDx, Math.min(maxDx, dx));
  const yDelta = Math.max(minDy, Math.min(maxDy, dy));
  if (xDelta === 0 && yDelta === 0) return board;

  const clampCoordinate = (value: number) => Math.max(-BOARD_COORDINATE_LIMIT, Math.min(BOARD_COORDINATE_LIMIT, value));
  function translated({ x, y }: Point): Point {
    return { x: clampCoordinate(x + xDelta), y: clampCoordinate(y + yDelta) };
  }
  const boxes = copyMap(board.boxes);
  for (const id of selected) boxes[id] = { ...boxes[id], ...translated(boxes[id]) };
  return { ...board, boxes };
}
