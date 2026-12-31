import { appendRun, splitsSurrogate, type FormatRun } from './inline-format';
import type { ErrorObject } from 'ajv';
import { parseTree, printParseErrorCode, type Node, type ParseError } from 'jsonc-parser';
import validateLegacySchema from '../../schema/whiteboard-v1.validator';
import validateActiveSchema from '../../schema/whiteboard-v2.validator';
import type { BoardColor, BoardStyle } from './board-style';
import type { BoardImage } from './board-image';
import { validateActiveTopology } from './board-topology';

export interface Box extends BoardStyle {
  aiProtected?: boolean;
  x: number;
  y: number;
  text: string;
  formats?: FormatRun[];
  width?: number;
  z?: number;
  subboard?: Board;
  image?: BoardImage;
}

export interface Arrow {
  aiProtected?: boolean;
  from: string;
  to: string;
  color?: BoardColor;
}

export interface Tree {
  members: string[];
  layout?: 'tree' | 'graph';
  /** Legacy persisted data, ignored by layout and movement. */
  offsets?: Record<string, { x: number; y: number }>;
  /** Horizontal center shared by the rows. */
  x: number;
  /** Top of the first row. */
  y: number;
}

export interface TreeOrder {
  roots: string[];
  children: Record<string, string[]>;
}

export type ActiveComponent = Omit<Tree, 'layout'> & (
  { layout: 'tree'; order: TreeOrder } | { layout: 'graph' | 'none'; order?: never }
);

interface BoardContents {
  boxes: Record<string, Box>;
  arrows: Record<string, Arrow>;
  detached?: Record<string, Box>;
}

export interface LegacyBoard extends BoardContents {
  schemaVersion: 1;
  trees?: Record<string, Tree>;
}

export interface ActiveBoard extends BoardContents {
  schemaVersion: 2;
  trees?: Record<string, ActiveComponent>;
}

export type BoardVersion = 1 | 2;
export type Board = LegacyBoard | ActiveBoard;

export const BOARD_COORDINATE_LIMIT = 1_000_000;
export const SUBBOARD_MAX_DEPTH = 8;

export function emptyBoard(version?: 1): LegacyBoard;
export function emptyBoard(version: 2): ActiveBoard;
export function emptyBoard(version: BoardVersion): Board;
export function emptyBoard(version: BoardVersion = 1): Board {
  return { schemaVersion: version, boxes: Object.create(null), arrows: Object.create(null) };
}

export function isEmptyBoard(board: Board): boolean {
  return !Object.keys(board.boxes).length && !Object.keys(board.detached ?? {}).length;
}

export function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export function pruneLegacyTreeMembers(board: Board): Board {
  if (board.schemaVersion !== 1 || !board.trees) return board;
  let trees = board.trees;
  for (const [id, tree] of Object.entries(board.trees)) {
    const members = tree.members.filter(member => hasOwn(board.boxes, member));
    if (members.length === tree.members.length) continue;
    if (trees === board.trees) trees = Object.assign(Object.create(null), trees);
    if (!members.length) delete trees[id];
    else {
      const offsets = tree.offsets && Object.fromEntries(
        Object.entries(tree.offsets).filter(([member]) => hasOwn(board.boxes, member)),
      );
      trees[id] = { ...tree, members, ...(offsets && { offsets }) };
    }
  }
  return trees === board.trees ? board : { ...board, trees };
}

function fieldPath(path: string, field: string): string {
  if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(field)) {
    return path ? `${path}.${field}` : field;
  }
  return `${path}[${JSON.stringify(field)}]`;
}

function jsonPath(pointer: string): string {
  if (!pointer) return '';
  return pointer.slice(1).split('/').reduce(
    (path, field) => fieldPath(path, field.replace(/~1/g, '/').replace(/~0/g, '~')),
    '',
  );
}

function location(text: string, offset: number): string {
  const lines = text.slice(0, offset).split(/\r\n|\r|\n/);
  return `line ${lines.length}, column ${lines[lines.length - 1].length + 1}`;
}

const parseCorrections: Record<string, string> = {
  InvalidSymbol: 'remove the invalid token',
  InvalidNumberFormat: 'write a valid JSON number',
  PropertyNameExpected: 'write a double-quoted field name or remove the trailing comma',
  ValueExpected: 'supply a JSON value or remove the trailing comma',
  ColonExpected: 'add a colon after the field name',
  CommaExpected: 'add a comma between items',
  CloseBraceExpected: 'close the object with }',
  CloseBracketExpected: 'close the array with ]',
  EndOfFileExpected: 'remove content after the JSON value',
  InvalidCommentToken: 'remove the comment',
  UnexpectedEndOfComment: 'remove the comment',
  UnexpectedEndOfString: 'close the quoted string',
  UnexpectedEndOfNumber: 'complete the JSON number',
  InvalidUnicode: 'write four hexadecimal digits after \\u',
  InvalidEscapeCharacter: 'use a valid JSON string escape',
  InvalidCharacter: 'escape control characters in the quoted string',
};

