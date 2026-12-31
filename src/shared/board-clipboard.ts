import { parseTree, type ParseError } from 'jsonc-parser';
import boardSchema from '../../schema/whiteboard-v1.schema.json';
import { emptyBoard, hasOwn, parseBoard, serializeBoard, validateBoard, type ActiveComponent, type Board, type Box, type Tree } from './board';
import { migrateLegacyBoard, normalizeActiveTopology } from './board-topology';
import { INITIAL_IMAGE_SIDE, MIN_IMAGE_WIDTH, type AddedImage, type BoardImage } from './board-image';
import { addBox, orderedBoxes } from './commands';
import type { Point, Rect } from './geometry';
import { appendRun, marks, splitsSurrogate, type FormatRun, type Marks } from './inline-format';
import { convertMarkdown, type FormattedText } from './markdown-paste';
import { normalizeListMarkers } from './list-editing';
import { substituteEmDashes } from './text-substitution';

export const boardClipboardChannels = {
  read: 'board-clipboard:read',
  write: 'board-clipboard:write',
} as const;

export type BoardClipboardRead =
  | { kind: 'fragment'; board: Board }
  | { kind: 'text'; text: string }
  | { kind: 'images'; images: AddedImage[]; skipped: number }
  | { kind: 'empty' };

export interface BoardClipboardBridge {
  read(): Promise<BoardClipboardRead>;
  write(fragment: Board | null, text: string, pngId?: string): Promise<boolean>;
}

declare global {
  interface Window {
    boardClipboard: BoardClipboardBridge;
  }
}

const fragmentFormat = 'whiteboard-fragment';
const fragmentVersion = 1;
export const richClipboardType = 'application/x-whiteboard-rich+json';
const { minimum, maximum } = boardSchema.$defs.coordinate;
const maxTextLength = boardSchema.$defs.box.properties.text.maxLength;
const maxClipboardBytes = 2 * 1024 * 1024;
const emptyClipboard = { kind: 'empty' } as const;

export function encodeFragment(board: Board): string {
  const payload = serializeBoard(board).trimEnd().replace(/\n/g, '\n  ');
  return `{\n  "format": "${fragmentFormat}",\n  "version": ${fragmentVersion},\n  "board": ${payload}\n}\n`;
}

export function isClipboardSizeAllowed(byteLength: number): boolean {
  return byteLength > 0 && byteLength <= maxClipboardBytes;
}

export function readClipboardText(text: string, nativeFragment = false): BoardClipboardRead {
  const input = text.trimStart();
  if (input.startsWith('{')) {
    // A damaged fragment can have a recognizable marker even when its JSON cannot be parsed.
    let branded = /^\{\s*"format"\s*:\s*"whiteboard-fragment(?:["\s,}]|$)/.test(input);
    try {
      const errors: ParseError[] = [];
      const root = parseTree(text, errors, { allowTrailingComma: false, disallowComments: true });
      if (root?.type === 'object') {
        const fields = new Map(root.children?.map(({ children }) => [children![0].value, children![1]]));
        branded ||= !!root.children?.some(({ children }) =>
          children?.[0]?.value === 'format' && children?.[1]?.value === fragmentFormat);
        if (branded || nativeFragment) {
          const payload = fields.get('board');
          if (errors.length || root.children?.length !== 3 || fields.size !== 3 ||
            fields.get('format')?.value !== fragmentFormat || fields.get('version')?.value !== fragmentVersion ||
            payload?.type !== 'object') return emptyClipboard;
          const board = parseBoard(text.slice(payload.offset, payload.offset + payload.length));
          return Object.keys(board.boxes).length ? { kind: 'fragment', board } : emptyClipboard;
        }
      }
    } catch { /* Preserve ordinary text, including snippets of invalid JSON. */ }
    if (branded) return emptyClipboard;
  }
  if (nativeFragment || !isPasteableText(text)) return emptyClipboard;
  return { kind: 'text', text };
}

function isPasteableText(text: string): boolean {
  if (!/\S/.test(text)) return false;
  if (text.length <= maxTextLength) return true;
  let length = 0;
  for (const _ of text) {
    length += 1;
    if (length > maxTextLength) return false;
  }
  return true;
}

