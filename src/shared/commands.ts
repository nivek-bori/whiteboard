import { remapFormats, sameFormats } from './inline-format';
import { hasOwn, treeMembership, validateBoard, type Board, type Box } from './board';
import { defaultColor, defaultFont, type BoardColor, type BoardStyle } from './board-style';
import { canTreeConnect, moveNodes, ungroupNodes } from './trees';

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
  if (hasOwn(board.boxes, id) || hasOwn(board.arrows, id) || (board.trees && hasOwn(board.trees, id))) {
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

  const boxes = copyMap(board.boxes);
  boxes[id] = updated;
  const next = { ...board, boxes };
  validateBoard(next);
  const sameProperties = updated.text === previous.text && sameFormats(updated.formats, previous.formats) && updated.width === previous.width
    && updated.z === previous.z && updated.color === previous.color && updated.font === previous.font;
  if (updated.x === previous.x && updated.y === previous.y && sameProperties) return board;
  // A left-handle resize can include x as well as width. The tree anchor stays at its original position.
  if (board.trees && !hasOwn(patch, 'width') && (updated.x !== previous.x || updated.y !== previous.y)
    && treeMembership(board).has(id)) {
    const moved = moveNodes(board, [id], updated.x - previous.x, updated.y - previous.y);
    if (sameProperties) return moved;

    const { x, y } = moved.boxes[id];
    const movedBoxes = moved === board ? boxes : moved.boxes;
    movedBoxes[id] = { ...updated, x, y };
    return { ...moved, boxes: movedBoxes };
  }
  return next;
}

export function styleSelection(board: Board, ids: readonly string[], { color, font }: BoardStyle): Board {
  let boxes: Board['boxes'] | undefined;
  let arrows: Board['arrows'] | undefined;
  for (const id of ids) {
    if (hasOwn(board.boxes, id)) {
      const box = (boxes ?? board.boxes)[id];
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
    if (!hasOwn(board.boxes, id) || board.boxes[id].width === width) continue;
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

export function canConnect(board: Board, from: string, to: string): boolean {
  return from !== to && hasOwn(board.boxes, from) && hasOwn(board.boxes, to)
    && !Object.values(board.arrows).some((arrow) => arrow.from === from && arrow.to === to)
    && canTreeConnect(board, from, to);
}

export function connect(board: Board, id: string, from: string, to: string, color?: BoardColor): Board {
  if (hasOwn(board.boxes, id) || hasOwn(board.arrows, id) || (board.trees && hasOwn(board.trees, id))
    || !canConnect(board, from, to)) {
    return board;
  }

  const arrows = copyMap(board.arrows);
  arrows[id] = color === undefined ? { from, to } : { from, to, color };
  const next = { ...board, arrows };
  validateBoard(next);
  return next;
}

export function removeEntity(board: Board, id: string): Board {
  const isBox = hasOwn(board.boxes, id);
  if (!isBox && !hasOwn(board.arrows, id)) return board;

  const arrows = copyMap(board.arrows);
  let boxes = board.boxes;
  if (isBox) {
    boxes = copyMap(board.boxes);
    delete boxes[id];
    for (const [arrowId, { from, to }] of Object.entries(arrows)) {
      if (from === id || to === id) delete arrows[arrowId];
    }
  } else {
    delete arrows[id];
  }
  const detached = isBox && board.trees ? ungroupNodes(board, [id], new Map()) : board;
  const next = { ...detached, boxes, arrows };
  validateBoard(next);
  return next;
}