function rejectDuplicateKeys(root: Node, text: string): void {
  const pending: Array<{ node: Node; path: string }> = [{ node: root, path: '' }];
  while (pending.length > 0) {
    const { node, path } = pending.pop()!;
    if (node.type === 'object') {
      const seen = new Set<string>();
      for (const property of node.children ?? []) {
        const [key, value] = property.children!;
        const keyPath = fieldPath(path, key.value);
        if (seen.has(key.value)) {
          throw new Error(`${keyPath} (${location(text, key.offset)}): duplicate key; remove one entry`);
        }
        seen.add(key.value);
        pending.push({ node: value, path: keyPath });
      }
    } else if (node.type === 'array') {
      node.children?.forEach((item, index) => {
        pending.push({ node: item, path: `${path}[${index}]` });
      });
    }
  }
}

function schemaError(error: ErrorObject, version: BoardVersion, supported = false): Error {
  const path = jsonPath(error.instancePath);
  const params = error.params;
  let field = path || '$';
  let correction = error.message;

  switch (error.keyword) {
    case 'required':
      field = fieldPath(path, params.missingProperty);
      correction = 'required field; add its value';
      break;
    case 'additionalProperties':
      field = fieldPath(path, params.additionalProperty);
      correction = 'unknown field; remove it';
      break;
    case 'const':
      if (path === 'schemaVersion' && !supported) correction = 'unsupported version; use schemaVersion 1 or 2';
      else if (path === 'schemaVersion' || path.endsWith('.schemaVersion')) {
        correction = `unsupported version for this board scope; use schemaVersion ${version}`;
      }
      break;
    case 'type':
      if (path === 'schemaVersion' && !supported) correction = 'expected schemaVersion 1 or 2';
      if (params.type === 'number') correction = 'expected a finite number';
      break;
    case 'false schema':
      if (path.endsWith('.order')) correction = 'remove order from the Graph component';
      break;
    case 'pattern':
    case 'propertyNames':
      if (error.propertyName !== undefined || params.propertyName !== undefined) {
        field = fieldPath(path, error.propertyName ?? params.propertyName);
      }
      correction = params.pattern === '\\S'
        ? 'add at least one non-whitespace character'
        : params.pattern === '^[0-9a-f]{64}$'
          ? 'use a lowercase SHA-256 hex image ID'
          : 'use an ID matching ^[A-Za-z][A-Za-z0-9_-]{0,63}$';
      break;
    case 'maxLength':
      correction = `shorten the text to at most ${params.limit} Unicode code points`;
      break;
    case 'minItems':
      if (version === 1) correction = 'add at least one member to the tree';
      break;
    case 'uniqueItems':
      correction = path.endsWith('.members') ? 'remove duplicate tree members' : 'remove duplicate order entries';
      break;
    case 'enum':
      correction = `use one of ${params.allowedValues.join(', ')}`;
      break;
  }
  return new Error(`${field}: ${correction}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The schema validator recurses once per level, so over-deep input must be rejected before it runs.
function checkSubboardDepth(root: unknown): void {
  const pending: Array<{ board: unknown; depth: number; path: string }> = [{ board: root, depth: 0, path: '' }];
  while (pending.length > 0) {
    const { board, depth, path } = pending.pop()!;
    if (!isRecord(board)) continue;
    for (const field of ['boxes', 'detached']) {
      const owners = board[field];
      if (!isRecord(owners)) continue;
      for (const [id, box] of Object.entries(owners)) {
        if (!isRecord(box) || !isRecord(box.subboard)) continue;
        const subpath = `${fieldPath(path ? `${path}.${field}` : field, id)}.subboard`;
        if (depth + 1 > SUBBOARD_MAX_DEPTH) {
          throw new Error(`${subpath}: subwindows can nest at most ${SUBBOARD_MAX_DEPTH} levels; remove this subboard`);
        }
        pending.push({ board: box.subboard, depth: depth + 1, path: subpath });
      }
    }
  }
}

export function validateBoard(value: unknown): asserts value is Board {
  checkSubboardDepth(value);
  const version = isRecord(value) ? value.schemaVersion : undefined;
  if (version === 2) {
    if (!validateActiveSchema(value)) throw schemaError(validateActiveSchema.errors![0], 2, true);
  } else if (!validateLegacySchema(value)) throw schemaError(validateLegacySchema.errors![0], 1, version === 1);
  validateGraph(value, '');
}

export function validateActiveBoard(value: unknown): asserts value is ActiveBoard {
  validateBoard(value);
  if (value.schemaVersion !== 2) throw new Error('schemaVersion: expected schemaVersion 2');
}

function validateGraph(value: Board, prefix: string): void {
  const at = (field: string) => (prefix ? `${prefix}.${field}` : field);
  for (const id of Object.keys(value.detached ?? {})) {
    if (hasOwn(value.boxes, id)) throw new Error(`${fieldPath(at('detached'), id)}: ID is also used by a box`);
  }
  const entries = (['boxes', 'detached'] as const).flatMap(field =>
    Object.entries(value[field] ?? {}).map(([id, box]) => ({ path: fieldPath(at(field), id), box })));
  for (const { path, box } of entries) {
    if (box.image && (box.width ?? box.image.w) * box.image.h / box.image.w > 16_385) {
      throw new Error(`${path}.image: the displayed height exceeds 16384; reduce the width`);
    }
    let end = 0;
    for (const run of box.formats ?? []) {
      if (run.start < end || run.start >= run.end || run.end > box.text.length ||
          splitsSurrogate(box.text, run.start) || splitsSurrogate(box.text, run.end)) {
        throw new Error(`${path}.formats: use ordered, disjoint UTF-16 ranges within the text, on character boundaries`);
      }
      end = run.end;
    }
  }
  const pairs = new Map<string, string>();
  for (const [id, arrow] of Object.entries(value.arrows)) {
    const path = fieldPath(at('arrows'), id);
    if (hasOwn(value.boxes, id)) {
      throw new Error(`${path}: ID is also used by a box; choose a distinct arrow ID`);
    }
    for (const end of ['from', 'to'] as const) {
      if (!hasOwn(value.boxes, arrow[end])) {
        throw new Error(`${path}.${end}: box "${arrow[end]}" does not exist; use an existing box ID`);
      }
    }
    if (arrow.from === arrow.to) {
      throw new Error(`${path}.to: self-loop; choose a different destination box`);
    }
    const pair = `${arrow.from}\0${arrow.to}`;
    const existing = pairs.get(pair);
    if (existing !== undefined) {
      throw new Error(`${path}: duplicate ordered edge; keep only one of "${existing}" and "${id}"`);
    }
    pairs.set(pair, id);
  }

  const membership = new Map<string, string>();
  const trees = Object.entries<Tree | ActiveComponent>(value.trees ?? {});
  for (const [treeId, { members, offsets }] of trees) {
    const path = fieldPath(at('trees'), treeId);
    if (hasOwn(value.boxes, treeId) || hasOwn(value.arrows, treeId)) {
      throw new Error(`${path}: ID is also used by a box or arrow; choose a distinct tree ID`);
    }
    members.forEach((id, index) => {
      if (!hasOwn(value.boxes, id)) {
        throw new Error(`${path}.members[${index}]: box "${id}" does not exist; use an existing box ID`);
      }
      const otherTree = membership.get(id);
      if (otherTree !== undefined) {
        throw new Error(`${path}.members[${index}]: box "${id}" already belongs to tree "${otherTree}"`);
      }
      membership.set(id, treeId);
    });
    const memberIds = new Set(members);
    for (const id of Object.keys(offsets ?? {})) {
      if (!memberIds.has(id)) {
        throw new Error(`${fieldPath(`${path}.offsets`, id)}: offset must belong to a tree member`);
      }
    }
  }
  if (value.schemaVersion === 2) validateActiveTopology(value, prefix);
  for (const { path, box } of entries) if (box.subboard) validateGraph(box.subboard, `${path}.subboard`);
}

function parseJson(text: string): unknown {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: false, disallowComments: true });
  if (errors.length > 0) {
    const { error, offset } = errors[0];
    const correction = parseCorrections[printParseErrorCode(error)];
    throw new Error(`${location(text, offset)}: invalid JSON; ${correction ?? 'correct the syntax'}`);
  }
  if (!root) throw new Error('line 1, column 1: supply a JSON board object');
  rejectDuplicateKeys(root, text);

  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON: ${(error as Error).message}`);
  }
}

