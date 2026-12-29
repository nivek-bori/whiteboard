import { assertAiEditAllowed } from '../shared/ai-protection';
import Ajv from 'ajv';
import { parseTree, type Node, type ParseError } from 'jsonc-parser';
import { emptyBoard, hasOwn, serializeBoard, SUBBOARD_MAX_DEPTH, validateBoard, type ActiveBoard, type Board } from '../shared/board';
import { preflightTopology, type TopologyEdit } from '../shared/board-topology';
import { maxCodexAnswerLength } from '../shared/codex-chat';
import { colors, fonts, type BoardColor, type BoardFont } from '../shared/board-style';
import { marks, type Mark } from '../shared/inline-format';
import { formatTextRange, replaceTextRange } from './codex-rich-edit';
import { addBox, connect, redirectArrow, removeEntity, updateBox } from '../shared/commands';
import { setSubboard } from '../shared/subboard';

type Operation = { boardPath?: string[] } & (
  | { kind: 'add-box'; id: string; text: string; x: number; y: number; width: number | null }
  | { kind: 'update-box'; id: string; text: string | null; width: number | null }
  | { kind: 'style-box'; id: string; font: BoardFont | null; color: BoardColor | null }
  | { kind: 'style-arrow'; id: string; color: BoardColor }
  | { kind: 'resize-box'; id: string; width: number | null }
  | { kind: 'set-layer'; id: string; z: number }
  | { kind: 'replace-range'; id: string; start: number; end: number; text: string }
  | { kind: 'format-range'; id: string; start: number; end: number; mark: Mark; enabled: boolean }
  | { kind: 'move-box'; id: string; x: number; y: number }
  | { kind: 'remove-box'; id: string }
  | { kind: 'add-arrow' | 'redirect-arrow'; id: string; from: string; to: string }
  | { kind: 'remove-arrow'; id: string });

export interface CodexProposal {
  answer: string;
  editRequest: string | null;
  operations: Operation[];
}

export const maxCodexOperations = 32;

const string = { type: 'string' };
const number = { type: 'number' };
const nullableString = { type: ['string', 'null'] };
const nullableNumber = { type: ['number', 'null'] };
const endpointFields = { from: string, to: string };
const entityIdPattern = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

function requiredObject(properties: Record<string, unknown>) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

function operation(kind: Operation['kind'], fields: Record<string, unknown> = {}) {
  return requiredObject({
    kind: { type: 'string', enum: [kind] }, id: string,
    boardPath: { type: 'array', items: { type: 'string', pattern: entityIdPattern.source }, maxItems: SUBBOARD_MAX_DEPTH },
    ...fields,
  });
}

export const codexReplySchema = requiredObject({
  answer: string,
  editRequest: nullableString,
  operations: {
    type: 'array',
    items: {
      anyOf: [
        operation('add-box', { text: string, x: number, y: number, width: nullableNumber }),
        operation('update-box', { text: nullableString, width: nullableNumber }),
        operation('style-box', {
          font: { type: ['string','null'], enum: [...Object.keys(fonts),null] },
          color: { type: ['string','null'], enum: [...Object.keys(colors),null] },
        }),
        operation('style-arrow', { color: { type: 'string', enum: Object.keys(colors) } }),
        operation('resize-box', { width: nullableNumber }),
        operation('set-layer', { z: { type: 'integer' } }),
        operation('replace-range', { start: { type: 'integer' }, end: { type: 'integer' }, text: string }),
        operation('format-range', {
          start: { type: 'integer' }, end: { type: 'integer' },
          mark: { type: 'string', enum: [...marks] }, enabled: { type: 'boolean' },
        }),
        operation('move-box', { x: number, y: number }),
        operation('remove-box'),
        operation('add-arrow', endpointFields),
        operation('redirect-arrow', endpointFields),
        operation('remove-arrow'),
      ],
    },
  },
});

const validateProposal = new Ajv({ ownProperties: true }).compile<CodexProposal>(codexReplySchema);
const invalidReply = 'Codex returned an invalid structured reply. Send the message again to retry.';

function rejectDuplicateKeys(root: Node) {
  const pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === 'object') {
      const keys = new Set<string>();
      for (const property of node.children ?? []) {
        const [key, value] = property.children!;
        if (keys.has(key.value) || key.value === '__proto__') throw new Error(invalidReply);
        keys.add(key.value);
        pending.push(value);
      }
    } else if (node.type === 'array') {
      for (const value of node.children ?? []) pending.push(value);
    }
  }
}