export function copyFragment(
  board: Board, ids: readonly string[], bounds: ReadonlyMap<string, Rect>,
): Board | null {
  const boxIds = new Set<string>();
  for (const id of ids) {
    if (hasOwn(board.boxes, id)) boxIds.add(id);
    if (hasOwn(board.arrows, id)) {
      const { from, to } = board.arrows[id];
      boxIds.add(from);
      boxIds.add(to);
    }
  }
  if (boxIds.size === 0) return null;

  let fragment = emptyBoard(board.schemaVersion);
  for (const id of boxIds) {
    const box = board.boxes[id];
    const { x, y } = bounds.get(id) ?? box;
    fragment.boxes[id] = { ...box, x, y };
  }

  for (const [id, arrow] of Object.entries(board.arrows)) {
    if (boxIds.has(arrow.from) && boxIds.has(arrow.to)) fragment.arrows[id] = { ...arrow };
  }

  if (board.schemaVersion === 1 && fragment.schemaVersion === 1) {
    for (const [id, tree] of Object.entries(board.trees ?? {})) {
      if (!tree.members.every((member) => boxIds.has(member))) continue;
      const trees = fragment.trees ??= Object.create(null);
      const offsets = tree.offsets === undefined ? undefined : Object.fromEntries(
        Object.entries(tree.offsets).map(([member, offset]) => [member, { ...offset }]),
      );
      trees[id] = { ...tree, members: [...tree.members], ...(offsets !== undefined ? { offsets } : {}) };
    }
  }
  const points = Object.values(fragment.boxes);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { x, y } of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (maxX - minX > maximum - minimum || maxY - minY > maximum - minimum) {
    throw new Error('This selection exceeds the board coordinate range. Copy a smaller region.');
  }
  const dx = clampCoordinate(0, minimum - minX, maximum - maxX);
  const dy = clampCoordinate(0, minimum - minY, maximum - maxY);
  if (dx || dy) {
    for (const point of points) {
      point.x = clampCoordinate(point.x + dx);
      point.y = clampCoordinate(point.y + dy);
    }
  }
  if (board.schemaVersion === 2 && fragment.schemaVersion === 2) {
    const normalized = normalizeActiveTopology({ ...fragment, trees: board.trees });
    if (!normalized.ok) throw new Error(normalized.message);
    fragment = normalized.board;
  }
  return fragment;
}

export function plainCopyText(
  board: Board, ids: readonly string[], bounds: ReadonlyMap<string, Rect>,
): string {
  const entries = [...new Set(ids)].filter((id) => hasOwn(board.boxes, id)).map((id) => {
    const box = board.boxes[id];
    return { id, text: box.text, rect: bounds.get(id) ?? { x: box.x, y: box.y, w: 0, h: 0 } };
  }).sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || a.id.localeCompare(b.id));

  const rows: typeof entries[] = [];
  for (const entry of entries) {
    const row = rows.at(-1);
    const first = row?.[0];
    const rowThreshold = first ? Math.min(first.rect.h, entry.rect.h) / 2 : 0;
    if (row && first && entry.rect.y - first.rect.y <= rowThreshold) row.push(entry);
    else rows.push([entry]);
  }

  return rows.flatMap((row) => row.sort((a, b) =>
    a.rect.x - b.rect.x || a.rect.y - b.rect.y || a.id.localeCompare(b.id),
  ).map(({ text }) => text)).join('\n');
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

function remapNewlineFormats(text: string, normalized: string, formats: FormatRun[]): FormatRun[] {
  if (text.length === normalized.length || !formats.length) return formats;
  const pairs = text.matchAll(/\r\n/g);
  let pair = pairs.next();
  let removed = 0;
  function offset(index: number): number {
    while (!pair.done && pair.value.index + 1 < index) {
      removed++;
      pair = pairs.next();
    }
    return index - removed;
  }
  const mapped: FormatRun[] = [];
  for (const run of formats) appendRun(mapped, offset(run.start), offset(run.end), run);
  return mapped;
}

export function encodeRichSelection(
  contents: FormattedText, range: { start: number; end: number },
): { text: string; rich?: string } | null {
  const { start, end } = range;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > contents.text.length) return null;
  const text = contents.text.slice(start, end);
  const formats: FormatRun[] = [];
  for (const run of contents.formats ?? []) {
    appendRun(formats, Math.max(run.start, start) - start, Math.min(run.end, end) - start, run);
  }
  const normalized = normalizeNewlines(text);
  const mapped = remapNewlineFormats(text, normalized, formats);
  return mapped.length ? { text: normalized, rich: JSON.stringify({ text: normalized, formats: mapped }) } : { text: normalized };
}

