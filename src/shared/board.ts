import type { ErrorObject } from 'ajv';
import { parseTree, printParseErrorCode, type Node, type ParseError } from 'jsonc-parser';
import validateSchema from '../../schema/whiteboard-v1.validator';

export interface Box {
  x: number;
  y: number;
  text: string;
  width?: number;
  z?: number;
}

export interface Arrow {
  from: string;
  to: string;
}

export interface Board {
  schemaVersion: 1;
  boxes: Record<string, Box>;
  arrows: Record<string, Arrow>;
}

export function emptyBoard(): Board {
  return { schemaVersion: 1, boxes: Object.create(null), arrows: Object.create(null) };
}

export function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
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

function schemaError(error: ErrorObject): Error {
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
      correction = 'unsupported version; use schemaVersion 1';
      break;
    case 'type':
      if (path === 'schemaVersion') correction = 'expected schemaVersion 1';
      if (params.type === 'number') correction = 'expected a finite number';
      break;
    case 'pattern':
    case 'propertyNames':
      if (error.propertyName !== undefined || params.propertyName !== undefined) {
        field = fieldPath(path, error.propertyName ?? params.propertyName);
      }
      correction = params.pattern === '\\S'
        ? 'add at least one non-whitespace character'
        : 'use an ID matching ^[A-Za-z][A-Za-z0-9_-]{0,63}$';
      break;
    case 'maxLength':
      correction = `shorten the text to at most ${params.limit} Unicode code points`;
      break;
  }
  return new Error(`${field}: ${correction}`);
}

export function validateBoard(value: unknown): asserts value is Board {
  if (!validateSchema(value)) {
    throw schemaError(validateSchema.errors![0]);
  }

  const pairs = new Map<string, string>();
  for (const [id, arrow] of Object.entries(value.arrows)) {
    const path = fieldPath('arrows', id);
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
}

export function parseBoard(text: string): Board {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: false, disallowComments: true });
  if (errors.length > 0) {
    const { error, offset } = errors[0];
    const correction = parseCorrections[printParseErrorCode(error)];
    throw new Error(`${location(text, offset)}: invalid JSON; ${correction ?? 'correct the syntax'}`);
  }
  if (!root) throw new Error('line 1, column 1: supply a JSON board object');
  rejectDuplicateKeys(root, text);

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON: ${(error as Error).message}`);
  }
  validateBoard(value);
  return {
    schemaVersion: 1,
    boxes: Object.assign(Object.create(null), value.boxes),
    arrows: Object.assign(Object.create(null), value.arrows),
  };
}

export function serializeBoard(board: Board): string {
  validateBoard(board);
  const canonical = emptyBoard();
  for (const id of Object.keys(board.boxes).sort()) {
    const original = board.boxes[id];
    const { x, y, text, width, z } = original;
    const box: Box = { x, y, text };
    if (hasOwn(original, 'width') && width !== undefined) box.width = width;
    if (hasOwn(original, 'z') && z !== undefined) box.z = z;
    canonical.boxes[id] = box;
  }
  for (const id of Object.keys(board.arrows).sort()) {
    const { from, to } = board.arrows[id];
    canonical.arrows[id] = { from, to };
  }
  return `${JSON.stringify(canonical, null, 2)}\n`;
}
