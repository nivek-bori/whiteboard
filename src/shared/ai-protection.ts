import { createArrowRouter, type ArrowEndpoint } from './arrow-routing';
import { emptyBoard, hasOwn, type Board, type Box } from './board';
import { estimateBoardLayout } from './estimated-bounds';
import { arrowStrokeWidth, type Rect } from './geometry';
import { appendRun, sameFormats, type FormatRun } from './inline-format';
import { ownerBox, sameStructure as sameValue } from './subboard';

type AiProtectionOptions = {
  measuredBounds?: {
    before: ReadonlyMap<string, Rect>;
    after: ReadonlyMap<string, Rect>;
    scale: number;
  };
};

const layoutFields = ['x', 'y', 'text', 'width', 'font', 'image'] as const;
const noSubboard = emptyBoard();

function metricFormats(formats: Box['formats']): FormatRun[] {
  const runs: FormatRun[] = [];
  for (const { start, end, bold, italic } of formats ?? []) {
    appendRun(runs, start, end, { bold, italic });
  }
  return runs;
}

function sameGeometry(before: Box, after: Box | undefined) {
  return after !== undefined && layoutFields.every(field => sameValue(before[field], after[field])) &&
    (sameFormats(before.formats, after.formats) ||
      sameFormats(metricFormats(before.formats), metricFormats(after.formats)));
}

function sameBox(before: Box, after: Box | undefined) {
  if (!after) return false;
  const { subboard: _before, ...previous } = before;
  const { subboard: _after, ...next } = after;
  return sameValue(previous, next);
}

export class AiProtectionError extends Error {
  constructor(id: string, path: readonly string[] = []) {
    const location = path.length ? ` in subboard “${path.join(' / ')}”` : '';
    super(`AI cannot modify protected object “${id}”${location} or change its connections or layout. Use Allow AI on that object first.`);
  }
}

export function setAiProtection(board: Board, ids: readonly string[], protectedValue: boolean): Board {
  let boxes = board.boxes;
  let arrows = board.arrows;
  for (const id of ids) {
    if (hasOwn(boxes, id) && Boolean(boxes[id].aiProtected) !== protectedValue) {
      if (boxes === board.boxes) boxes = Object.assign(Object.create(null), boxes);
      boxes[id] = { ...boxes[id] };
      if (protectedValue) boxes[id].aiProtected = true;
      else delete boxes[id].aiProtected;
    } else if (hasOwn(arrows, id) && Boolean(arrows[id].aiProtected) !== protectedValue) {
      if (arrows === board.arrows) arrows = Object.assign(Object.create(null), arrows);
      arrows[id] = { ...arrows[id] };
      if (protectedValue) arrows[id].aiProtected = true;
      else delete arrows[id].aiProtected;
    }
  }
  return boxes === board.boxes && arrows === board.arrows ? board : { ...board, boxes, arrows };
}

export function selectionAiProtected(board: Board, ids: readonly string[]): boolean {
  return ids.length > 0 && ids.every(id => Boolean(
    hasOwn(board.boxes, id) ? board.boxes[id].aiProtected : hasOwn(board.arrows, id) && board.arrows[id].aiProtected,
  ));
}

function arrowScene(
  bounds: ReadonlyMap<string, Rect>, scale: number,
  denied: (id: string) => never,
) {
  const endpoints = new Map<string, ArrowEndpoint>();
  for (const [id, rect] of bounds) endpoints.set(id, { id, rect });
  const router = createArrowRouter([...endpoints.values()], {
    strokeRadius: (arrowStrokeWidth(scale) + 3) / 2,
    minimumArm: 3 / scale,
    cornerInset: 6 / scale,
  });
  return (id: string, from: string, to: string) => {
    const source = endpoints.get(from);
    const target = endpoints.get(to);
    if (!source || !target) denied(id);
    return router.bound(source, target);
  };
}

export function assertAiEditAllowed(before: Board, after: Board, options: AiProtectionOptions = {}): void {
  assertBoardEditAllowed(before, after, options, []);
}

