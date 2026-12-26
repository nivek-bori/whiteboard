import { describe, expect, it } from 'vitest';
import { titleMinimumText } from '../../src/renderer/components/WorkspaceShell';
import { paneTitle } from '../../src/renderer/documents';
import { emptyBoard } from '../../src/shared/board';
import type { WindowState } from '../../src/shared/ipc';

describe('workspace title minimum', () => {
  it.each(['', 'Short', 'a'.repeat(25)])('measures the whole title when it fits the character count: %s', title => {
    expect(titleMinimumText(title)).toBe(title);
  });

  it('reserves the first 25 characters and an ellipsis for a longer title', () => {
    const prefix = '1234567890123456789012345';
    expect(titleMinimumText(`${prefix} continued`)).toBe(`${prefix}…`);
  });

  it.each(['e\u0301', '👩🏽‍💻', '🇨🇦'])('keeps a multi-code-point twenty-fifth grapheme whole: %s', grapheme => {
    const prefix = `123456789012345678901234${grapheme}`;
    expect(titleMinimumText(prefix)).toBe(prefix);
    expect(titleMinimumText(`${prefix} continued`)).toBe(`${prefix}…`);
  });
});

it('displays the board stem in board, chat, graph and version titles', () => {
  const state: WindowState = {
    token: 'document', sequence: 1, revision: 0, generation: 0, activityVersion: 0,
    board: emptyBoard(), loadKind: 'initial', filename: 'Notes.whiteboard.Draft.WHITEBOARD',
    dirty: false, saving: false, diskIssue: null, saveError: null, canUndo: false,
  };
  const view = { token: state.token };
  const title = 'Notes.whiteboard.Draft';
  expect(paneTitle(view, state)).toBe(title);
  expect(paneTitle({ ...view, tool: 'chat' }, state)).toBe(`Chat: ${title}`);
  expect(paneTitle({ ...view, tool: 'graph' }, state)).toBe(`Local graph · ${title}`);
  const snapshot = { ...view, id: 1, name: 'First pass', frame: 1, board: state.board };
  expect(paneTitle({ ...view, snapshot }, state)).toBe(`${title} · First pass`);
  expect(paneTitle({ ...view, tool: 'chat' }, { ...state, filename: null })).toBe('Chat: Untitled');
});

it('uses an escaped owner path for subwhiteboard and chat captions', () => {
  const board = emptyBoard();
  const child = emptyBoard();
  const label = 'Owner "quoted"/part\\end';
  board.boxes.owner = { x: 0, y: 0, text: label + '\nignored', subboard: child };
  child.boxes.inner = { x: 0, y: 0, text: '' };
  const state: WindowState = {
    token: 'document', sequence: 1, revision: 0, generation: 0, activityVersion: 0,
    board, loadKind: 'initial', filename: 'Study.whiteboard', dirty: false, saving: false, diskIssue: null,
    saveError: null, canUndo: false,
  };
  const path = ['owner', 'inner'];
  const title = `Study/${JSON.stringify(label)}/"inner"`;
  expect(paneTitle({ token: 'document', tool: 'subwindow', ownerPath: path }, state)).toBe(title);
  expect(paneTitle({ token: 'document', tool: 'chat', targetPath: path }, state)).toBe(`Chat: ${title}`);
});
