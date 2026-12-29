import { link, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BoardFile, type OpenFile } from '../../src/main/board-file';
import { HistorySession } from '../../src/main/history-session';
import { isIsolatedV2Profile, readWorkspace, reopenWorkspace, saveWorkspace, clampWorkspaceBounds } from '../../src/main/workspace-session';
import { serializeBoard, type Board, type LegacyBoard } from '../../src/shared/board';
import type { RemovedLegacyEdge } from '../../src/shared/board-topology';
import { checkedWorkspaceLayout, workspaceForBindings, type WorkspaceSession } from '../../src/shared/workspace-session';
import { firstPane, leafIds, metrics, resizePane, splitPane, type Layout } from '../../src/shared/pane-layout';

const board = (text: string): Board => ({ schemaVersion: 1, boxes: { a: { x: 32, y: 48, text } }, arrows: {} });
const twoPanes = resizePane(splitPane(firstPane, 'main', 'second', 'right')!, 'split-second', .63);
let dir: string;

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'whiteboard-workspace-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('last workspace', () => {
  it('preserves chat attachment and view state when reconciling a layout with live bindings', () => {
    const layout: WorkspaceSession['layout'] = {
      root: twoPanes, active: 'second', panes: [
        { id: 'main', document: 'shared', kind: 'board', camera: { x: 12, y: 30, scale: .75 }, selection: ['a'] },
        { id: 'second', document: 'shared', kind: 'chat', source: 'main' },
      ],
    };
    const bindings = new Map([['main', 'shared'], ['second', 'shared']]);
    expect(workspaceForBindings(layout, bindings)).toEqual(checkedWorkspaceLayout(layout));

    // Main can finish replacing the source while the old renderer unloads.
    bindings.set('main', 'new-document');
    bindings.set('alternate', 'shared');
    const recovered = workspaceForBindings(layout, bindings)!;
    expect(recovered.active).toBe('second');
    expect(recovered.panes).toMatchObject([
      { id: 'main', document: 'new-document', kind: 'board', camera: undefined, selection: undefined },
      { id: 'second', document: 'shared', kind: 'chat', source: 'alternate' },
      { id: 'alternate', document: 'shared', kind: 'board' },
    ]);
    expect(layout.panes[1].source).toBe('main');

    bindings.delete('second');
    bindings.delete('alternate');
    expect(workspaceForBindings(recovered, bindings)).toMatchObject({
      root: firstPane, active: 'main', panes: [{ id: 'main' }],
    });
  });

  it('preserves an unbalanced 4 by 4 split tree and a zero version frame', () => {
    let root: Layout = firstPane;
    for (const [i, axis] of (['x', 'x', 'x', 'y', 'y', 'y'] as const).entries()) {
      root = { kind: 'split', id: `split-${i}`, axis, ratio: .31 + i * .07,
        a: root, b: { kind: 'leaf', id: `side-${i}` } };
    }
    expect(metrics(root)).toEqual({ cols: 4, rows: 4, depth: 6 });
    const layout = checkedWorkspaceLayout({ root, active: 'main', panes: leafIds(root).map(id => ({
      id, document: 'shared', kind: id === 'main' ? 'version' : 'board', version: { id: 1, frame: 0 },
    })) });
    expect(layout?.root).toEqual(root);
    expect(layout?.panes[0]).toMatchObject({ id: 'main', kind: 'version', version: { id: 1, frame: 0 } });
  });

  it('normalizes duplicate chats and repairs their source only within the assigned path', () => {
    const token = 'doc';
    const root = splitPane(splitPane(splitPane(firstPane, 'main', 'legacy', 'right')!,
      'main', 'child', 'bottom')!, 'legacy', 'duplicate', 'bottom')!;
    const layout = checkedWorkspaceLayout({ root, active: 'child', panes: [
      { id: 'main', document: token, kind: 'board' },
      { id: 'legacy', document: token, kind: 'chat' },
      { id: 'child', document: token, kind: 'chat', targetPath: ['owner'], source: 'main' },
      { id: 'duplicate', document: token, kind: 'chat', targetPath: ['owner'] },
    ] })!;
    const pane = (id: string) => layout.panes.find(view => view.id === id)!;
    expect(pane('legacy')).toMatchObject({ kind: 'chat', targetPath: [], source: 'main' });
    expect(pane('child')).toMatchObject({ kind: 'chat', targetPath: ['owner'], source: 'duplicate' });
    expect(pane('duplicate')).toMatchObject({ kind: 'subwindow', ownerPath: ['owner'] });
    const rebound = workspaceForBindings(layout, new Map([
      ['main', token], ['legacy', token], ['child', token],
    ]))!;
    const chat = rebound.panes.find(view => view.id === 'child');
    expect(chat?.source).toBeUndefined();
    expect(chat?.targetPath).toEqual(['owner']);
  });

  it('restores independent root and child graphs with a stable child target', () => {
    const root = splitPane(splitPane(splitPane(firstPane, 'main', 'child', 'right')!,
      'main', 'graph', 'bottom')!, 'child', 'child-graph', 'bottom')!;
    const layout = checkedWorkspaceLayout({ root, active: 'child-graph', panes: [
      { id: 'main', document: 'doc', kind: 'board' },
      { id: 'child', document: 'doc', kind: 'subwindow', ownerPath: ['owner'] },
      { id: 'graph', document: 'doc', kind: 'graph', source: 'main' },
      { id: 'child-graph', document: 'doc', kind: 'graph', source: 'child' },
    ] })!;
    expect(layout.panes.find(pane => pane.id === 'graph')).toMatchObject({
      kind: 'graph', targetPath: [], source: 'main',
    });
    expect(layout.panes.find(pane => pane.id === 'child-graph')).toMatchObject({
      kind: 'graph', targetPath: ['owner'], source: 'child',
    });
    const rebound = workspaceForBindings(layout, new Map([['main', 'doc'], ['graph', 'doc'], ['child-graph', 'doc']]));
    expect(rebound?.panes.find(pane => pane.id === 'child-graph')).toMatchObject({
      kind: 'graph', targetPath: ['owner'], source: undefined,
    });
  });

  it('ignores chat text in older snapshots and preserves the chat pane attachment', async () => {
    const path = join(dir, 'last-workspace.json');
    const completed = { id: 1, question: 'Question', answer: 'Reply' };
    await writeFile(path, JSON.stringify({
      version: 1, documents: [{ id: 'main' }], layout: {
        root: twoPanes, active: 'second', panes: [
          { id: 'main', document: 'main', kind: 'board' },
          { id: 'second', document: 'main', kind: 'chat', source: 'main' },
        ],
        chats: [{ document: 'main', state: {
          message: 'Typed text', branch: 1, branches: [[completed], [completed, { id: 2, question: 'Branch?', answer: 'Yes' }]],
          resolutions: { 1: { outcome: 'Applied', summary: ['Updated 1 box'] }, 8: { outcome: 'Applied', summary: ['Missing'] } },
          incoming: { id: 8, question: 'Running' }, queue: [{ id: 10, text: 'Must not replay' }], pendingDraft: { id: 'draft' },
        } }, { document: 'missing', state: { message: 'Foreign document' } }],
      },
    }));
    const { session, notices } = readWorkspace(dir);
    expect(notices).toEqual([]);
    expect(session?.layout).not.toHaveProperty('chats');
    const reopened = await reopenWorkspace(session!, realpath, () => {});
    expect(reopened.layout).toMatchObject({ root: twoPanes, active: 'second', panes: [
      { id: 'main', document: 'main', kind: 'board' },
      { id: 'second', document: 'main', kind: 'chat', source: 'main' },
    ] });
    saveWorkspace(dir, session!);
    expect(JSON.parse(await readFile(path, 'utf8')).layout).not.toHaveProperty('chats');
  });

  it('sanitizes duplicate leaves, bounds, invalid cameras and unrecognized view fields', () => {
    const clean = checkedWorkspaceLayout({
      root: { ...twoPanes, ratio: 3, b: { kind: 'leaf', id: 'main' } },
      active: 'second',
      panes: [{
        id: 'main', document: 'token', kind: 'version', version: { id: -4, frame: 5 },
        camera: { x: 3, y: Infinity, scale: 1 }, selection: ['a', 'a', {}], pending: 'do not keep',
      }],
    });
    expect(clean?.root).toEqual(firstPane);
    expect(clean?.active).toBe('main');
    expect(clean?.panes).toEqual([expect.objectContaining({ kind: 'board', selection: ['a'] })]);
    expect(clean?.panes[0].camera).toBeUndefined();
    expect(clean?.panes[0]).not.toHaveProperty('pending');
    const repaired = checkedWorkspaceLayout({
      active: 'second', panes: [
        { id: 'main', document: 'token', kind: 'board' },
        { id: 'second', document: 'token', kind: 'chat', source: 'main' },
      ],
    });
    expect(leafIds(repaired!.root)).toEqual(['main', 'second']);
    expect(repaired?.active).toBe('second');
    expect(clampWorkspaceBounds({ x: 5000, y: -1500, w: 4000, h: 800 }, { x: -1600, y: 24, w: 1600, h: 900 }))
      .toEqual({ x: -1600, y: 24, w: 1600, h: 800 });
  });

  it('reopens canonical files from current disk bytes, shares duplicate documents and prunes missing leaves', async () => {
    const path = join(dir, 'Main.whiteboard');
    const alias = join(dir, 'Alias.whiteboard');
    await writeFile(path, serializeBoard(board('Old disk contents')));
    await link(path, alias);
    const root = splitPane(twoPanes, 'second', 'missing', 'bottom')!;
    const session: WorkspaceSession = {
      version: 1,
      layout: { root, active: 'missing', panes: [
        { id: 'main', document: 'live', kind: 'board', selection: ['a'] },
        { id: 'second', document: 'alias', kind: 'chat', source: 'main' },
        { id: 'missing', document: 'missing', kind: 'board' },
      ] },
      documents: [
        { id: 'live', path }, { id: 'alias', path: alias }, { id: 'missing', path: join(dir, 'Missing.whiteboard') },
      ],
    };
    expect(readWorkspace(dir)).toEqual({ notices: [] });
    saveWorkspace(dir, session);
    const current = serializeBoard(board('External edit'));
    await writeFile(path, current);
    const saved = readWorkspace(dir);
    const reopened = await reopenWorkspace(saved.session!, realpath, () => {});
    expect(leafIds(reopened.layout!.root)).toEqual(['main', 'second']);
    expect(reopened.layout!.root).toEqual(twoPanes);
    expect(reopened.layout!.active).toBe('main');
    expect(reopened.sources.get('live')).toBe(reopened.sources.get('alias'));
    expect(reopened.sources.get('live')?.snapshot()).toMatchObject({ board: board('External edit'), dirty: false });
    expect(reopened.notices).toEqual([expect.stringContaining('Missing.whiteboard')]);
    expect(await readFile(path, 'utf8')).toBe(current);
  });

  it('restores explicitly retained untitled content as dirty and isolates invalid recovery data', async () => {
    const file = join(dir, 'last-workspace.json');
    const session = {
      version: 1,
      layout: { root: twoPanes, active: 'main', panes: [
        { id: 'main', document: 'keep', kind: 'board' },
        { id: 'second', document: 'broken', kind: 'board' },
      ] },
      documents: [{ id: 'keep', board: board('Draft') }, { id: 'broken', board: { schemaVersion: -1 } }],
    };
    await writeFile(file, JSON.stringify(session));
    const saved = readWorkspace(dir);
    const reopened = await reopenWorkspace(saved.session!, realpath, () => {});
    expect(reopened.sources.get('keep')?.snapshot()).toMatchObject({ board: board('Draft'), dirty: true, filename: null });
    expect(reopened.layout?.root).toEqual(firstPane);
    expect(saved.notices).toContain('An untitled whiteboard could not be recovered.');
  });

  it('keeps the previous snapshot when a later snapshot exceeds the size limit', async () => {
    const session: WorkspaceSession = {
      version: 1,
      layout: { root: firstPane, active: 'main', panes: [{ id: 'main', document: 'main', kind: 'board' }] },
      documents: [{ id: 'main' }],
    };
    saveWorkspace(dir, session);
    const oversized = board('x'.repeat(32 * 1024 * 1024));
    expect(() => saveWorkspace(dir, { ...session, documents: [{ id: 'main', board: oversized }] })).toThrow(/too large/);
    expect(readWorkspace(dir).session?.documents).toEqual([{ id: 'main' }]);
  });

  it('restores only each retained untitled journal, even when their boards have identical content', async () => {
    const historyDir = join(dir, 'history');
    const current = board('Same text');
    const stage = (initial: string) => {
      const history = new HistorySession(historyDir, null, board(initial));
      history.record(current, false);
      history.record(board('Redo ' + initial), false);
      history.prepare('undo');
      history.record(current, false);
      const journal = history.flush();
      const identity = journal.prepareRecovery(current);
      return { journal, document: { id: identity.document, history: identity, board: current } };
    };
    const first = stage('First predecessor');
    const second = stage('Second predecessor');
    const session: WorkspaceSession = {
      version: 1,
      layout: { root: twoPanes, active: 'main', panes: [
        { id: 'main', document: first.document.id, kind: 'board' },
        { id: 'second', document: second.document.id, kind: 'board' },
      ] },
      documents: [first.document, second.document],
    };
    saveWorkspace(dir, session);
    for (const { journal, document } of [first, second]) { journal.retainForWorkspace(document.id); journal.close(); }

    const open = async (snapshot: WorkspaceSession) => {
      saveWorkspace(dir, snapshot);
      const reopened = await reopenWorkspace(readWorkspace(dir).session!, realpath, () => {});
      for (const source of reopened.sources.values()) {
        source.history = new HistorySession(historyDir, source.currentPath, source.snapshot().board, source.recoveredHistory);
        if (source.recoveredHistory) source.adoptRecoveredBoard(source.history.flush().currentBoard);
      }
      return reopened.sources;
    };
    const forged = { ...first.document, history: { ...first.document.history, track: second.document.history.track } };
    const swapped = { ...first.document, history: second.document.history };
    const changed = { ...first.document, board: board('Different recovery contents') };
    for (const invalid of [forged, swapped, changed]) {
      const sources = await open({ ...session, documents: [invalid, second.document] });
      const wrong = sources.get(first.document.id)!;
      const good = sources.get(second.document.id)!;
      try {
        expect(wrong.snapshot().board).toEqual(invalid.board);
        expect(wrong.history!.prepare('undo')).toBeUndefined();
        expect(good.history!.prepare('undo')).toEqual(board('Second predecessor'));
        good.history!.flush().retainForWorkspace(second.document.id);
      } finally { wrong.close(); good.close(); }
    }
    const sources = await open(session);
    try {
      for (const [entry, label] of [[first, 'First'], [second, 'Second']] as const) {
        const journal = sources.get(entry.document.id)!.history!;
        expect(journal.prepare('undo')).toEqual(board(`${label} predecessor`));
        expect(journal.prepare('redo')).toEqual(board(`Redo ${label} predecessor`));
      }
    } finally { for (const source of sources.values()) source.close(); }

    const discarded = await open(session);
    try {
      for (const source of discarded.values()) expect(source.history!.prepare('undo')).toBeUndefined();
    } finally { for (const source of discarded.values()) source.close(); }
  });

  it('deletes a staged untitled journal on ordinary close if the workspace snapshot fails to save', async () => {
    const historyDir = join(dir, 'history');
    const current = board('Draft');
    const session = new HistorySession(historyDir, null, board('Start'));
    session.record(current, false);
    const identity = session.flush().prepareRecovery(current);
    const layout: WorkspaceSession['layout'] = {
      root: firstPane, active: 'main', panes: [{ id: 'main', document: identity.document, kind: 'board' }],
    };
    expect(() => saveWorkspace(dir, { version: 1, layout, documents: [
      { id: identity.document, board: board('x'.repeat(32 * 1024 * 1024)), history: identity },
    ] })).toThrow(/too large/);
    session.close();
    const reopened = new HistorySession(historyDir, null, current, identity);
    try { expect(reopened.prepare('undo')).toBeUndefined(); }
    finally { reopened.close(); }
  });

  it('adopts the live recovered cursor after leaving without a new snapshot and preserves redo', async () => {
    const historyDir = join(dir, 'history');
    const initial = new HistorySession(historyDir, null, board('A'));
    initial.record(board('B'), false);
    initial.record(board('C'), false);
    const original = initial.flush();
    const identity = original.prepareRecovery(board('C'));
    const layout: WorkspaceSession['layout'] = {
      root: firstPane, active: 'main', panes: [{ id: 'main', document: identity.document, kind: 'board' }],
    };
    saveWorkspace(dir, { version: 1, layout, documents: [{ id: identity.document, board: board('C'), history: identity }] });
    original.retainForWorkspace(identity.document);
    initial.close();

    const open = async () => {
      const { sources } = await reopenWorkspace(readWorkspace(dir).session!, realpath, () => {});
      const source = sources.get(identity.document)!;
      source.history = new HistorySession(historyDir, null, source.snapshot().board, source.recoveredHistory);
      source.adoptRecoveredBoard(source.history.flush().currentBoard);
      return source;
    };
    const first = await open();
    const target = first.history!.prepare('undo')!;
    first.applyEditorUpdate({ ...first.snapshot(), generation: 2, active: false, board: target });
    expect(first.snapshot().board).toEqual(board('B'));

    const journal = first.history!.flush();
    const staged = journal.prepareRecovery(board('B'));
    expect(staged.document).not.toBe(identity.document);
    expect(() => saveWorkspace(dir, { version: 1, layout, documents: [
      { id: staged.document, board: board('x'.repeat(32 * 1024 * 1024)), history: staged },
    ] })).toThrow(/too large/);
    // Close the connection while leaving the last successful workspace snapshot in place.
    journal.retainForWorkspace(identity.document);
    first.close();

    const reopened = await open();
    try {
      expect(reopened.snapshot()).toMatchObject({ board: board('B'), dirty: true });
      expect(reopened.history!.prepare('redo')).toEqual(board('C'));
      expect(reopened.history!.prepare('undo')).toEqual(board('A'));
    } finally { reopened.close(); }
  });
});