function finishBoard(value: unknown): Board {
  if (isRecord(value) && isRecord(value.subboards)) value = inflateStoredBoard(value);
  validateBoard(value);
  return nullPrototypeBoard(value);
}

export function parseBoard(text: string): Board {
  return finishBoard(parseJson(text));
}

export function parseBoardFile(text: string): { board: Board; images: Record<string, unknown> } {
  const value = parseJson(text);
  let images: Record<string, unknown> = Object.create(null);
  if (isRecord(value) && hasOwn(value, 'images')) {
    if (!isRecord(value.images)) throw new Error('images: expected an object of image data');
    images = Object.assign(Object.create(null), value.images);
    delete value.images;
  }
  return { board: finishBoard(value), images };
}

type StoredBoxes = Record<string, Omit<Box, 'subboard'> & { subboardRef?: string }>;
type StoredBoard = Omit<Board, 'boxes' | 'detached'> & { boxes: StoredBoxes; detached?: StoredBoxes };

function inflateStoredBoard(file: Record<string, unknown>): Board {
  const { subboards, ...root } = file;
  if (!isRecord(subboards)) throw new Error('subboards: expected a reference table');
  const registry = subboards as Record<string, unknown>;
  const seen = new Set<string>();
  function inflateBoxes(value: Record<string, unknown>, path: string, depth: number) {
    const boxes: Record<string, unknown> = Object.assign(Object.create(null), value);
    for (const [id, input] of Object.entries(boxes)) {
      if (!isRecord(input) || input.subboardRef === undefined) continue;
      if (depth >= SUBBOARD_MAX_DEPTH) {
        throw new Error(`${path}.${id}.subboardRef: subwindows can nest at most ${SUBBOARD_MAX_DEPTH} levels; remove this subboard`);
      }
      if (file.schemaVersion === 2 && hasOwn(input, 'subboard')) {
        throw new Error(`${path}.${id}.subboardRef: provide either an inline subboard or a reference`);
      }
      const ref = input.subboardRef;
      if (typeof ref !== 'string' || !Object.hasOwn(registry, ref)) {
        throw new Error(`${path}.${id}.subboardRef: reference is missing from the subboards table`);
      }
      if (seen.has(ref)) throw new Error(`subboards.${ref}: a subboard can have only one parent`);
      seen.add(ref);
      const { subboardRef: _ref, ...box } = input;
      boxes[id] = { ...box, subboard: inflate(registry[ref], `subboards.${ref}`, depth + 1) };
    }
    return boxes;
  }
  function inflate(data: unknown, path: string, depth: number): Board {
    if (!isRecord(data) || !isRecord(data.boxes)) throw new Error(`${path || '$'}: expected whiteboard data`);
    const at = path ? `${path}.` : '';
    if (file.schemaVersion === 2 && hasOwn(data, 'subboards')) {
      throw new Error(`${at}subboards: place the reference table on the root board`);
    }
    const { subboards: _nested, ...board } = data;
    board.boxes = inflateBoxes(data.boxes, `${at}boxes`, depth);
    if (isRecord(data.detached)) board.detached = inflateBoxes(data.detached, `${at}detached`, depth);
    return board as unknown as Board;
  }
  const board = inflate(root, '', 0);
  if (seen.size !== Object.keys(registry).length) throw new Error('subboards: remove records that have no parent reference');
  return board;
}