function readBoardPath(edit: Operation): string[] {
  if (!('boardPath' in edit)) return [];
  const path = hasOwn(edit, 'boardPath') ? edit.boardPath : undefined;
  if (!Array.isArray(path) || path.length > SUBBOARD_MAX_DEPTH) {
    throw new Error(`The board path must be an array with at most ${SUBBOARD_MAX_DEPTH} owner IDs.`);
  }
  for (let index = 0; index < path.length; index++) {
    const id = hasOwn(path, String(index)) ? path[index] : undefined;
    if (typeof id !== 'string' || !entityIdPattern.test(id)) {
      throw new Error(`The board path uses an invalid owner ID at position ${index + 1}.`);
    }
  }
  return path;
}

export function parseCodexProposal(text: string): CodexProposal {
  let value: unknown;
  try {
    const errors: ParseError[] = [];
    const root = parseTree(text, errors, { disallowComments: true });
    if (!root || errors.length) throw new Error(invalidReply);
    rejectDuplicateKeys(root);
    const parsed = JSON.parse(text) as { operations?: unknown } | null;
    if (Array.isArray(parsed?.operations)) {
      for (const edit of parsed.operations) {
        if (edit && typeof edit === 'object' && !Array.isArray(edit) && !('boardPath' in edit)) edit.boardPath = [];
      }
    }
    value = parsed;
  } catch {
    throw new Error(invalidReply);
  }
  if (!validateProposal(value) ||
      (value.operations.length === 0 && value.editRequest !== null)) throw new Error(invalidReply);
  if (value.operations.length === 0 && !value.answer.trim()) {
    throw new Error('Codex returned no answer or draft. Try describing the change or question more specifically.');
  }
  if (value.operations.length > maxCodexOperations) {
    throw new Error(`Codex proposed more than ${maxCodexOperations} board operations. Try a smaller edit.`);
  }
  try {
    for (const edit of value.operations) readBoardPath(edit);
  } catch {
    throw new Error(invalidReply);
  }
  if (value.answer.length > maxCodexAnswerLength) {
    throw new Error('The Codex reply was too large. Try a more specific message.');
  }
  return value;
}

function requireBox(board: Board, id: string) {
  if (!hasOwn(board.boxes, id)) throw new Error(`Box “${id}” does not exist.`);
}

function requireArrow(board: Board, id: string) {
  if (!hasOwn(board.arrows, id)) throw new Error(`Arrow “${id}” does not exist.`);
}

function requireUnusedId(board: Board, id: string) {
  if (hasOwn(board.boxes, id) || hasOwn(board.arrows, id) || (board.trees && hasOwn(board.trees, id)) ||
      (board.schemaVersion === 2 && board.detached && hasOwn(board.detached, id))) {
    throw new Error(`ID “${id}” is already in use.`);
  }
}

function applyTopologyEdit(board: ActiveBoard, edit: TopologyEdit): ActiveBoard {
  const result = preflightTopology(board, edit);
  if (!result.ok) throw new Error(result.message);
  return result.board;
}

function editArrow(
  board: Board, edit: Extract<Operation, { kind: 'add-arrow' | 'redirect-arrow' }>,
): Board {
  const { kind, id, from, to } = edit;
  const redirect = kind === 'redirect-arrow';
  if (board.schemaVersion === 2) {
    return applyTopologyEdit(board, redirect ? { kind: 'redirect', id, from, to }
      : { kind: 'connect', id, arrow: { from, to } });
  }
  if (redirect) requireArrow(board, id);
  else requireUnusedId(board, id);

  if (!entityIdPattern.test(from) || !entityIdPattern.test(to)) {
    throw new Error('Arrow endpoints must be valid box IDs.');
  }
  requireBox(board, from);
  requireBox(board, to);
  if (from === to) throw new Error('An arrow cannot connect a box to itself.');
  if (redirect && board.arrows[id].from === from && board.arrows[id].to === to) return board;
  if (Object.entries(board.arrows).some(([other, arrow]) => other !== id && arrow.from === from && arrow.to === to)) {
    throw new Error('An arrow already connects these boxes in this direction.');
  }
  return redirect ? redirectArrow(board, id, from, to) : connect(board, id, from, to);
}