it('preserves the mixed workspace snapshot when an embedded v2 board is gated for editing', async () => {
  const session: WorkspaceSession = {
    version: 1,
    documents: [
      { id: 'v1', board: board('Legacy') },
      { id: 'v2', board: { schemaVersion: 2, boxes: {}, arrows: {} } },
    ],
    layout: {
      root: twoPanes, active: 'second', panes: [
        { id: 'main', document: 'v1', kind: 'board' },
        { id: 'second', document: 'v2', kind: 'board' },
      ],
    },
  };
  saveWorkspace(dir, session);
  const stored = readWorkspace(dir);
  expect(stored.session?.documents).toEqual(session.documents);
  const reopened = await reopenWorkspace(stored.session!, async path => path, () => {});
  expect(reopened.sources.size).toBe(0);
  expect(reopened.layout).toBeUndefined();
  expect(reopened.preserveSnapshot).toBe(true);
  expect(reopened.notices).toEqual([expect.stringMatching(/recovery snapshot is preserved/)]);
});

it('backs up and migrates the recovered untitled journal with raw nested markers, then reopens v2 as-is', async () => {
  const initial: LegacyBoard = {
    schemaVersion: 1,
    boxes: { a: { x: 0, y: 0, text: 'Legacy A' }, b: { x: 10, y: 10, text: 'B' } },
    arrows: { ab: { from: 'a', to: 'b' }, ba: { from: 'b', to: 'a' } },
  };
  const nested: LegacyBoard = { ...initial, boxes: { ...initial.boxes, a: { ...initial.boxes.a, subboard: initial } } };
  const journal = new HistorySession(join(dir, 'history'), null, nested);
  const scope = journal.scope(['a']).flush();
  scope.named('Nested legacy marker');
  const marker = scope.list().find(entry => entry.name === 'Nested legacy marker')!;
  const identity = journal.prepareRecovery(nested);
  const latest = { ...nested, boxes: { ...nested.boxes, a: { ...nested.boxes.a, text: 'Latest A' } } };
  journal.record(latest, false);
  journal.retainForWorkspace(identity);
  journal.close();

  const workspace = (document: WorkspaceSession['documents'][number]): WorkspaceSession => ({
    version: 1, documents: [document],
    layout: { root: firstPane, active: 'main', panes: [{ id: 'main', document: document.id, kind: 'board' }] },
  });
  const file = join(dir, 'last-workspace.json');
  saveWorkspace(dir, workspace({ id: identity.document, board: nested, history: identity }));
  const original = await readFile(file);
  const saved = readWorkspace(dir, true);
  const mode = {
    userData: dir, digest: saved.digest,
    open: async () => { throw new Error('Expected an untitled document.'); },
    notice: (_source: BoardFile, removed: RemovedLegacyEdge[], backup?: string) => JSON.stringify({ removed, backup }),
  };
  const restored = await reopenWorkspace(saved.session!, async path => path, () => {}, mode);
  const document = restored.sources.get(identity.document)!;
  try {
    const notice = JSON.parse(restored.notices[0]);
    expect(notice.removed).toEqual([
      { scopePath: [], arrowId: 'ba', reason: 'reverse-pair' },
      { scopePath: ['a'], arrowId: 'ba', reason: 'reverse-pair' },
    ]);
    expect(await readFile(notice.backup)).toEqual(original);
    expect(await readFile(file)).toEqual(original);
    const converted = document.snapshot().board;
    expect(converted).toMatchObject({ schemaVersion: 2, boxes: { a: { text: 'Latest A' } } });
    expect(document.history!.scope(['a']).flush().preview(marker.id)).toEqual(initial);
    expect(document.history!.prepare('undo')).toBeUndefined();
    const recovery = document.history!.prepareRecovery(converted);
    document.history!.retainForWorkspace(recovery);
    await writeFile(file, original.toString() + ' ');
    expect(() => saveWorkspace(dir, workspace({ id: recovery.document, board: converted, history: recovery }),
      restored.migrationDigest)).toThrow(/changed/);
    expect(await readFile(file, 'utf8')).toBe(original.toString() + ' ');
    await writeFile(file, original);
    saveWorkspace(dir, workspace({ id: recovery.document, board: converted, history: recovery }), restored.migrationDigest);
    const savedV2 = readWorkspace(dir, true);
    const reopened = await reopenWorkspace(savedV2.session!, async path => path, () => {}, { ...mode, digest: savedV2.digest });
    const active = reopened.sources.get(recovery.document)!;
    try {
      expect(active.snapshot().board).toEqual(converted);
      expect(reopened.notices).toEqual([]);
      expect(active.recoveredHistory).toEqual(recovery);
    } finally { active.close(); }
  } finally { document.close(); }
});