function nullPrototypeBoard(value: Board): Board {
  for (const field of ['boxes', 'detached'] as const) {
    for (const box of Object.values(value[field] ?? {})) {
      if (!box.subboard) continue;
      if (value.schemaVersion === 1 && field === 'boxes' && isEmptyBoard(box.subboard)) delete box.subboard;
      else box.subboard = nullPrototypeBoard(box.subboard);
    }
  }
  const board: Board = {
    ...value,
    boxes: Object.assign(Object.create(null), value.boxes),
    arrows: Object.assign(Object.create(null), value.arrows),
  };
  if (value.trees !== undefined) {
    board.trees = Object.assign(Object.create(null), value.trees);
    if (board.schemaVersion === 2) for (const component of Object.values(board.trees!)) {
      if (component.layout === 'tree') component.order.children = Object.assign(Object.create(null), component.order.children);
    }
  }
  if (value.detached !== undefined) board.detached = Object.assign(Object.create(null), value.detached);
  return board;
}

export function serializeBoard(board: Board): string {
  validateBoard(board);
  const subboards: Record<string, StoredBoard> = Object.create(null);
  const root = flattenBoard(board, [], subboards);
  const file = Object.keys(subboards).length ? { ...root, subboards } : root;
  return `${JSON.stringify(file, null, 2)}\n`;
}

