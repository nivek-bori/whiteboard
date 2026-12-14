import type { TreeLayoutMode } from '../shared/tree-layout-mode';
import Ajv from 'ajv';
import { parseTree, type Node, type ParseError } from 'jsonc-parser';
import { hasOwn, serializeBoard, validateBoard, type Board } from '../shared/board';
import { colors, fonts, type BoardColor, type BoardFont } from '../shared/board-style';
import { marks, type Mark } from '../shared/inline-format';
import { formatTextRange, replaceTextRange } from './codex-rich-edit';
import { canTreeConnect, groupNodes, ungroupNodes } from '../shared/trees';
import { estimateBoardLayout } from '../shared/estimated-bounds';
import { addBox, canConnect, connect, removeEntity, updateBox } from '../shared/commands';

type Operation =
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
  | { kind: 'remove-arrow' | 'ungroup-node'; id: string }
  | { kind: 'group-tree'; id: string; members: string[] };

export interface CodexProposal {
  answer: string;
  editRequest: string | null;
  operations: Operation[];
}

export const maxCodexOperations = 32;
export const maxCodexAnswerLength = 32_768;

const string = { type: 'string' };
const number = { type: 'number' };
const nullableString = { type: ['string', 'null'] };
const nullableNumber = { type: ['number', 'null'] };
const endpointFields = { from: string, to: string };

function requiredObject(properties: Record<string, unknown>) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

function operation(kind: Operation['kind'], fields: Record<string, unknown> = {}) {
  return requiredObject({ kind: { type: 'string', enum: [kind] }, id: string, ...fields });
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
        operation('group-tree', { members: { type: 'array', items: string } }),
        operation('ungroup-node'),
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
        if (keys.has(key.value)) throw new Error(invalidReply);
        keys.add(key.value);
        pending.push(value);
      }
    } else if (node.type === 'array') {
      for (const value of node.children ?? []) pending.push(value);
    }
  }
}

export function parseCodexProposal(text: string): CodexProposal {
  let value: unknown;
  try {
    const errors: ParseError[] = [];
    const root = parseTree(text, errors, { disallowComments: true });
    if (!root || errors.length) throw new Error(invalidReply);
    rejectDuplicateKeys(root);
    value = JSON.parse(text);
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
  if (value.answer.length > maxCodexAnswerLength) {
    throw new Error('The Codex reply was too large. Try a more specific message.');
  }
  return value;
}

const entityIdPattern = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

function requireBox(board: Board, id: string) {
  if (!hasOwn(board.boxes, id)) throw new Error(`Box “${id}” does not exist.`);
}

function requireArrow(board: Board, id: string) {
  if (!hasOwn(board.arrows, id)) throw new Error(`Arrow “${id}” does not exist.`);
}

function requireUnusedId(board: Board, id: string) {
  if (hasOwn(board.boxes, id) || hasOwn(board.arrows, id) || (board.trees && hasOwn(board.trees, id))) {
    throw new Error(`ID “${id}” is already in use.`);
  }
}

function addArrow(board: Board, id: string, from: string, to: string, color?: BoardColor): Board {
  if (!entityIdPattern.test(from) || !entityIdPattern.test(to)) {
    throw new Error('Arrow endpoints must be valid box IDs.');
  }
  requireBox(board, from);
  requireBox(board, to);
  if (from === to) throw new Error('An arrow cannot connect a box to itself.');
  if (!canTreeConnect(board, from, to)) throw new Error('This arrow would make the tree hierarchy invalid.');
  if (!canConnect(board, from, to)) throw new Error('An arrow already connects these boxes in this direction.');
  return connect(board, id, from, to, color);
}

function applyOperation(board: Board, edit: Operation, mode?: TreeLayoutMode, maxTextWidth?: number | null): Board {
  const { id } = edit;
  if (!entityIdPattern.test(id)) throw new Error('The operation uses an invalid ID.');

  switch (edit.kind) {
    case 'group-tree':
      requireUnusedId(board, id);
      if (!edit.members.length) throw new Error('A tree requires at least one member.');
      for (const member of edit.members) requireBox(board, member);
      return groupNodes(board, edit.members, id, estimateBoardLayout(board, mode, maxTextWidth).bounds);
    case 'ungroup-node':
      requireBox(board, id);
      return ungroupNodes(board, [id], estimateBoardLayout(board, mode, maxTextWidth).bounds);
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
      return removeEntity(board, id);
    case 'add-arrow':
      requireUnusedId(board, id);
      return addArrow(board, id, edit.from, edit.to);
    case 'redirect-arrow': {
      requireArrow(board, id);
      const arrow = board.arrows[id];
      if (arrow.from === edit.from && arrow.to === edit.to) return board;
      return addArrow(removeEntity(board, id), id, edit.from, edit.to, arrow.color);
    }
    case 'remove-arrow':
      requireArrow(board, id);
      return removeEntity(board, id);
  }
}

export function applyCodexProposal(board: Board, question: string, proposal: CodexProposal, mode?: TreeLayoutMode, maxTextWidth?: number | null): Board {
  if (proposal.operations.length === 0) return board;
  if (!proposal.editRequest?.trim() || !question.includes(proposal.editRequest)) {
    throw new Error('Codex proposed board changes without identifying an edit request in your latest message.');
  }
  validateBoard(board);
  let updated = board;
  for (const [index, edit] of proposal.operations.entries()) {
    try {
      updated = applyOperation(updated, edit, mode, maxTextWidth);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Invalid operation.';
      throw new Error(`Codex board operation ${index + 1} (${edit.kind}) is invalid. ${detail}`);
    }
  }
  if (updated === board || serializeBoard(updated) === serializeBoard(board)) {
    throw new Error('Codex’s proposed edit would leave the board unchanged. Describe the change you want and retry.');
  }
  return updated;
}