it('reopens a known named v2 board exactly and refuses a v1 replacement before activation', async () => {
  const path = join(dir, 'Named.whiteboard');
  const current = { schemaVersion: 2 as const, boxes: { a: { text: 'Saved v2', x: 5, y: 7 } }, arrows: {} };
  const layout: WorkspaceSession['layout'] = {
    root: firstPane, active: 'main', panes: [{ id: 'main', document: 'named', kind: 'board' }],
  };
  await writeFile(path, serializeBoard(current));
  saveWorkspace(dir, { version: 1, layout, documents: [{ id: 'named', path, boardFormat: 2 }] });
  const saved = readWorkspace(dir, true);
  expect(saved.session?.documents).toEqual([{ id: 'named', path, boardFormat: 2 }]);
  const copies: number[] = [];
  const mode = {
    userData: dir, digest: saved.digest,
    open: async (file: OpenFile) => {
      copies.push(file.revision.board.schemaVersion);
      return BoardFile.openActive(file, () => {});
    },
    notice: () => { throw new Error('Expected no migration notice.'); },
  };
  const reopened = await reopenWorkspace(saved.session!, async name => name, () => {}, mode);
  const active = reopened.sources.get('named')!;
  try {
    expect(active.snapshot().board).toEqual(current);
    expect(active.diskFormat).toBe(2);
  } finally { active.close(); }

  const replacement = serializeBoard(board('Unexpected v1'));
  await writeFile(path, replacement);
  const rejected = await reopenWorkspace(saved.session!, async name => name, () => {}, mode);
  expect(rejected.notices).toEqual([expect.stringMatching(/expected a version 2 whiteboard/)]);
  expect(rejected.sources.size).toBe(0);
  expect(copies).toEqual([2]);
  expect(await readFile(path, 'utf8')).toBe(replacement);
  expect(await readdir(dir)).toEqual(expect.arrayContaining(['last-workspace.json', 'Named.whiteboard']));
  expect(await readdir(dir)).not.toContain('history');
});

it('accepts an already-created canonical profile only below the temporary root', async () => {
  const temporary = join(dir, 'temporary');
  const profile = join(temporary, 'profile');
  const sibling = join(dir, 'temporary-sibling');
  await mkdir(profile, { recursive: true });
  await mkdir(sibling);
  await symlink(sibling, join(temporary, 'escape'));
  await symlink(join(sibling, 'missing'), join(temporary, 'dangling'));
  const canonical = await realpath(profile);
  expect(isIsolatedV2Profile(canonical, temporary)).toBe(true);
  expect(isIsolatedV2Profile(join(temporary, 'fresh-profile'), temporary)).toBe(true);
  expect(isIsolatedV2Profile('', temporary)).toBe(false);
  expect(isIsolatedV2Profile(temporary, temporary)).toBe(false);
  expect(isIsolatedV2Profile(sibling, temporary)).toBe(false);
  expect(isIsolatedV2Profile(join(temporary, 'escape'), temporary)).toBe(false);
  expect(isIsolatedV2Profile(join(temporary, 'dangling'), temporary)).toBe(false);
});