export function decodeRichClipboard(payload: string, source: string): FormattedText | null {
  if (!isClipboardSizeAllowed(payload.length)) return null;
  try {
    const value: unknown = JSON.parse(payload);
    if (typeof value !== 'object' || value === null) return null;
    const { text, formats } = value as { text?: unknown; formats?: unknown };
    if (typeof text !== 'string' || text === '' || !Array.isArray(formats)) return null;
    const normalized = normalizeNewlines(text);
    if (normalized !== normalizeNewlines(source)) return null;
    const runs: FormatRun[] = [];
    let covered = 0;
    for (const run of formats as unknown[]) {
      if (typeof run !== 'object' || run === null) return null;
      const { start, end } = run as FormatRun;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < covered || start >= end || end > text.length ||
        splitsSurrogate(text, start) || splitsSurrogate(text, end)) return null;
      const flags: Marks = {};
      for (const mark of marks) if ((run as Marks)[mark] === true) flags[mark] = true;
      appendRun(runs, start, end, flags);
      covered = end;
    }
    if (!runs.length) return null;
    return { text: normalized, formats: remapNewlineFormats(text, normalized, runs) };
  } catch {
    return null;
  }
}

type PasteResult = { board: Board; ids: string[] };

function allocateId(prefix: string, used: Set<string>): string {
  let id: string;
  do { id = prefix + crypto.randomUUID(); } while (used.has(id));
  used.add(id);
  return id;
}

function usedIds(board: Board): Set<string> {
  return new Set([
    ...Object.keys(board.boxes), ...Object.keys(board.arrows), ...Object.keys(board.trees ?? {}),
    ...(board.schemaVersion === 2 ? Object.keys(board.detached ?? {}) : []),
  ]);
}

function reserveBoardIds(board: Board, used: Set<string>) {
  for (const id of usedIds(board)) used.add(id);
  for (const box of [...Object.values(board.boxes), ...Object.values(board.detached ?? {})]) {
    if (box.subboard) reserveBoardIds(box.subboard, used);
  }
}

function clampCoordinate(value: number, low = minimum, high = maximum): number {
  return Math.min(high, Math.max(low, value));
}

export function pasteFragment(board: Board, fragment: Board, at: Point): PasteResult {
  try { validateBoard(fragment); } catch { return { board, ids: [] }; }
  const fragmentBoxes = orderedBoxes(fragment);
  if (!fragmentBoxes.length || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return { board, ids: [] };
  const fragmentTrees = Object.entries(fragment.trees ?? {});
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [, box] of fragmentBoxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x);
    bottom = Math.max(bottom, box.y);
  }
  const dx = clampCoordinate(at.x - left, minimum - left, maximum - right);
  const dy = clampCoordinate(at.y - top, minimum - top, maximum - bottom);

  const used = usedIds(board);
  if (board.schemaVersion === 2) {
    reserveBoardIds(board, used);
    reserveBoardIds(fragment, used);
    if (fragment.schemaVersion === 1) {
      fragment = migrateLegacyBoard(fragment).board;
      reserveBoardIds(fragment, used);
    }
  } else if (fragment.schemaVersion === 2) {
    return { board, ids: [] };
  }

  const pasted = remapFragment(fragment, used, dx, dy,
    Object.values(board.boxes).reduce((topLayer, box) => Math.max(topLayer, box.z ?? 0), 0));
  const boxes: Board['boxes'] = Object.assign(Object.create(null), board.boxes, pasted.boxes);
  const arrows: Board['arrows'] = Object.assign(Object.create(null), board.arrows, pasted.arrows);
  const detached = pasted.detached ? { ...board.detached, ...pasted.detached } : board.detached;
  const hasTrees = pasted.trees !== undefined;
  const next = board.schemaVersion === 2 && pasted.schemaVersion === 2
    ? { ...board, boxes, arrows, ...(detached && { detached }), ...(hasTrees && { trees: { ...board.trees, ...pasted.trees } }) }
    : { ...board, boxes, arrows, ...(hasTrees && { trees: { ...board.trees, ...pasted.trees } }) };
  validateBoard(next);
  return { board: next, ids: [...Object.keys(pasted.boxes), ...Object.keys(pasted.arrows)] };
}

