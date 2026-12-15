import { HistorySession } from './history-session';
import { historyIpc, type HistoryStep } from '../shared/board-history';
import { createModelPreferences } from './model-choice';
import { modelIpc } from '../shared/model-choice';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron';
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileActions, initialPaneId, ipc, isPaneId } from '../shared/ipc';
import type { EditorCommand, EditorRequest, EditorResult, EditorUpdate, FileAction, NativeEdit, ReloadResponse, WindowState } from '../shared/ipc';
import { readLayoutMode, saveLayoutMode } from './layout-preference';
import { defaultTreeLayoutMode, type TreeLayoutMode } from '../shared/tree-layout-mode';
import { readAppearance, writeAppearance } from './appearance';
import type { Appearance } from './appearance';
import { initWorkspaceShell, workspaceWindowOptions } from './workspace-shell';
import { initBoardClipboard } from './board-clipboard';
import { initBoardLibrary } from './board-library';
import { initCodexChat } from './codex-chat';
import { BoardFile, errorMessage, readBoardFile } from './board-file';
import { canonicalDestination, isSameFile, PaneDocuments } from './pane-documents';

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

let window: BrowserWindow | null = null;
let rendererReady = false;
let sequence = 0;
let layoutMode: TreeLayoutMode = defaultTreeLayoutMode;
let nextRequest = 0;
let actionQueue = Promise.resolve();
let closingWindow = false;
let quitting = false;
let quitRequested = false;
let initialized = false;
let appearance: Appearance = 'system';
let workspaceShell: ReturnType<typeof initWorkspaceShell>;
let library: ReturnType<typeof initBoardLibrary>;
let chat: ReturnType<typeof initCodexChat>;
const cataloguedPaths = new Map<string, string>();
const documents = new PaneDocuments(releaseDocument);

interface LivePane {
  id: string;
  source: BoardFile;
}

const pendingOpens: string[] = [];
const editorRequests = new Map<number, { token: string; resolve: (allowed: boolean) => void }>();
const filters = [{ name: 'Whiteboard', extensions: ['whiteboard'] }];

const profile = app.commandLine.getSwitchValue('user-data-dir');
if (profile) app.setPath('userData', resolve(profile));
// Keep automated desktop checks in their isolated profile, off the user's desktop.
const backgroundTest = !!profile && process.env.WHITEBOARD_E2E_BACKGROUND === '1';
if (backgroundTest && process.platform === 'darwin') app.setActivationPolicy('prohibited');

function state(source: BoardFile): WindowState {
  return { ...source.snapshot(), sequence, layoutMode, historyFrame: source.history?.frame, canUndo: source.history?.canUndo ?? false };
}

function updateWindowTitle() {
  const target = window;
  if (!target || target.isDestroyed()) return;
  const view = documents.active()?.snapshot();
  target.setTitle(view ? `${view.filename ?? 'Untitled'}${view.dirty ? ' — Edited' : ''}` : 'Whiteboard');
  if (process.platform === 'darwin') target.setDocumentEdited(view?.dirty ?? false);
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
  if (!documents.document(source.token)) {
    const history = new HistorySession(join(app.getPath('userData'), 'history'), source.currentPath, source.snapshot().board);
    source.history = history;
    try { history.flush(); } catch { /* Snapshot exposes the error; Retry reopens the journal. */ }
    source.startWatching();
  }
  documents.bind(paneId, source);
  return publish(source, replace ? paneId : undefined);
}

