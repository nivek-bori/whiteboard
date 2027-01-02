import { HistorySession } from './history-session';
import { historyIpc, type HistoryStep } from '../shared/board-history';
import type { ModelChoice } from '../shared/model-choice';
import { currentChatProvider } from './chat-provider';
import { app, BrowserWindow, dialog, Menu, powerMonitor, screen } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron';
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { fileActions, initialPaneId, ipc, isPaneId } from '../shared/ipc';
import type { EditorCommand, EditorRequest, EditorResult, EditorUpdate, FileAction, NativeEdit, ReloadResponse, WindowState } from '../shared/ipc';
import { initWorkspaceShell, workspaceWindowOptions } from './workspace-shell';
import { initBoardLibrary } from './board-library';
import { initCodexChat } from './codex-chat';
import { isChatBoardPath } from '../shared/codex-chat';
import { BoardFile, errorMessage, readBoardFile, whiteboardFilename } from './board-file';
import { canonicalDestination, isSameFile, PaneDocuments } from './pane-documents';
import { firstPane } from '../shared/pane-layout';
import { checkedWorkspaceLayout, workspaceForBindings, type WorkspaceSession, type WorkspaceDocument, type WorkspaceLayout, type WorkspaceStart } from '../shared/workspace-session';
import { boardAtPath, setBoardAtPath } from '../shared/subboard';
import { imageIds } from '../shared/board-image';
import { persistImages } from './image-store';
import { clampWorkspaceBounds, readWorkspace, reopenWorkspace } from './workspace-session';
import type { WindowEditors } from './window-editors';
import { parseBoard } from '../shared/board';
import { closeWindowShortcut } from '../shared/workspace-shell';

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

interface WorkspaceWindowOptions {
  saved: ReturnType<typeof readWorkspace>;
  coldLaunch: boolean;
  backgroundTest: boolean;
  models: { current(): ModelChoice };
  activeWindow(): BrowserWindow | null;
  activate(window: BrowserWindow): void;
  isQuitting(): boolean;
  quitRequested(): boolean;
  newWindow(): void;
  openWindow(path: string): Promise<boolean>;
  saveClosedWorkspace(session: WorkspaceSession): void;
  windowClosing(): void;
  findOpenFile(path: string, except?: BoardFile): Promise<{ source: BoardFile; window: BrowserWindow; focus(): void } | undefined>;
  editors: WindowEditors;
  publishDocument(source: BoardFile): void;
  hasOtherViews(source: BoardFile, window: BrowserWindow | null, includingClosing?: boolean): boolean;
  finishDocument(source: BoardFile): Promise<boolean>;
  queueFileAction<T>(operation: () => Promise<T>): Promise<T>;
}