function remapFragment(fragment: Board, used: Set<string>, dx = 0, dy = 0, topLayer?: number): Board {
  const source = orderedBoxes(fragment);
  const pastedBoxIds = source.map(() => allocateId('b_', used)).sort();
  const boxIds = new Map(source.map(([id], index) => [id, pastedBoxIds[index]]));
  const boxId = (id: string) => boxIds.get(id)!;
  const next = emptyBoard(fragment.schemaVersion);
  let z = topLayer;
  const translate = ({ x, y }: Point) => ({ x: clampCoordinate(x + dx), y: clampCoordinate(y + dy) });
  const cloneBox = (box: Box): Box => ({
    ...box, ...translate(box),
    ...(box.formats && { formats: box.formats.map((run) => ({ ...run })) }),
    ...(fragment.schemaVersion === 2 && box.subboard && { subboard: remapFragment(box.subboard, used) }),
  });
  for (const [previousId, box] of source) {
    const copy = cloneBox(box);
    if (z !== undefined) copy.z = z = Math.min(Number.MAX_SAFE_INTEGER, z + 1);
    next.boxes[boxId(previousId)] = copy;
  }
  for (const arrow of Object.values(fragment.arrows)) {
    next.arrows[allocateId('a_', used)] = { ...arrow, from: boxId(arrow.from), to: boxId(arrow.to) };
  }
  if (fragment.schemaVersion === 2 && fragment.detached) {
    next.detached = Object.fromEntries(Object.values(fragment.detached).map(box => [allocateId('b_', used), cloneBox(box)]));
  }
  const remapTree = <T extends Tree | ActiveComponent>(tree: T): T => ({
    ...tree, ...translate(tree), members: tree.members.map(boxId),
    ...(tree.offsets && { offsets: Object.fromEntries(
      Object.entries(tree.offsets).map(([member, offset]) => [boxId(member), { ...offset }]),
    ) }),
  });
  if (next.schemaVersion === 2 && fragment.schemaVersion === 2 && fragment.trees) {
    const trees: Record<string, ActiveComponent> = Object.create(null);
    for (const tree of Object.values(fragment.trees)) {
      const fields = remapTree(tree);
      trees[allocateId('t_', used)] = tree.layout !== 'tree' ? { ...fields, layout: tree.layout, order: undefined } : {
        ...fields, layout: 'tree',
        order: {
          roots: tree.order.roots.map(boxId),
          children: Object.fromEntries(Object.entries(tree.order.children).map(([id, children]) => [boxId(id), children.map(boxId)])),
        },
      };
    }
    next.trees = trees;
  } else if (next.schemaVersion === 1 && fragment.trees && Object.keys(fragment.trees).length) {
    next.trees = Object.fromEntries(Object.values(fragment.trees).map(tree => [allocateId('t_', used), remapTree(tree)]));
  }
  return next;
}

export function duplicateSelection(
  board: Board, ids: readonly string[], effectiveBounds: ReadonlyMap<string, Rect>, displacement?: Point,
): PasteResult {
  const fragment = copyFragment(board, ids, effectiveBounds);
  if (!fragment) return { board, ids: [] };
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const id of Object.keys(fragment.boxes)) {
    const { x, y } = effectiveBounds.get(id) ?? board.boxes[id];
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const offset = displacement ?? { x: 24, y: 24 };
  if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) return { board, ids: [] };

  function feasibleOffset(requested: number, low: number, high: number): number {
    if (requested >= low && requested <= high) return requested;
    const forward = clampCoordinate(requested, low, high);
    const backward = clampCoordinate(-requested, low, high);
    return Math.abs(backward) > Math.abs(forward) ? backward : forward;
  }
  const dx = feasibleOffset(offset.x, minimum - left, maximum - right);
  const dy = feasibleOffset(offset.y, minimum - top, maximum - bottom);
  if (dx === 0 && dy === 0) return { board, ids: [] };
  return pasteFragment(board, fragment, { x: left + dx, y: top + dy });
}

export function pasteText(board: Board, text: string, at: Point): PasteResult {
  if (!isPasteableText(text) || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return { board, ids: [] };
  const id = allocateId('b_', usedIds(board));
  const converted = substituteEmDashes(convertMarkdown(normalizeListMarkers({ text }).text));
  const box = { x: clampCoordinate(at.x), y: clampCoordinate(at.y), text: converted.text,
    ...(converted.formats?.length ? { formats: converted.formats } : {}) };
  return { board: addBox(board, id, box), ids: [id] };
}

export function initialImageWidth({ w, h }: BoardImage): number {
  const longest = Math.min(INITIAL_IMAGE_SIDE, Math.max(w, h));
  return Math.max(MIN_IMAGE_WIDTH, w >= h ? longest : longest * w / h);
}

export function pasteImages(board: Board, items: readonly { image: BoardImage; text: string }[], at: Point): PasteResult {
  if (!items.length || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return { board, ids: [] };
  const used = usedIds(board);
  const ids: string[] = [];
  let next = board;
  let x = at.x;
  for (const { image, text } of items) {
    const id = allocateId('b_', used);
    const width = initialImageWidth(image);
    next = addBox(next, id, {
      x: clampCoordinate(x), y: clampCoordinate(at.y), text, width, aiProtected: true,
      image: { id: image.id, w: image.w, h: image.h },
    });
    ids.push(id);
    x += width + 24;
  }
  return { board: next, ids };
}
