import { hasOwn, treeMembership, validateBoard, type Board, type Box } from './board';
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
  if (updated.width === undefined) delete updated.width;
  if (updated.z === undefined) delete updated.z;

  const boxes = copyMap(board.boxes);
  boxes[id] = updated;
  const next = { ...board, boxes };
  validateBoard(next);
  if (
    updated.x === previous.x && updated.y === previous.y &&
    updated.text === previous.text && updated.width === previous.width &&
    updated.z === previous.z
  ) return board;
  // A left-handle resize can include x as well as width. The tree anchor stays at its original position.
  if (board.trees && !hasOwn(patch, 'width') && (updated.x !== previous.x || updated.y !== previous.y)
    && treeMembership(board).has(id)) {
    const moved = moveNodes(board, [id], updated.x - previous.x, updated.y - previous.y);
    if (updated.text === previous.text && updated.z === previous.z) return moved;

    const { x, y } = moved.boxes[id];
    const movedBoxes = moved === board ? boxes : moved.boxes;
    movedBoxes[id] = { ...updated, x, y };
    return { ...moved, boxes: movedBoxes };
  }
  return next;
}

export function canConnect(board: Board, from: string, to: string): boolean {
  return from !== to && hasOwn(board.boxes, from) && hasOwn(board.boxes, to)
    && !Object.values(board.arrows).some((arrow) => arrow.from === from && arrow.to === to)
    && canTreeConnect(board, from, to);
}

export function connect(board: Board, id: string, from: string, to: string): Board {
  if (hasOwn(board.boxes, id) || hasOwn(board.arrows, id) || (board.trees && hasOwn(board.trees, id))
    || !canConnect(board, from, to)) {
    return board;
  }

  const arrows = copyMap(board.arrows);
  arrows[id] = { from, to };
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