function applyOperation(board: Board, edit: Operation): Board {
  const { id } = edit;
  if (!entityIdPattern.test(id)) throw new Error('The operation uses an invalid ID.');
  const restyles = edit.kind === 'style-box' || edit.kind === 'replace-range' || edit.kind === 'format-range' ||
    (edit.kind === 'update-box' && edit.text !== null);
  if (restyles && hasOwn(board.boxes, id) && board.boxes[id].image) {
    throw new Error('This box is an image. Its label and text style can’t be changed.');
  }

  switch (edit.kind) {
    case 'add-box':
      requireUnusedId(board, id);
      return addBox(board, id, {
        x: edit.x, y: edit.y, text: edit.text,
        ...(edit.width === null ? {} : { width: edit.width }),
      });
    case 'update-box':
      requireBox(board, id);
      return updateBox(board, id, {
        ...(edit.text === null ? {} : { text: edit.text }),
        ...(edit.width === null ? {} : { width: edit.width }),
      });
    case 'style-box':
      requireBox(board, id);
      return updateBox(board, id, {
        ...(edit.font !== null && { font: edit.font }), ...(edit.color !== null && { color: edit.color }),
      });
    case 'style-arrow': {
      requireArrow(board, id);
      const next = { ...board, arrows: { ...board.arrows, [id]: { ...board.arrows[id], color: edit.color } } };
      validateBoard(next);
      return next;
    }
    case 'set-layer':
      requireBox(board, id);
      return updateBox(board, id, { z: edit.z });
    case 'resize-box':
      requireBox(board, id);
      return updateBox(board, id, { width: edit.width ?? undefined });
    case 'replace-range':
      requireBox(board, id);
      return updateBox(board, id, replaceTextRange(board.boxes[id], edit.start, edit.end, edit.text));
    case 'format-range':
      requireBox(board, id);
      return updateBox(board, id, {
        formats: formatTextRange(board.boxes[id], edit.start, edit.end, edit.mark, edit.enabled),
      });
    case 'move-box':
      requireBox(board, id);
      return updateBox(board, id, { x: edit.x, y: edit.y });
    case 'remove-box':
      requireBox(board, id);
      return board.schemaVersion === 2 ? applyTopologyEdit(board, { kind: 'remove', ids: [id] }) : removeEntity(board, id);
    case 'add-arrow':
    case 'redirect-arrow':
      return editArrow(board, edit);
    case 'remove-arrow':
      requireArrow(board, id);
      return board.schemaVersion === 2 ? applyTopologyEdit(board, { kind: 'remove', ids: [id] }) : removeEntity(board, id);
    default:
      throw new Error(invalidReply);
  }
}

function applyScopedOperation(board: Board, edit: Operation, path: string[], depth = 0): Board {
  if (depth === path.length) return applyOperation(board, edit);
  const id = path[depth];
  requireBox(board, id);
  const owner = board.boxes[id];
  const subboard = owner.subboard ?? emptyBoard(board.schemaVersion);
  const next = applyScopedOperation(subboard, edit, path, depth + 1);
  return next === subboard ? board : setSubboard(board, id, next);
}

export function applyCodexProposal(board: Board, authoredText: string, proposal: CodexProposal): Board {
  if (!Array.isArray(proposal.operations)) throw new Error(invalidReply);
  if (proposal.operations.length === 0) return board;
  if (proposal.operations.length > maxCodexOperations) {
    throw new Error(`Codex proposed more than ${maxCodexOperations} board operations. Try a smaller edit.`);
  }
  if (!proposal.editRequest?.trim() || !authoredText.includes(proposal.editRequest)) {
    throw new Error('Codex proposed board changes without quoting the request verbatim from your latest message.');
  }
  validateBoard(board);
  let updated = board;
  for (const [index, edit] of proposal.operations.entries()) {
    let path: string[] = [];
    try {
      if (!hasOwn(proposal.operations, String(index)) || typeof edit !== 'object' || !edit) throw new Error(invalidReply);
      path = readBoardPath(edit);
      const next = applyScopedOperation(updated, edit, path);
      validateBoard(next);
      assertAiEditAllowed(updated, next);
      updated = next;
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Invalid operation.';
      const location = path.length ? ` in subboard “${path.join(' / ')}”` : '';
      throw new Error(`Codex board operation ${index + 1} (${edit?.kind ?? 'unknown'})${location} is invalid. ${detail}`);
    }
  }
  if (updated === board || serializeBoard(updated) === serializeBoard(board)) {
    throw new Error('Codex’s proposed edit would leave the board unchanged. Describe the change you want and retry.');
  }
  return updated;
}