function flattenBoard(board: Board, path: readonly string[], registry: Record<string, StoredBoard>): StoredBoard {
  const canonical = canonicalBoard(board);
  for (const boxes of [canonical.boxes, canonical.detached ?? {}]) for (const [id, box] of Object.entries(boxes)) {
    if (!box.subboard) continue;
    const childPath = [...path, id];
    // The scoped path keeps IDs deterministic and collision-free within a file.
    const ref = `subboard:${childPath.map(part => `${part.length}:${part}`).join('/')}`;
    registry[ref] = flattenBoard(box.subboard, childPath, registry);
    const { subboard, ...fields } = box;
    boxes[id] = { ...fields, subboardRef: ref } as Box;
  }
  return canonical as StoredBoard;
}

function canonicalBoxes(source: Record<string, Box>, version: BoardVersion, preserveEmptySubboards = false): Record<string, Box> {
  const boxes: Record<string, Box> = Object.create(null);
  for (const id of Object.keys(source).sort()) {
    const original = source[id];
    const { x, y, text, width, z, color, font } = original;
    const box: Box = { x, y, text };
    if (hasOwn(original, 'width') && width !== undefined) box.width = width;
    if (hasOwn(original, 'z') && z !== undefined) box.z = z;
    if (hasOwn(original, 'color') && color !== undefined) box.color = color;
    if (hasOwn(original, 'font') && font !== undefined) box.font = font;
    if (original.aiProtected !== undefined) box.aiProtected = original.aiProtected;
    if (original.image) box.image = { id: original.image.id, w: original.image.w, h: original.image.h };
    if (version === 2 && original.formats !== undefined) {
      box.formats = original.formats.map(({ start, end, bold, italic, underline }) => ({
        start, end, ...(bold && { bold }), ...(italic && { italic }), ...(underline && { underline }),
      }));
    } else if (original.formats?.length) {
      box.formats = [];
      for (const run of original.formats) appendRun(box.formats, run.start, run.end, run);
    }
    if (original.subboard && (version === 2 || preserveEmptySubboards || !isEmptyBoard(original.subboard))) {
      box.subboard = canonicalBoard(original.subboard);
    }
    boxes[id] = box;
  }
  return boxes;
}

function canonicalBoard(board: Board): Board {
  const canonical = emptyBoard(board.schemaVersion);
  canonical.boxes = canonicalBoxes(board.boxes, board.schemaVersion);
  for (const id of Object.keys(board.arrows).sort()) {
    const original = board.arrows[id];
    const { from, to, color } = original;
    canonical.arrows[id] = { from, to };
    if (hasOwn(original, 'color') && color !== undefined) canonical.arrows[id].color = color;
    if (original.aiProtected !== undefined) canonical.arrows[id].aiProtected = original.aiProtected;
  }
  if (board.trees !== undefined) {
    const trees: Record<string, Tree | ActiveComponent> = Object.create(null);
    for (const id of Object.keys(board.trees).sort()) {
      const { members, x, y, layout, offsets } = board.trees[id];
      const tree = { members: board.schemaVersion === 2 ? [...members].sort() : members, x, y };
      const fields: Omit<Tree, 'layout'> & { layout?: ActiveComponent['layout'] } = layout === undefined ? tree : { ...tree, layout };
      if (offsets !== undefined) {
        const ordered: NonNullable<Tree['offsets']> = Object.create(null);
        for (const member of Object.keys(offsets).sort()) {
          ordered[member] = { x: offsets[member].x, y: offsets[member].y };
        }
        fields.offsets = ordered;
      }
      const active = board.schemaVersion === 2 ? board.trees[id] : undefined;
      if (active?.layout === 'tree') {
        const { roots, children } = active.order;
        trees[id] = { ...fields, layout: 'tree', order: {
          roots,
          children: Object.fromEntries(Object.keys(children).sort().map(parent => [parent, children[parent]])),
        } };
      } else if (active) trees[id] = { ...fields, layout: active.layout };
      else trees[id] = { ...fields, layout: layout as Tree['layout'] };
    }
    Object.assign(canonical, { trees });
  }
  if (board.schemaVersion === 2 && board.detached !== undefined) canonical.detached = canonicalBoxes(board.detached, 2);
  if (board.schemaVersion === 1) {
    const detached = Object.entries(board.detached ?? {}).filter(([, box]) => box.subboard);
    if (detached.length) canonical.detached = canonicalBoxes(Object.fromEntries(detached), 1, true);
  }
  return canonical;
}