function assertBoardEditAllowed(before: Board, after: Board, options: AiProtectionOptions, path: string[]): void {
  const denied = (id: string): never => { throw new AiProtectionError(id, path); };
  const protectedNodes = new Set<string>();
  const protectedArrows = new Set<string>();
  const stableGeometry = new Set<string>();
  for (const kind of ['boxes', 'arrows'] as const) {
    for (const id of new Set([...Object.keys(before[kind]), ...Object.keys(after[kind])])) {
      const previous = hasOwn(before[kind], id) ? before[kind][id] : undefined;
      const next = hasOwn(after[kind], id) ? after[kind][id] : undefined;
      if (Boolean(previous?.aiProtected) !== Boolean(next?.aiProtected)) denied(id);
      if (previous?.aiProtected && (kind === 'boxes'
        ? !sameBox(previous as Box, next as Box | undefined) : !sameValue(previous, next))) denied(id);
      if (!previous?.aiProtected) continue;
      if (kind === 'boxes') {
        protectedNodes.add(id);
        stableGeometry.add(id);
      } else {
        protectedArrows.add(id);
        stableGeometry.add(before.arrows[id].from);
        stableGeometry.add(before.arrows[id].to);
      }
    }
  }
  const owners = new Set([...Object.keys(before.boxes), ...Object.keys(after.boxes),
    ...Object.keys(before.detached ?? {}), ...Object.keys(after.detached ?? {})]);
  for (const id of owners) {
    const oldOwner = ownerBox(before, id);
    const newOwner = ownerBox(after, id);
    if ((before.detached && hasOwn(before.detached, id)) || (after.detached && hasOwn(after.detached, id))) {
      if (Boolean(oldOwner?.aiProtected) !== Boolean(newOwner?.aiProtected) ||
          (oldOwner?.aiProtected && !sameBox(oldOwner, newOwner))) denied(id);
    }
    const oldSubboard = oldOwner?.subboard;
    const newSubboard = newOwner?.subboard;
    if (oldSubboard !== newSubboard) {
      assertBoardEditAllowed(oldSubboard ?? noSubboard, newSubboard ?? noSubboard, {}, [...path, id]);
    }
  }
  if (!stableGeometry.size) return;
  for (const id of stableGeometry) {
    if (!sameGeometry(before.boxes[id], hasOwn(after.boxes, id) ? after.boxes[id] : undefined)) denied(id);
    const measured = options.measuredBounds;
    if (measured && (!measured.before.has(id) || !sameValue(measured.before.get(id), measured.after.get(id)))) denied(id);
  }
  for (const id of new Set([...Object.keys(before.arrows), ...Object.keys(after.arrows)])) {
    const previous = hasOwn(before.arrows, id) ? before.arrows[id] : undefined;
    const next = hasOwn(after.arrows, id) ? after.arrows[id] : undefined;
    const touchesProtectedNode = [previous, next].some(arrow => arrow &&
      (protectedNodes.has(arrow.from) || protectedNodes.has(arrow.to)));
    if (touchesProtectedNode && !sameValue(previous, next)) denied(id);
  }
  if (protectedArrows.size) {
    const { measuredBounds } = options;
    if (measuredBounds && (Object.keys(before.boxes).some(id => !measuredBounds.before.has(id)) ||
      Object.keys(after.boxes).some(id => !measuredBounds.after.has(id)))) {
      throw new Error('Cannot verify protected arrow routes without measuring every box on the board.');
    }
    const scale = measuredBounds?.scale ?? 1;
    const oldRoute = arrowScene(measuredBounds?.before ?? estimateBoardLayout(before).bounds, scale, denied);
    const newRoute = arrowScene(measuredBounds?.after ?? estimateBoardLayout(after).bounds, scale, denied);
    for (const id of protectedArrows) {
      const { from, to } = before.arrows[id];
      if (!sameValue(oldRoute(id, from, to), newRoute(id, from, to))) denied(id);
    }
  }
}