function releaseDocument(source: BoardFile) {
  chat.reset(source.token);
  cataloguedPaths.delete(source.token);
  releaseEditorRequests(source.token);
  try { source.close(); }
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

function requestEditor(source: BoardFile, command: EditorCommand | 'finish' | 'allow-use-disk'): Promise<boolean> {
  const target = window;
  if (!target || target.isDestroyed() || !rendererReady || documents.document(source.token) !== source) return Promise.resolve(false);
  const timeoutMs = 5000;
  const request: EditorRequest = {
    ...(typeof command === 'string' ? { action: command } : command),
    id: ++nextRequest, token: source.token, expiresAt: Date.now() + timeoutMs,
  };
  return new Promise((fulfill) => {
    const timer = setTimeout(() => {
      editorRequests.delete(request.id);
      fulfill(false);
    }, timeoutMs);
    editorRequests.set(request.id, {
      token: source.token,
      resolve: (allowed) => {
        clearTimeout(timer);
        fulfill(allowed);
      },
    });
    target.webContents.send(ipc.editor, request);
  });
}

function releaseEditorRequests(token?: string) {
  for (const [id, request] of editorRequests) {
    if (token !== undefined && request.token !== token) continue;
    editorRequests.delete(id);
    request.resolve(false);
  }
}

function enqueue<T>(operation: () => Promise<T>): Promise<T | undefined> {
  return queueFileAction(operation).catch((error: unknown) => {
    const target = window;
    if (target && !target.isDestroyed()) {
      dialog.showErrorBox('Whiteboard', errorMessage(error));
    }
    return undefined;
  });
}

function drainOpenEvents() {
  if (!rendererReady || !window || window.isDestroyed()) return;
  for (const path of pendingOpens.splice(0)) {
    void enqueue(() => openPath(path));
  }
}

async function isOpenDestination(source: BoardFile, path: string) {
  if (!await documents.findPath(path, source)) return false;
  source.reportSaveError('Choose a different path. This whiteboard is already open in another pane.');
  return true;
}

async function chooseDestination(source: BoardFile, copy: boolean): Promise<boolean> {
  const target = window;
  if (!target || target.isDestroyed()) return false;
  const current = source.currentPath;
  const originalName = current ? basename(current, extname(current)) : 'Untitled';
  const defaultName = `${originalName}${copy ? ' Copy' : ''}.whiteboard`;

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
      if (await isOpenDestination(source, path)) continue;
      const destination = await source.prepareDestination(path);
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
      if (result === 'destination-changed') continue;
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

async function prepareLeave(source: BoardFile): Promise<boolean> {
  const target = window;
  if (!target || target.isDestroyed()) return false;
  if (!await requestEditor(source, 'finish')) return false;
  await source.observe();
  if (!source.dirty) {
    if (!source.history?.error) return true;
    try { source.history.flush(); return true; } catch (error) {
      const answer = await dialog.showMessageBox(target, {
        type: 'warning', message: 'Leave without saving the remaining version history?',
        detail: errorMessage(error), buttons: ['Keep Editing', 'Leave Without History'], defaultId: 0, cancelId: 0,
      });
      return answer.response === 1;
    }
  }

  const copy = source.snapshot().diskIssue !== null;
  const response = await dialog.showMessageBox(target, {
    type: 'warning',
    message: `Save changes to “${source.snapshot().filename ?? 'Untitled'}”?`,
    detail: copy ? 'Save a copy to preserve the changes on disk.' : 'Discarding will lose your unsaved edits.',
    buttons: [copy ? 'Save a Copy…' : 'Save', 'Discard', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (response.response === 1) return true;
  if (response.response !== 0 || !await saveDocument(source, copy)) return false;
  // An edit can arrive while an asynchronous write is finishing.
  if (!await requestEditor(source, 'finish')) return false;
  return !source.dirty || prepareLeave(source);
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
    const existing = await documents.findPath(absolute);
    if (existing === source) {
      await source.observe();
      return true;
    }

    if (!existing) await readBoardFile(absolute);
    return await leavePane(pane, async () => {
      const destination = await openablePath(path, catalog);
      const next = await documents.findPath(destination) ?? new BoardFile(await readBoardFile(destination), publish);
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
  const source = await documents.findPath(absolute) ?? new BoardFile(await readBoardFile(absolute), publish);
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
    await source.useDisk();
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
        bindDocument(pane.id, new BoardFile(null, publish), true);
        return true;
      });
      break;
    case 'open': {
      if (!pane || pane.source !== source || documents.pane(pane.id) !== source) return false;
      const choice = await dialog.showOpenDialog(target, { filters, properties: ['openFile'] });
      return !choice.canceled && Boolean(choice.filePaths[0]) && await openPath(choice.filePaths[0], pane);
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
  if (!documents.isLastView(source)) return await requestEditor(source, 'finish') && onLeave();
  return leaveDocuments([source], onLeave);
}

async function leaveDocuments(sources: BoardFile[], onLeave: () => boolean | Promise<boolean>): Promise<boolean> {
  const resumeAutosave = sources.map(source => source.pauseAutosave());
  try {
    for (const source of sources) {
      if (!await prepareLeave(source)) return false;
    }
    return await onLeave();
  } finally {
    for (const resume of resumeAutosave) resume();
  }
}

async function closeWindow(target: BrowserWindow) {
  if (target !== window || target.isDestroyed() || closingWindow) return false;
  return leaveDocuments(documents.all(), () => {
    closingWindow = true;
    target.close();
    return true;
  });
}

function menuAction(action: FileAction) {
  return () => {
    const target = window;
    if (!target) return;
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

function sendEdit(action: NativeEdit['action']) {
  if (rendererReady && window && !window.isDestroyed()) {
    const edit: NativeEdit = { action, paneId: documents.focusedPaneId };
    window.webContents.send(ipc.edit, edit);
  }
}

const appearanceLabels: Record<Appearance, string> = { system: 'System', light: 'Light', dark: 'Dark' };

function selectAppearance(choice: Appearance) {
  if (choice === appearance) return;
  try {
    writeAppearance(app.getPath('userData'), choice);
  } catch (error) {
    // Electron checks the clicked radio item before calling its handler.
    const previous = Menu.getApplicationMenu()?.getMenuItemById(`appearance-${appearance}`);
    if (previous) previous.checked = true;
    dialog.showErrorBox('Couldn’t save appearance', errorMessage(error));
    return;
  }
  appearance = choice;
  nativeTheme.themeSource = choice;
}

function windowBackground() {
  return nativeTheme.shouldUseDarkColors ? '#101011' : '#f9fafb';
}

function installMenu() {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        workspaceShell.newItem(menuAction('new')),
        { label: 'Open…', accelerator: 'CommandOrControl+O', click: menuAction('open') },
        workspaceShell.switcherItem(),
        { label: 'Add Folder…', click: () => { void enqueue(() => library.addFolder()); } },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CommandOrControl+S', click: menuAction('save') },
        { label: 'Save As…', accelerator: 'CommandOrControl+Shift+S', click: menuAction('save-as') },
        { type: 'separator' },
        workspaceShell.closePaneItem(),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CommandOrControl+Z', click: () => sendEdit('undo') },
        { label: 'Redo', accelerator: 'CommandOrControl+Shift+Z', click: () => sendEdit('redo') },
        { type: 'separator' },
        ...workspaceShell.clipboardItems(), { role: 'selectAll' },
        { type: 'separator' }, workspaceShell.treeItem(),
      ],
    },
    {
      label: 'View',
      submenu: [...workspaceShell.viewItems(), { type: 'separator' }, {
        label: 'Appearance',
        submenu: (['system', 'light', 'dark'] as const).map((choice): MenuItemConstructorOptions => ({
          id: `appearance-${choice}`,
          label: appearanceLabels[choice],
          type: 'radio',
          checked: choice === appearance,
          click: () => selectAppearance(choice),
        })),
      }],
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

function createWindow() {
  rendererReady = false;
  closingWindow = false;
  const target = new BrowserWindow({
    ...workspaceWindowOptions,
    width: 1080,
    minWidth: 580,
    height: 760,
    show: false,
    backgroundColor: windowBackground(),
    title: 'Untitled',
    webPreferences: {
      preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window = target;
  workspaceShell.attachShortcuts(target, menuAction('new'));
  bindDocument(initialPaneId, new BoardFile(null, publish));

  target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  target.webContents.on('will-navigate', (event) => event.preventDefault());
  if (backgroundTest) {
    target.setFocusable(false);
    target.webContents.setBackgroundThrottling(false);
  } else target.once('ready-to-show', () => target.show());
  target.on('page-title-updated', (event) => event.preventDefault());
  target.webContents.on('render-process-gone', () => {
    rendererReady = false;
    releaseEditorRequests();
  });
  target.on('focus', () => {
    for (const source of documents.all()) void source.observe();
  });
  target.on('close', (event) => {
    if (closingWindow || quitting) return;
    event.preventDefault();
    void enqueue(() => closeWindow(target));
  });
  target.on('closed', () => {
    releaseEditorRequests();
    rendererReady = false;
    documents.clear();
    window = null;
  });
  void target.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
}

ipcMain.handle(ipc.setTreeLayout, (event, mode: unknown) => {
  if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
  if (mode === layoutMode) return;
  layoutMode = saveLayoutMode(app.getPath('userData'), mode);
  for (const source of documents.all()) publish(source);
});
function historyDocument(event: IpcMainInvokeEvent, token: unknown) {
  const source = trusted(event) && documents.document(token);
  if (!source || !source.history) throw new Error('This board is no longer open.');
  return source as BoardFile & { history: HistorySession };
}

ipcMain.handle(historyIpc.list, (event, token: unknown) => historyDocument(event, token).history.flush().list());
ipcMain.handle(historyIpc.preview, (event, token: unknown, id: number) => {
  if (!Number.isSafeInteger(id)) throw new Error('Invalid version.');
  return historyDocument(event, token).history.flush().preview(id);
});
ipcMain.handle(historyIpc.name, (event, token: unknown, name: string) => {
  const source = historyDocument(event, token);
  return queueFileAction(async () => {
    if (!await requestEditor(source, 'finish')) throw new Error('Finish the current board action first.');
    source.history.flush().named(name);
    publish(source);
  });
});

async function applyHistory(source: BoardFile & { history: HistorySession }, action: HistoryStep | 'restore', id?: number) {
  if (!await requestEditor(source, 'finish')) return false;
  await source.observe();
  if (source.blocksCodexEdits) throw new Error('Finish the current action or resolve the file conflict first.');
  const { generation, revision } = source.snapshot();
  const target = action === 'restore' ? source.history.flush().preview(id!) : source.history.prepare(action);
  if (!target) return false;
  try {
    const applied = await requestEditor(source, { action: 'apply-history', board: target, generation, revision });
    if (source.history.error) throw new Error(source.history.error);
    if (!applied) throw new Error('The board changed during the history action. Try again.');
    return true;
  } finally { source.history.cancelPlan(); }
}

// Serialize rapid keyboard repeats with file-open/close actions but return errors to the initiating surface.
function queueFileAction<T>(operation: () => Promise<T>) {
  const result = actionQueue.then(operation);
  actionQueue = result.then(() => {}, () => {});
  return result;
}
ipcMain.handle(historyIpc.step, (event, token: unknown, direction: HistoryStep) => {
  const source = historyDocument(event, token);
  if (direction !== 'undo' && direction !== 'redo') throw new Error('Unknown history action.');
  return queueFileAction(() => applyHistory(source, direction));
});
ipcMain.handle(historyIpc.restore, (event, token: unknown, id: number) => {
  const source = historyDocument(event, token);
  if (!Number.isSafeInteger(id)) throw new Error('Invalid version.');
  return queueFileAction(() => applyHistory(source, 'restore', id));
});
ipcMain.handle(ipc.start, (event) => {
  const source = trusted(event) && documents.pane(initialPaneId);
  if (!source) throw new Error('Whiteboard renderer unavailable.');
  rendererReady = true;
  setImmediate(drainOpenEvents);
  return state(source);
});
ipcMain.handle(ipc.action, (event, action: FileAction, token: string) => {
  if (!trusted(event) || !fileActions.includes(action)) return;
  const source = documents.document(token);
  if (!source || ((action === 'save' || action === 'save-as') && documents.focusedPaneId === null)) return;
  const pane = replacementPane();
  return enqueue(() => perform(action, source, pane));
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
  if (!trusted(event) || !message || !Number.isSafeInteger(message.revision) || message.revision < 0) return;
  const source = documents.document(message.token);
  try {
    source?.applyEditorUpdate(message);
  } catch (error) {
    source?.reportSaveError(error);
  }
});
ipcMain.on(ipc.reload, (event, response: ReloadResponse) => {
  if (!trusted(event) || !response || typeof response.accepted !== 'boolean' ||
      typeof response.active !== 'boolean' || !Number.isSafeInteger(response.activityVersion) || response.activityVersion < 0 ||
      !Number.isSafeInteger(response.generation) || response.generation < 0) return;
  const source = documents.document(response.token);
  try {
    source?.acknowledgeReload(response);
  } catch (error) {
    source?.reportSaveError(error);
  }
});
ipcMain.on(ipc.editorResult, (event, result: EditorResult) => {
  if (!trusted(event) || !result) return;
  const request = editorRequests.get(result.id);
  if (!request || request.token !== result.token) return;
  editorRequests.delete(result.id);
  request.resolve(result.allowed === true);
});
ipcMain.on(ipc.nativeEdit, (event, action: 'undo' | 'redo') => {
  if (!trusted(event)) return;
  if (action === 'undo') event.sender.undo();
  if (action === 'redo') event.sender.redo();
});

app.on('open-file', (event, path) => {
  event.preventDefault();
  pendingOpens.push(path);
  if (initialized && !window) createWindow();
  drainOpenEvents();
});
app.whenReady().then(() => {
  layoutMode = readLayoutMode(app.getPath('userData'));
  const host = { layoutMode: () => layoutMode, userData: app.getPath('userData'), window: () => window, trusted };
  const models = createModelPreferences(host.userData);
  ipcMain.handle(modelIpc.list, event => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    return models.list();
  });
  ipcMain.handle(modelIpc.select, (event, choice: unknown) => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    models.select(choice);
  });
  initBoardClipboard({ trusted });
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
    modelChoice: models.current,
    ...host,
    document: (token?: string) => {
      const source = token === undefined ? documents.active() : documents.document(token);
      if (!source) return null;
      const { board, generation, revision } = source.snapshot();
      return { token: source.token, board, generation, revision, blocked: source.blocksCodexEdits, path: source.currentPath };
    },
    applyEdit: (base, board, signal) => queueFileAction(async () => {
      const source = documents.document(base.token);
      if (!source || signal.aborted) return false;
      await source.observe();
      const { revision, generation } = source.snapshot();
      if (signal.aborted || source.blocksCodexEdits ||
          revision !== base.revision || generation !== base.generation) return false;
      return requestEditor(source, { action: 'apply-codex', revision, generation, board });
    }),
  });
  appearance = readAppearance(host.userData);
  nativeTheme.themeSource = appearance;
  nativeTheme.on('updated', () => {
    if (window && !window.isDestroyed()) window.setBackgroundColor(windowBackground());
  });
  installMenu();
  const checkpointTimer = setInterval(() => {
    for (const source of documents.all()) {
      if (!source.history || source.history.error) continue;
      try { if (source.history.flush().checkpointIfDue()) publish(source); }
      catch (error) { source.reportSaveError(error); }
    }
  }, 60_000);
  checkpointTimer.unref();
  initialized = true;
  if (!window) createWindow();
  const argv = process.argv.slice(app.isPackaged ? 1 : 2);
  for (const arg of argv) {
    if (!arg.startsWith('-') && extname(arg).toLowerCase() === '.whiteboard') pendingOpens.push(resolve(arg));
  }
  drainOpenEvents();
});
app.on('activate', () => {
  if (initialized && !window) createWindow();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', (event) => {
  if (quitting) return;
  if (!window) {
    chat?.reset();
    return;
  }
  event.preventDefault();
  if (quitRequested) return;
  quitRequested = true;
  void enqueue(async () => {
    try {
      await leaveDocuments(documents.all(), () => {
        quitting = true;
        chat.reset();
        app.quit();
        return true;
      });
    } finally {
      quitRequested = false;
    }
  });
});