export function createWorkspaceWindow(options: WorkspaceWindowOptions) {
  let window: BrowserWindow | null = null;
  let rendererReady = false;
  let workspaceWasReady = false;
  let startup: Promise<void> | undefined;
  let currentLayout: WorkspaceLayout | undefined;
  let startupNotices: string[] = [];
  const savedWorkspace = options.saved;
  let editingTitle = false;
  let sequence = 0;
  let resumePreparedClose: (() => void) | undefined;
  let preparedSession: WorkspaceSession | undefined;
  let retainPrepared: (() => void) | undefined;
  let validateClose = () => true;
  let nextRequest = 0;
  let actionQueue = Promise.resolve();
  let closingWindow = false;
  let workspaceShell: ReturnType<typeof initWorkspaceShell>;
  let library: ReturnType<typeof initBoardLibrary>;
  let chat: ReturnType<typeof initCodexChat>;
  const cataloguedPaths = new Map<string, string>();
  const documents = new PaneDocuments(releaseDocument);

  interface LivePane {
    id: string;
    source: BoardFile;
  }

  const editorRequests = new Map<number, { token: string; resolve: (result: EditorResult | null) => void }>();
  const filters = [{ name: 'Whiteboard', extensions: ['whiteboard'] }];

  function state(source: BoardFile): WindowState {
    return { ...source.snapshot(), sequence, historyFrame: source.history?.frame, canUndo: source.history?.canUndo ?? false };
  }

  function updateWindowTitle() {
    const target = window;
    if (!target || target.isDestroyed()) return;
    const view = documents.active()?.snapshot();
    target.setTitle(view ? view.filename?.replace(/\.whiteboard$/i, '') || 'Untitled' : 'Whiteboard');
  }

  function publish(source: BoardFile, replacedPane?: string): WindowState {
    const target = window;
    if (!target || target.isDestroyed() || documents.document(source.token) !== source) return state(source);
    if (source.currentPath && source.currentPath !== cataloguedPaths.get(source.token)) {
      cataloguedPaths.set(source.token, source.currentPath);
      library.remember(source.currentPath);
      library.refresh();
    }
    sequence += 1;
    const view = state(source);
    if (documents.active() === source) updateWindowTitle();
    if (rendererReady) {
      if (replacedPane) target.webContents.send(ipc.paneReplace, { paneId: replacedPane, state: view });
      target.webContents.send(ipc.state, view);
    }
    return view;
  }

  function bindDocument(paneId: string, source: BoardFile, replace = false): WindowState {
    if (!source.history) {
      const history = new HistorySession(join(app.getPath('userData'), 'history'),
        source.currentPath, source.snapshot().board, source.recoveredHistory);
      source.history = history;
      try {
        if (source.recoveredHistory) source.adoptRecoveredBoard(history.recoverBoard());
        else history.flush();
      } catch { /* Snapshot exposes the error; Retry reopens the journal. */ }
      source.startWatching();
    }
    documents.bind(paneId, source);
    return publish(source, replace ? paneId : undefined);
  }

  function releaseDocument(source: BoardFile) {
    chat.reset(source.token);
    cataloguedPaths.delete(source.token);
    releaseEditorRequests(source.token);
    if (window) options.editors.detach(source, window.id);
    try { if (!options.hasOtherViews(source, window, true)) source.close(); }
    catch (error) { dialog.showErrorBox('Couldn’t close board history', errorMessage(error)); }
  }

  function replacementPane(): LivePane | undefined {
    const id = documents.replacementPaneId;
    const source = id && documents.pane(id);
    return source ? { id, source } : undefined;
  }

  function trusted(event: IpcMainEvent | IpcMainInvokeEvent) {
    return window !== null && !window.isDestroyed() && event.sender === window.webContents &&
      event.senderFrame === window.webContents.mainFrame;
  }

  function requestRenderer(
    source: BoardFile,
    command: EditorCommand | 'finish' | 'allow-use-disk' | 'capture-workspace',
  ): Promise<EditorResult | null> {
    const target = window;
    if (!target || target.isDestroyed() || !rendererReady || documents.document(source.token) !== source) return Promise.resolve(null);
    const timeoutMs = 5000;
    const request: EditorRequest = {
      ...(typeof command === 'string' ? { action: command } : command),
      id: ++nextRequest, token: source.token, expiresAt: Date.now() + timeoutMs,
    };
    return new Promise((fulfill) => {
      const timer = setTimeout(() => {
        editorRequests.delete(request.id);
        fulfill(null);
      }, timeoutMs);
      editorRequests.set(request.id, {
        token: source.token,
        resolve: (result) => {
          clearTimeout(timer);
          fulfill(result);
        },
      });
      target.webContents.send(ipc.editor, request);
    });
  }

  async function requestEditor(source: BoardFile, command: EditorCommand | 'finish' | 'allow-use-disk') {
    if (command === 'finish' || (typeof command !== 'string' && command.action === 'finish')) {
      return options.finishDocument(source);
    }
    return (await requestRenderer(source, command))?.allowed === true;
  }

  function releaseEditorRequests(token?: string) {
    for (const [id, request] of editorRequests) {
      if (token !== undefined && request.token !== token) continue;
      editorRequests.delete(id);
      request.resolve(null);
    }
  }

  function enqueue<T>(operation: () => Promise<T>, closing = false): Promise<T | undefined> {
    return queueFileAction(operation, closing).catch((error: unknown) => {
      const target = window;
      if (target && !target.isDestroyed()) {
        dialog.showErrorBox('Whiteboard', errorMessage(error));
      }
      return undefined;
    });
  }

  async function isOpenDestination(source: BoardFile, path: string) {
    if (!await options.findOpenFile(path, source)) return false;
    source.reportSaveError('Choose a different path. This whiteboard is already open in another pane or window.');
    return true;
  }

  async function chooseDestination(source: BoardFile, copy: boolean, renameFilename?: string): Promise<boolean> {
    const target = window;
    if (!target || target.isDestroyed()) return false;
    const current = source.currentPath;
    const originalName = current ? basename(current, extname(current)) : 'Untitled';
    const defaultName = renameFilename ?? `${originalName}${copy ? ' Copy' : ''}.whiteboard`;

    while (documents.document(source.token) === source && !target.isDestroyed()) {
      const choice = await dialog.showSaveDialog(target, {
        title: copy ? 'Save a Copy' : 'Save Whiteboard',
        defaultPath: current ? join(dirname(current), defaultName) : defaultName,
        filters,
      });
      if (choice.canceled || !choice.filePath) return false;
      try {
        let path = await canonicalDestination(choice.filePath);
        if (current && await isSameFile(path, current)) {
          if (copy) {
            source.reportSaveError('Choose a different path to preserve the original whiteboard.');
            continue;
          }
          path = current;
        }
        if (await isOpenDestination(source, path)) {
          if (renameFilename) return false;
          continue;
        }
        const destination = await source.prepareDestination(path);
        if (renameFilename && destination.expected.digest !== null) {
          throw new Error('Choose an unused filename to save this whiteboard.');
        }
        // A second confirmation ties permission to the exact existing bytes.
        // The native Save dialog may already have asked for general permission.
        if (destination.expected.digest !== null && path !== current) {
          const overwrite = await dialog.showMessageBox(target, {
            type: 'warning',
            message: `Replace “${basename(path)}”?`,
            detail: 'Saving this whiteboard will replace the existing file.',
            buttons: ['Replace', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
          });
          if (overwrite.response !== 0) continue;
        }
        if (await isOpenDestination(source, path)) continue;
        const result = await source.saveTo(destination);
        if (result === 'destination-changed' && !renameFilename) continue;
        return result === 'saved';
      } catch (error) {
        source.reportSaveError(error);
        return false;
      }
    }
    return false;
  }

  async function saveDocument(source: BoardFile, asCopy = false) {
    if (asCopy || !source.currentPath) return chooseDestination(source, asCopy);
    return (await source.save()) === 'saved';
  }

  type LeaveDecision = 'clean' | 'discard' | 'recover';

  async function prepareLeave(source: BoardFile, recoverUntitled = false): Promise<LeaveDecision | false> {
    const target = window;
    if (!target || target.isDestroyed()) return false;
    if (!options.quitRequested() && options.hasOtherViews(source, target)) {
      return (await requestRenderer(source, 'finish'))?.allowed === true && 'clean';
    }
    const finish: EditorCommand = { action: 'finish' };
    if (!await requestEditor(source, finish)) return false;
    await source.observe();
    if (!source.dirty) {
      if (!source.history?.error) return 'clean';
      try { source.history.flush(); return 'clean'; } catch (error) {
        const answer = await dialog.showMessageBox(target, {
          type: 'warning', message: 'Leave without saving the remaining version history?',
          detail: errorMessage(error), buttons: ['Keep Editing', 'Leave Without History'], defaultId: 0, cancelId: 0,
        });
        return answer.response === 1 && 'clean';
      }
    }

    const copy = source.snapshot().diskIssue !== null;
    const untitled = recoverUntitled && source.currentPath === null;
    const canRecover = untitled && await persistImages(imageIds(source.snapshot().board));
    const response = await dialog.showMessageBox(target, {
      type: 'warning',
      message: `Save changes to “${source.snapshot().filename ?? 'Untitled'}”?`,
      detail: copy ? 'Save a copy to preserve the changes on disk.' : canRecover
        ? 'Keep in Workspace reopens this untitled whiteboard next time. Discarding loses your unsaved edits.'
        : untitled
          ? 'Some images couldn’t be stored on this Mac, so this whiteboard can’t be kept in the workspace. Save it to a file to keep them.'
          : 'Discarding will lose your unsaved edits.',
      buttons: [copy ? 'Save a Copy…' : 'Save', 'Discard', 'Cancel', ...(canRecover ? ['Keep in Workspace'] : [])],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (response.response === 1) return 'discard';
    if (canRecover && response.response === 3) return 'recover';
    if (response.response !== 0 || !await saveDocument(source, copy)) return false;
    // An edit can arrive while an asynchronous write is finishing.
    if (!await requestEditor(source, finish)) return false;
    return source.dirty ? prepareLeave(source, recoverUntitled) : 'clean';
  }

  async function openablePath(path: string, catalog: boolean) {
    const canonical = await realpath(path);
    if (catalog && canonical !== path) throw new Error('This catalog entry has moved.');
    if (!(await stat(canonical)).isFile()) throw new Error('Choose a whiteboard file.');
    await access(canonical, constants.R_OK);
    return canonical;
  }

  async function openPath(path: string, pane = replacementPane(), catalog = false): Promise<boolean> {
    if (!pane || documents.pane(pane.id) !== pane.source) return false;
    const { id, source } = pane;
    try {
      const absolute = await openablePath(path, catalog);
      const existing = (await options.findOpenFile(absolute))?.source;
      if (existing === source) {
        await source.observe();
        return true;
      }

      if (!existing) await readBoardFile(absolute);
      return await leavePane(pane, async () => {
        const destination = await openablePath(path, catalog);
        const next = (await options.findOpenFile(destination))?.source ?? new BoardFile(await readBoardFile(destination), options.publishDocument);
        if (next !== source) bindDocument(id, next, true);
        return true;
      });
    } catch (error) {
      await showOpenError(path, error);
      return false;
    }
  }

  async function attachPath(path: string, paneId: string): Promise<WindowState> {
    if (!rendererReady || documents.pane(paneId) || documents.size === 0) throw new Error('This pane is unavailable.');
    const absolute = await openablePath(path, true);
    const source = (await options.findOpenFile(absolute))?.source ?? new BoardFile(await readBoardFile(absolute), options.publishDocument);
    return bindDocument(paneId, source);
  }

  async function showOpenError(path: string, error: unknown) {
    const target = window;
    if (!target || target.isDestroyed()) return;
    await dialog.showMessageBox(target, {
      type: 'error',
      message: `Couldn’t open “${basename(path)}”`,
      detail: errorMessage(error),
      buttons: ['OK'],
    });
  }

  async function useDisk(source: BoardFile) {
    const target = window;
    if (!target || target.isDestroyed() || !source.hasConflict ||
        !await requestEditor(source, 'allow-use-disk')) return;
    if (options.editors.active(source, target.id)) {
      await dialog.showMessageBox(target, { message: 'Finish editing this board in the other window first.' });
      return;
    }
    const confirmed = source.snapshot();
    const choice = await dialog.showMessageBox(target, {
      type: 'warning',
      message: 'Use the version on disk?',
      detail: 'This will discard your local changes, including any draft text.',
      buttons: ['Use Disk Version', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (choice.response === 0 && await requestEditor(source, 'allow-use-disk')) {
      await source.useDisk(confirmed);
    }
  }

  async function perform(action: FileAction, source: BoardFile | undefined, pane: LivePane | undefined) {
    const target = window;
    if (!target || target.isDestroyed() || (source && documents.document(source.token) !== source)) return;
    if (action === 'close') return closeWindow(target);
    if (!source) return;
    switch (action) {
      case 'new':
        if (!pane || pane.source !== source) return;
        await leavePane(pane, async () => {
          bindDocument(pane.id, new BoardFile(null, options.publishDocument), true);
          return true;
        });
        break;
      case 'open': {
        if (!pane || pane.source !== source || documents.pane(pane.id) !== source) return false;
        const choice = await dialog.showOpenDialog(target, { filters, properties: ['openFile'] });
        return !choice.canceled && Boolean(choice.filePaths[0]) && await options.openWindow(choice.filePaths[0]);
      }
      case 'use-disk':
        await useDisk(source);
        break;
      case 'save':
      case 'save-as':
      case 'copy':
      case 'retry':
        if (!await requestEditor(source, 'finish')) break;
        if (action === 'retry') {
          if (source.retryDestination) {
            if (await isOpenDestination(source, source.retryDestination.path) || await source.retry() === 'destination-changed') {
              await chooseDestination(source, source.hasConflict);
            }
          } else if (source.currentPath) {
            await source.retry();
          } else {
            await chooseDestination(source, false);
          }
        } else if (action === 'save-as') {
          await chooseDestination(source, source.snapshot().diskIssue !== null);
        } else {
          await saveDocument(source, action === 'copy');
        }
        break;
    }
  }

  async function leavePane({ id, source }: LivePane, onLeave: () => Promise<boolean>): Promise<boolean> {
    if (documents.pane(id) !== source) return false;
    if (!documents.isLastView(source) || options.hasOtherViews(source, window)) {
      return (await requestRenderer(source, 'finish'))?.allowed === true && onLeave();
    }
    return leaveDocuments([source], onLeave);
  }

  interface PreparedLeave {
    decision: LeaveDecision;
    generation: number;
    activityVersion: number;
  }

  async function leaveDocuments(
    sources: BoardFile[],
    onLeave: (prepared: ReadonlyMap<BoardFile, PreparedLeave>) => boolean | Promise<boolean>,
    closingWorkspace = false,
  ): Promise<boolean> {
    const target = window;
    const resumeAutosave = sources.map(source => source.pauseAutosave());
    let left = false;
    try {
      const prepared = new Map<BoardFile, PreparedLeave>();
      for (const source of sources) {
        const decision = await prepareLeave(source, closingWorkspace);
        if (!decision) return false;
        const { generation, activityVersion } = source.snapshot();
        prepared.set(source, { decision, generation, activityVersion });
      }
      left = await onLeave(prepared);
      return left;
    } finally {
      // A successful window close releases its bindings asynchronously. Keep
      // autosave paused until then so a discarded edit cannot reach disk.
      if (left && closingWorkspace) resumePreparedClose = () => { for (const resume of resumeAutosave) resume(); };
      if (left && closingWorkspace && !options.quitRequested()) {
        sources.forEach((source, index) => { if (options.hasOtherViews(source, target)) resumeAutosave[index](); });
      }
      if (!left || !closingWorkspace) {
        for (const resume of resumeAutosave) resume();
        if (target && !target.isDestroyed()) target.webContents.send(ipc.workspaceCaptureCancelled);
      }
    }
  }

  async function leaveWorkspace(target: BrowserWindow, close: (session?: WorkspaceSession, retain?: () => void) => boolean) {
    if (!workspaceWasReady) {
      validateClose = () => !workspaceWasReady;
      return close(savedWorkspace.session, () => {
        for (const source of documents.all()) {
          if (source.recoveredHistory) source.history?.retainForWorkspace(source.recoveredHistory);
        }
      });
    }
    return leaveDocuments(documents.all(), async prepared => {
      const source = documents.active() ?? documents.all()[0];
      if (!source) return false;
      const result = await requestRenderer(source, 'capture-workspace');
      const layout = result?.allowed === true && checkedWorkspaceLayout(result.workspace);
      if (!layout || layout.panes.length !== documents.size ||
          layout.panes.some(pane => documents.pane(pane.id)?.token !== pane.document)) {
        throw new Error('Couldn’t capture the current workspace. Finish arranging your panes and close again.');
      }
      const saved = new Map<BoardFile, WorkspaceDocument>();
      const retained: { journal: HistorySession; history: NonNullable<BoardFile['recoveredHistory']> }[] = [];
      for (const pane of layout.panes) {
        const document = documents.pane(pane.id)!;
        let entry = saved.get(document);
        if (!entry) {
          const choice = prepared.get(document);
          const { generation, activityVersion, board } = document.snapshot();
          if (choice?.generation !== generation || choice.activityVersion !== activityVersion) {
            throw new Error('A board changed while closing the workspace. Close again to review its latest edits.');
          }
          if (document.currentPath) entry = { id: pane.id, path: document.currentPath };
          else if (choice.decision === 'recover') {
            const journal = document.history!;
            const history = journal.prepareRecovery(board);
            entry = { id: history.document, board, history };
            retained.push({ journal, history });
          } else entry = { id: pane.id };
          saved.set(document, entry);
        }
        pane.document = entry.id;
      }
      const { x, y, width: w, height: h } = target.getNormalBounds();
      const session: WorkspaceSession = { version: 1, layout, documents: [...saved.values()], bounds: { x, y, w, h } };
      validateClose = () => [...prepared].every(([document, choice]) => {
        const { generation, activityVersion } = document.snapshot();
        return choice.generation === generation && choice.activityVersion === activityVersion;
      });
      return close(session, () => {
        for (const { journal, history } of retained) journal.retainForWorkspace(history);
      });
    }, true);
  }

  async function closeWindow(target: BrowserWindow) {
    if (target !== window || target.isDestroyed() || closingWindow) return false;
    if (options.quitRequested()) return false;
    return leaveWorkspace(target, (session, retain) => {
      if (session) options.saveClosedWorkspace(session);
      retain?.();
      closingWindow = true;
      options.windowClosing();
      chat.reset();
      target.close();
      return true;
    });
  }

  function menuAction(action: FileAction) {
    return () => {
      const target = window;
      if (!target || editingTitle || options.quitRequested()) return;
      if (action === 'close') {
        void enqueue(() => closeWindow(target));
        return;
      }
      const pane = replacementPane();
      const source = documents.active();
      // Queue New/Open against the captured pane. Its previous file may
      // already have been replaced by an earlier command in this queue.
      void enqueue(async () => {
        if (target !== window) return;
        if (pane && (action === 'open' || action === 'new')) {
          const current = documents.pane(pane.id);
          if (current) await perform(action, current, {id:pane.id, source:current});
        } else await perform(action, source, pane);
      });
    };
  }

  function sendEdit(action: NativeEdit['action'], holdId?: string) {
    if (rendererReady && window && !window.isDestroyed()) {
      const edit: NativeEdit = { action, paneId: documents.focusedPaneId, ...(holdId === undefined ? {} : { holdId }) };
      window.webContents.send(ipc.edit, edit);
    }
  }

  function installMenu() {
    if (options.activeWindow() !== window) return;
    const template: MenuItemConstructorOptions[] = [
      {
        label: 'File',
        submenu: [
          workspaceShell.newItem(menuAction('new')),
          { label: 'New Window', accelerator: 'CommandOrControl+Shift+N', click: () => options.newWindow() },
          { label: 'Open…', accelerator: 'CommandOrControl+O', click: menuAction('open') },
          workspaceShell.switcherItem(),
          { label: 'Add Folder…', click: () => { void enqueue(() => library.addFolder()); } },
          { type: 'separator' },
          { label: 'Save', accelerator: 'CommandOrControl+S', click: menuAction('save') },
          { label: 'Save As…', accelerator: 'CommandOrControl+Shift+S', click: menuAction('save-as') },
          { type: 'separator' },
          workspaceShell.closePaneItem(),
          { label: 'Close Window', accelerator: closeWindowShortcut, click: () => window?.close() },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { label: 'Undo', accelerator: 'CommandOrControl+Z', click: () => sendEdit('undo') },
          { label: 'Redo', accelerator: 'CommandOrControl+Shift+Z', click: () => sendEdit('redo') },
          { type: 'separator' },
          ...workspaceShell.clipboardItems(), { role: 'selectAll' },
          ...workspaceShell.objectItems(),
        ],
      },
      {
        label: 'View',
        submenu: workspaceShell.viewItems(),
      },
      {
        label: 'Window',
        role: 'windowMenu',
        submenu: [{ role: 'minimize', accelerator: 'CommandOrControl+M' }, { role: 'front' }],
      },
    ];
    if (process.platform === 'darwin') template.unshift({
      role: 'appMenu',
      submenu: [
        { role: 'about' }, { type: 'separator' }, workspaceShell.settingsItem(), { type: 'separator' },
        { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' },
        { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
      ],
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  async function restoreWorkspace(target: BrowserWindow, saved: ReturnType<typeof readWorkspace>) {
    const reopened = saved.session && await reopenWorkspace(structuredClone(saved.session), path => openablePath(path, false),
      options.publishDocument, async path => (await options.findOpenFile(path))?.source);
    if (target !== window || target.isDestroyed()) throw new Error('Whiteboard renderer unavailable.');
    const notices = [...saved.notices, ...(reopened?.notices ?? [])];
    const layout: WorkspaceStart['layout'] = reopened?.layout ?? {
      root: firstPane, active: initialPaneId, panes: [{ id: initialPaneId, document: initialPaneId, kind: 'board' as const }],
    };
    const sources = reopened?.layout ? reopened.sources : new Map([[initialPaneId, new BoardFile(null, options.publishDocument)]]);
    for (const pane of layout.panes) {
      const source = sources.get(pane.document)!;
      pane.document = source.token;
      bindDocument(pane.id, source);
    }

    if (target !== window || target.isDestroyed()) throw new Error('Whiteboard renderer unavailable.');
    currentLayout = layout;
    startupNotices = notices;
  }

  function workspaceView(layout: WorkspaceLayout, notices: string[]): WorkspaceStart {
    const versions: WorkspaceStart['versions'] = [];
    for (const pane of layout.panes) {
      if (pane.kind !== 'version' || !pane.version) continue;
      const source = documents.pane(pane.id)!;
      try {
        const history = source.history!.scope(pane.ownerPath ?? []).flush();
        const marker = history.version(pane.version.id);
        if (!marker || marker.frame !== pane.version.frame) throw new Error('Version unavailable.');
        versions.push({ pane: pane.id, name: marker.name, board: history.preview(marker.id) });
        pane.version = { id: marker.id, frame: marker.frame };
      } catch {
        notices.push(`A version of “${source.snapshot().filename ?? 'Untitled'}” is no longer available.`);
        pane.kind = pane.ownerPath ? 'subwindow' : 'board';
        delete pane.version;
        delete pane.camera;
        delete pane.selection;
      }
    }
    for (const pane of layout.panes) {
      if (pane.kind !== 'subwindow') continue;
      const boards = layout.panes.filter(view => view.document === pane.document &&
        view.kind !== 'chat' && view.kind !== 'graph' && view.kind !== 'version');
      pane.source = boards.find(view => view.id === pane.source)?.id ?? boards[0]?.id;
    }
    const active = layout.panes.find(pane => pane.id === layout.active)!;
    documents.focus(active.id);
    if (active.kind === 'version') documents.focus(null);
    updateWindowTitle();
    return { layout, states: documents.all().map(state), versions, notices };
  }

  function createWindow() {
    rendererReady = false;
    workspaceWasReady = false;
    startup = undefined;
    currentLayout = undefined;
    startupNotices = [];
    editingTitle = false;
    closingWindow = false;
    const bounds = savedWorkspace.session?.bounds;
    let geometry = {};
    const { workArea } = bounds
      ? screen.getDisplayMatching({ x: bounds.x, y: bounds.y, width: bounds.w, height: bounds.h })
      : screen.getPrimaryDisplay();
    if (options.coldLaunch) {
      geometry = workArea;
    } else if (bounds) {
      const { x, y, w, h } = clampWorkspaceBounds(bounds, { x: workArea.x, y: workArea.y, w: workArea.width, h: workArea.height });
      geometry = { x, y, width: w, height: h };
    }
    const target = new BrowserWindow({
      ...workspaceWindowOptions,
      width: 1080,
      minWidth: 580,
      height: 760,
      ...geometry,
      show: false,
      backgroundColor: '#0F0F11',
      title: 'Untitled',
      webPreferences: {
        preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    window = target;

    target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    target.webContents.on('will-navigate', (event) => event.preventDefault());
    if (options.backgroundTest) {
      target.setFocusable(false);
      target.webContents.setBackgroundThrottling(false);
    } else target.once('ready-to-show', () => target.show());
    target.on('page-title-updated', (event) => event.preventDefault());
    const rendererGone = () => {
      rendererReady = false;
      editingTitle = false;
      releaseEditorRequests();
      for (const source of documents.all()) options.editors.detach(source, target.id);
      if (workspaceWasReady && !closingWindow && !options.isQuitting()) chat.reset();
    };
    target.webContents.on('did-navigate', rendererGone);
    target.webContents.on('render-process-gone', rendererGone);
    target.on('focus', () => {
      options.activate(target);
      workspaceShell.refreshPreferences();
      installMenu();
      for (const source of documents.all()) void source.observe();
    });
    target.on('blur', () => {
      if (closingWindow || options.quitRequested()) return;
      for (const source of documents.all()) {
        if (options.hasOtherViews(source, target)) void requestRenderer(source, 'finish');
      }
    });
    target.on('close', (event) => {
      if (closingWindow || options.isQuitting()) return;
      event.preventDefault();
      void enqueue(() => closeWindow(target));
    });
    target.on('closed', () => {
      releaseEditorRequests();
      rendererReady = false;
      documents.clear();
      window = null;
    });
    return target;
  }

  function historyDocument(event: IpcMainInvokeEvent, token: unknown) {
    const source = trusted(event) && documents.document(token);
    if (!source || !source.history) throw new Error('This board is no longer open.');
    return source as BoardFile & { history: HistorySession };
  }

  function historyScope(source: { history: HistorySession }, path: unknown) {
    if (!isChatBoardPath(path)) throw new Error('Invalid whiteboard path.');
    return source.history.scope(path);
  }

  const target = createWindow();
  const ipcMain = target.webContents.ipc;

  ipcMain.handle(historyIpc.list, (event, token: unknown, path: unknown = []) =>
    historyScope(historyDocument(event, token), path).flush().list());
  ipcMain.handle(historyIpc.preview, (event, token: unknown, id: number, path: unknown = []) => {
    if (!Number.isSafeInteger(id)) throw new Error('Invalid version.');
    return historyScope(historyDocument(event, token), path).flush().preview(id);
  });
  ipcMain.handle(historyIpc.name, (event, token: unknown, name: string, path: unknown = []) => {
    const source = historyDocument(event, token);
    const history = historyScope(source, path);
    return queueFileAction(async () => {
      if (!await requestEditor(source, 'finish')) throw new Error('Finish the current board action first.');
      history.flush().named(name);
      publish(source);
    });
  });

  async function applyHistory(source: BoardFile & { history: HistorySession }, path: string[], action: HistoryStep | 'restore', id?: number, isValid = () => true) {
    if (!await requestEditor(source, 'finish') || !isValid()) return false;
    await source.observe();
    if (!isValid()) return false;
    if (source.blocksCodexEdits) throw new Error('Finish the current action or resolve the file conflict first.');
    const { board, generation, revision } = source.snapshot();
    const history = source.history.scope(path);
    const target = action === 'restore' ? history.flush().preview(id!) : history.prepare(action);
    if (!target) return false;
    try {
      const applied = await requestEditor(source, { action: 'apply-history', path,
        board: boardAtPath(setBoardAtPath(board, path, target), path), generation, revision });
      if (source.history.error) throw new Error(source.history.error);
      if (!applied) throw new Error('The board changed during the history action. Try again.');
      return true;
    } finally { source.history.cancelPlan(); }
  }

  // Serialize rapid keyboard repeats with file-open/close actions but return errors to the initiating surface.
  function queueFileAction<T>(operation: () => Promise<T>, closing = false) {
    const result = options.queueFileAction(() => {
      if (options.quitRequested() && !closing) throw new Error('Finish closing Whiteboard before changing its workspaces.');
      return operation();
    });
    actionQueue = result.then(() => {}, () => {});
    return result;
  }
  function validEditHold(event: IpcMainEvent | IpcMainInvokeEvent, holdId: unknown) {
    return holdId === undefined || (typeof holdId === 'string' && workspaceShell.isActiveRepeat(event.sender, holdId));
  }

  ipcMain.handle(historyIpc.step, (event, token: unknown, direction: HistoryStep, path: unknown = [], holdId: unknown) => {
    const isValid = () => validEditHold(event, holdId);
    if (!isValid()) return false;
    const source = historyDocument(event, token);
    if (!isChatBoardPath(path)) throw new Error('Invalid whiteboard path.');
    if (direction !== 'undo' && direction !== 'redo') throw new Error('Unknown history action.');
    return queueFileAction(async () => isValid() && applyHistory(source, path, direction, undefined, isValid));
  });
  ipcMain.handle(historyIpc.restore, (event, token: unknown, id: number, path: unknown = []) => {
    const source = historyDocument(event, token);
    if (!isChatBoardPath(path)) throw new Error('Invalid whiteboard path.');
    if (!Number.isSafeInteger(id)) throw new Error('Invalid version.');
    return queueFileAction(() => applyHistory(source, path, 'restore', id));
  });
  ipcMain.handle(ipc.start, async (event) => {
    const target = window;
    if (!target || !trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    await (startup ??= restoreWorkspace(target, savedWorkspace));
    const source = target === window && (documents.active() ?? replacementPane()?.source);
    if (!source) throw new Error('Whiteboard renderer unavailable.');
    return state(source);
  });
  ipcMain.handle(ipc.startWorkspace, async (event) => {
    const target = window;
    if (!target || !trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    await (startup ??= restoreWorkspace(target, savedWorkspace));
    // An interrupted attach or close may still be unwinding on the file queue.
    if (!rendererReady) await actionQueue;
    if (target !== window || !trusted(event) || !currentLayout) throw new Error('Whiteboard renderer unavailable.');
    const bindings = new Map([...documents.entries()].map(([id, source]) => [id, source.token]));
    const layout = workspaceForBindings(currentLayout, bindings);
    if (!layout) throw new Error('Whiteboard renderer unavailable.');
    if (!rendererReady) {
      // A replacement can temporarily bind one extra pane before its old leaf closes.
      const placed = new Set(layout.panes.map(pane => pane.id));
      for (const id of bindings.keys()) if (!placed.has(id)) documents.close(id);
      for (const source of documents.all()) options.editors.detach(source, target.id);
    }
    const result = workspaceView(layout, startupNotices.splice(0));
    currentLayout = result.layout;
    return result;
  });
  ipcMain.on(ipc.rememberWorkspace, (event, value: unknown, beforeUnload: unknown) => {
    if (beforeUnload === true) event.returnValue = null;
    if (!trusted(event) || !rendererReady || closingWindow || options.isQuitting()) return;
    const layout = checkedWorkspaceLayout(value);
    if (layout && layout.panes.length === documents.size &&
        layout.panes.every(pane => documents.pane(pane.id)?.token === pane.document)) currentLayout = layout;
  });
  ipcMain.handle(ipc.workspaceReady, async (event) => {
    const target = window;
    if (!target || !trusted(event) || !startup) throw new Error('Whiteboard renderer unavailable.');
    await startup;
    if (target !== window || !trusted(event) || rendererReady) return;
    rendererReady = true;
    workspaceWasReady = true;
    editingTitle = false;
    for (const source of documents.all()) publish(source);
  });
  ipcMain.handle(ipc.action, (event, action: FileAction, token: string) => {
    if (!trusted(event) || !fileActions.includes(action)) return;
    const source = documents.document(token);
    if (!source || ((action === 'save' || action === 'save-as') && documents.focusedPaneId === null)) return;
    const pane = replacementPane();
    return enqueue(() => perform(action, source, pane));
  });
  ipcMain.on(ipc.titleEditing, (event, editing: unknown) => {
    if (trusted(event) && rendererReady && typeof editing === 'boolean') editingTitle = editing;
  });
  ipcMain.handle(ipc.rename, (event, paneId: unknown, token: unknown, name: unknown) => {
    const source = trusted(event) && rendererReady && isPaneId(paneId) && documents.pane(paneId);
    if (!source || source.token !== token) throw new Error('This whiteboard is no longer open in this pane.');
    const filename = whiteboardFilename(name);
    const previous = source.currentPath;
    return queueFileAction(async () => {
      if (documents.pane(paneId) !== source || source.currentPath !== previous) {
        throw new Error('This whiteboard changed before it could be renamed.');
      }
      if (!await requestEditor(source, 'finish')) throw new Error('Finish the current board action before renaming.');
      if (!previous) return chooseDestination(source, false, filename);
      const destination = join(dirname(previous), filename);
      if (destination === previous) return true;
      if (await options.findOpenFile(destination, source)) throw new Error('A whiteboard with this name is already open.');
      await source.renameTo(filename);
      await library.renamed(previous, destination);
      return true;
    });
  });
  ipcMain.on(ipc.focusPane, (event, paneId: unknown) => {
    event.returnValue = null;
    if (!trusted(event) || !rendererReady || (paneId !== null && !isPaneId(paneId))) return;
    const previous = documents.active();
    if (documents.focus(paneId) && documents.active() !== previous) {
      updateWindowTitle();
      library.refresh();
      void documents.active()?.observe();
    }
  });
  ipcMain.handle(ipc.duplicatePane, (event, sourcePaneId: unknown, paneId: unknown) => {
    if (!trusted(event) || !rendererReady || !isPaneId(sourcePaneId) || !isPaneId(paneId)) throw new Error('This pane is unavailable.');
    const source = documents.pane(sourcePaneId);
    return queueFileAction(async () => {
      if (!source || documents.pane(sourcePaneId) !== source || documents.pane(paneId)) {
        throw new Error('This pane is unavailable.');
      }
      return bindDocument(paneId, source);
    });
  });
  ipcMain.handle(ipc.closePane, async (event, paneId: unknown) => {
    if (!trusted(event) || !rendererReady || !isPaneId(paneId)) return false;
    const source = documents.pane(paneId);
    if (!source) return false;
    return await enqueue(async () => {
      if (documents.size <= 1) return false;
      return leavePane({ id: paneId, source }, async () => {
        if (!documents.close(paneId)) return false;
        updateWindowTitle();
        library.refresh();
        return true;
      });
    }) === true;
  });
  ipcMain.on(ipc.update, (event, message: EditorUpdate) => {
    let response: WindowState | null = null;
    let source: BoardFile | undefined;
    try {
      if (!trusted(event) || !message || !Number.isSafeInteger(message.revision) || message.revision < 0) return;
      source = documents.document(message.token);
      if (!source) return;
      if (!options.editors.update(source, target.id, message)) {
        const id = (isPaneId(message.paneId) && documents.pane(message.paneId) === source ? message.paneId : undefined)
          ?? [...documents.entries()].find(([id, entry]) => entry === source && id === documents.replacementPaneId)?.[0]
          ?? [...documents.entries()].find(([, entry]) => entry === source)?.[0];
        if (!id) return;
        const copy = new BoardFile(null, options.publishDocument, parseBoard(JSON.stringify(message.board)));
        options.editors.detach(source, target.id);
        bindDocument(id, copy, true);
        copy.reportSaveError('This board changed in another window. Your edit is preserved in this untitled copy.');
        response = { ...state(copy), replacedPane: id, replacedState: state(source) };
        return;
      }
      response = state(source);
    } catch (error) {
      source?.reportSaveError(error);
    } finally {
      event.returnValue = response;
    }
  });
  ipcMain.on(ipc.reload, (event, response: ReloadResponse) => {
    if (!trusted(event) || !response || typeof response.accepted !== 'boolean' ||
        typeof response.active !== 'boolean' || !Number.isSafeInteger(response.activityVersion) || response.activityVersion < 0 ||
        !Number.isSafeInteger(response.generation) || response.generation < 0) return;
    const source = documents.document(response.token);
    try {
      if (source) options.editors.acknowledgeReload(source, response);
    } catch (error) {
      source?.reportSaveError(error);
    }
  });
  ipcMain.on(ipc.editorResult, (event, result: EditorResult) => {
    if (!trusted(event) || !result) return;
    const request = editorRequests.get(result.id);
    if (!request || request.token !== result.token) return;
    editorRequests.delete(result.id);
    request.resolve(result);
  });
  ipcMain.on(ipc.nativeEdit, (event, action: 'undo' | 'redo', holdId: unknown) => {
    if (!trusted(event) || !validEditHold(event, holdId)) return;
    if (action === 'undo') event.sender.undo();
    if (action === 'redo') event.sender.redo();
  });

  const host = { userData: app.getPath('userData'), window: () => window, trusted, ipc: ipcMain };
  const models = options.models;
  workspaceShell = initWorkspaceShell({ ...host, refreshMenu: installMenu });
  library = initBoardLibrary({
    ...host,
    open: (path, origin) => {
      const id = origin?.paneId;
      const source = id && documents.pane(id);
      if (!id || !source || source.token !== origin.token) return Promise.resolve(false);
      return queueFileAction(() => openPath(path, { id, source }, true));
    },
    attach: (path, paneId) => queueFileAction(() => attachPath(path, paneId)),
    current: () => {
      const pane = replacementPane();
      return pane ? { token: pane.source.token, path: pane.source.currentPath, paneId: pane.id } : null;
    },
  });
  chat = initCodexChat({
    provider: currentChatProvider,
    modelChoice: () => models.current(),
    ...host,
    trusted: event => !closingWindow && !options.isQuitting() && trusted(event),
    document: (token?: string) => {
      const source = token === undefined ? documents.active() : documents.document(token);
      if (!source) return null;
      const { board, generation, revision } = source.snapshot();
      return { token: source.token, board, generation, revision, blocked: source.blocksCodexEdits, path: source.currentPath };
    },
    applyEdit: (base, board, signal, path) => queueFileAction(async () => {
      const source = documents.document(base.token);
      if (!source || signal.aborted) return false;
      await source.observe();
      const { revision, generation } = source.snapshot();
      if (signal.aborted || source.blocksCodexEdits ||
          revision !== base.revision || generation !== base.generation) return false;
      return requestEditor(source, { action: 'apply-codex', path, revision, generation, board });
    }),
  });
  const checkpoint = () => {
    for (const source of documents.all()) {
      if (!source.history || source.history.error) continue;
      try { if (source.history.checkpointIfDue()) publish(source); }
      catch (error) { source.reportSaveError(error); }
    }
  };
  const checkpointTimer = setInterval(checkpoint, 60_000);
  checkpointTimer.unref();
  powerMonitor.on('resume', checkpoint);

  workspaceShell.attachSpellingContext(target);
  workspaceShell.attachShortcuts(target, menuAction('new'), sendEdit);
  target.once('closed', () => {
    clearInterval(checkpointTimer);
    powerMonitor.removeListener('resume', checkpoint);
    chat.reset();
  });
  void target.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
  return {
    window: target,
    documents,
    installMenu,
    publish,
    finishDocument: (source: BoardFile) => !rendererReady ? Promise.resolve(!workspaceWasReady)
      : requestRenderer(source, 'finish').then(result => result?.allowed === true),
    isClosing: () => closingWindow || target.isDestroyed(),
    async ready() { await (startup ??= restoreWorkspace(target, savedWorkspace)); },
    focusFile(source: BoardFile) {
      const pane = [...documents.entries()].find(([, document]) => document === source);
      if (pane) {
        target.webContents.send(ipc.focusPane, pane[0]);
      }
      if (target.isMinimized()) target.restore();
      if (!options.backgroundTest) { target.show(); target.focus(); }
      options.activate(target);
      installMenu();
    },
    async prepareQuit() {
      return enqueue(async () => {
        await (startup ??= restoreWorkspace(target, savedWorkspace));
        return leaveWorkspace(target, (session, retain) => {
          preparedSession = session;
          retainPrepared = retain;
          return true;
        });
      }, true);
    },
    preparedSession: () => preparedSession,
    validateClose: () => !target.isDestroyed() && validateClose(),
    commitClose() { retainPrepared?.(); chat.reset(); },
    cancelClose() {
      resumePreparedClose?.();
      resumePreparedClose = undefined;
      preparedSession = undefined;
      retainPrepared = undefined;
      if (!target.isDestroyed()) target.webContents.send(ipc.workspaceCaptureCancelled);
    },
  };
}
