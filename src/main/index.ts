import { HistorySession } from './history-session';
import { historyIpc, type HistoryStep } from '../shared/board-history';
import { createModelPreferences } from './model-choice';
import { modelIpc } from '../shared/model-choice';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron';
import { stat } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileActions, ipc } from '../shared/ipc';
import type { EditorCommand, EditorRequest, EditorResult, EditorUpdate, FileAction, ReloadResponse, WindowState } from '../shared/ipc';
import { readMaxTextWidth, saveMaxTextWidth } from './text-preference';
import { readLayoutMode, saveLayoutMode } from './layout-preference';
import { defaultTreeLayoutMode, type TreeLayoutMode } from '../shared/tree-layout-mode';
import { readAppearance, writeAppearance } from './appearance';
import type { Appearance } from './appearance';
import { initWorkspaceShell, workspaceWindowOptions } from './workspace-shell';
import { initBoardClipboard } from './board-clipboard';
import { initBoardLibrary } from './board-library';
import { initCodexChat } from './codex-chat';
import { BoardFile, errorMessage, readBoardFile } from './board-file';

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

let window: BrowserWindow | null = null;
let document: BoardFile | null = null;
let rendererReady = false;
let sequence = 0;
let maxTextWidth: number | null = null;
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
let cataloguedPath: string | null = null;

const pendingOpens: string[] = [];
const editorRequests = new Map<number, { token: string; resolve: (allowed: boolean) => void }>();
const filters = [{ name: 'Whiteboard', extensions: ['whiteboard'] }];

const profile = app.commandLine.getSwitchValue('user-data-dir');
if (profile) app.setPath('userData', resolve(profile));

function state(source: BoardFile): WindowState {
  return { ...source.snapshot(), sequence, layoutMode, maxTextWidth };
}

function publish(source: BoardFile) {
  const target = window;
  if (!target || target.isDestroyed() || source !== document) return;
  if (source.currentPath && source.currentPath !== cataloguedPath) {
    cataloguedPath = source.currentPath;
    library.remember(source.currentPath);
    try { chat.syncPath(source.token, source.currentPath); } catch { /* Chat IPC reports storage errors separately from board saves. */ }
  }
  sequence += 1;
  const view = state(source);
  target.setTitle(`${view.filename ?? 'Untitled'}${view.dirty ? ' — Edited' : ''}`);
  if (process.platform === 'darwin') target.setDocumentEdited(view.dirty);
  if (rendererReady) target.webContents.send(ipc.state, view);
}

function setDocument(next: BoardFile) {
  chat.reset();
  cataloguedPath = null;
  document?.close();
  document = next;
  next.history = new HistorySession(join(app.getPath('userData'), 'history'), next.currentPath, next.snapshot().board);
  try { next.history.flush(); } catch { /* snapshot exposes the error; Retry reopens the journal. */ }
  next.startWatching();
  publish(next);
}

function trusted(event: IpcMainEvent | IpcMainInvokeEvent) {
  return window !== null && !window.isDestroyed() && event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame;
}

function requestEditor(source: BoardFile, command: EditorCommand | 'finish' | 'allow-use-disk'): Promise<boolean> {
  const target = window;
  if (!target || target.isDestroyed() || !rendererReady || source !== document) return Promise.resolve(false);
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

function releaseEditorRequests() {
  for (const request of editorRequests.values()) request.resolve(false);
  editorRequests.clear();
}

function enqueue<T>(operation: () => Promise<T>): Promise<T | undefined> {
  const current = actionQueue.then(operation);
  actionQueue = current.then(() => {}, (error: unknown) => {
    const target = window;
    if (target && !target.isDestroyed()) {
      dialog.showErrorBox('Whiteboard', errorMessage(error));
    }
  });
  return current.catch(() => undefined);
}

function drainOpenEvents() {
  if (!rendererReady || !window || window.isDestroyed()) return;
  for (const path of pendingOpens.splice(0)) {
    void enqueue(() => openPath(path));
  }
}

async function isSameFile(left: string, right: string) {
  if (resolve(left) === resolve(right)) return true;
  try {
    const [first, second] = await Promise.all([stat(left), stat(right)]);
    return first.dev === second.dev && first.ino === second.ino;
  } catch {
    return false;
  }
}

async function chooseDestination(source: BoardFile, copy: boolean): Promise<boolean> {
  const target = window;
  if (!target || target.isDestroyed()) return false;
  const current = source.currentPath;
  const originalName = current ? basename(current, extname(current)) : 'Untitled';
  const defaultName = `${originalName}${copy ? ' Copy' : ''}.whiteboard`;

  while (source === document && !target.isDestroyed()) {
    const choice = await dialog.showSaveDialog(target, {
      title: copy ? 'Save a Copy' : 'Save Whiteboard',
      defaultPath: current ? join(dirname(current), defaultName) : defaultName,
      filters,
    });
    if (choice.canceled || !choice.filePath) return false;
    const path = resolve(choice.filePath);
    if (copy && current && await isSameFile(path, current)) {
      source.reportSaveError('Choose a different path to preserve the original whiteboard.');
      continue;
    }

    try {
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

async function openPath(path: string): Promise<boolean> {
  const source = document;
  if (!source) return false;
  const absolute = resolve(path);
  if (source.currentPath && await isSameFile(source.currentPath, absolute)) {
    await source.observe();
    return true;
  }

  const resumeAutosave = source.pauseAutosave();
  try {
    try {
      await readBoardFile(absolute);
    } catch (error) {
      await showOpenError(absolute, error);
      return false;
    }
    if (!await prepareLeave(source)) return false;
    try {
      setDocument(new BoardFile(await readBoardFile(absolute), publish));
      return true;
    } catch (error) {
      await showOpenError(absolute, error);
      return false;
    }
  } finally {
    resumeAutosave();
  }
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

async function perform(action: FileAction, token?: string) {
  const source = document;
  const target = window;
  if (!source || !target || target.isDestroyed() || (token && source.token !== token)) return;
  switch (action) {
    case 'new':
      await leave(source, () => setDocument(new BoardFile(null, publish)));
      break;
    case 'open': {
      const choice = await dialog.showOpenDialog(target, { filters, properties: ['openFile'] });
      return !choice.canceled && Boolean(choice.filePaths[0]) && await openPath(choice.filePaths[0]);
    }
    case 'close':
      await leave(source, () => {
        closingWindow = true;
        target.close();
      });
      break;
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
          if (await source.retry() === 'destination-changed') await chooseDestination(source, source.hasConflict);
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

async function leave(source: BoardFile, onLeave: () => void) {
  const resumeAutosave = source.pauseAutosave();
  try {
    if (await prepareLeave(source)) onLeave();
  } finally {
    resumeAutosave();
  }
}

function menuAction(action: FileAction) {
  return () => { void enqueue(() => perform(action)); };
}

function sendEdit(action: 'undo' | 'redo') {
  if (rendererReady && window && !window.isDestroyed()) window.webContents.send(ipc.edit, action);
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
        { label: 'Close', accelerator: 'CommandOrControl+W', click: menuAction('close') },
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
  setDocument(new BoardFile(null, publish));

  target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  target.webContents.on('will-navigate', (event) => event.preventDefault());
  target.once('ready-to-show', () => target.show());
  target.on('page-title-updated', (event) => event.preventDefault());
  target.webContents.on('render-process-gone', () => {
    rendererReady = false;
    releaseEditorRequests();
  });
  target.on('focus', () => { void document?.observe(); });
  target.on('close', (event) => {
    if (closingWindow || quitting) return;
    event.preventDefault();
    void enqueue(() => perform('close'));
  });
  target.on('closed', () => {
    chat.reset();
    releaseEditorRequests();
    rendererReady = false;
    document?.close();
    document = null;
    window = null;
  });
  void target.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
}

ipcMain.handle(ipc.setMaxTextWidth, (event, value: unknown) => {
  if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
  if (value === maxTextWidth) return;
  maxTextWidth = saveMaxTextWidth(app.getPath('userData'), value);
  if (document) publish(document);
});
ipcMain.handle(ipc.setTreeLayout, (event, mode: unknown) => {
  if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
  if (mode === layoutMode) return;
  layoutMode = saveLayoutMode(app.getPath('userData'), mode);
  if (document) publish(document);
});
function historyDocument(event: IpcMainInvokeEvent, token: unknown) {
  if (!trusted(event) || !document || document.token !== token || !document.history) throw new Error('This board is no longer open.');
  return document as BoardFile & { history: HistorySession };
}

ipcMain.handle(historyIpc.list, (event, token: unknown) => historyDocument(event, token).history.flush().list());
ipcMain.handle(historyIpc.preview, (event, token: unknown, id: number) => {
  if (!Number.isSafeInteger(id)) throw new Error('Invalid version.');
  return historyDocument(event, token).history.flush().preview(id);
});
ipcMain.handle(historyIpc.name, async (event, token: unknown, name: string) => {
  const source = historyDocument(event, token);
  if (!await requestEditor(source, 'finish') || source !== document) throw new Error('Finish the current board action first.');
  source.history.flush().named(name);
  publish(source);
});

async function applyHistory(source: BoardFile & { history: HistorySession }, action: HistoryStep | 'restore', id?: number) {
  if (!await requestEditor(source, 'finish') || source !== document) return false;
  await source.observe();
  if (source !== document || source.blocksCodexEdits) throw new Error('Finish the current action or resolve the file conflict first.');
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
function queueHistory<T>(operation: () => Promise<T>) {
  const result = actionQueue.then(operation);
  actionQueue = result.then(() => {}, () => {});
  return result;
}
ipcMain.handle(historyIpc.step, (event, token: unknown, direction: HistoryStep) => {
  const source = historyDocument(event, token);
  if (direction !== 'undo' && direction !== 'redo') throw new Error('Unknown history action.');
  return queueHistory(() => applyHistory(source, direction));
});
ipcMain.handle(historyIpc.restore, (event, token: unknown, id: number) => {
  const source = historyDocument(event, token);
  if (!Number.isSafeInteger(id)) throw new Error('Invalid version.');
  return queueHistory(() => applyHistory(source, 'restore', id));
});
ipcMain.handle(ipc.start, (event) => {
  if (!trusted(event) || !document) throw new Error('Whiteboard renderer unavailable.');
  rendererReady = true;
  setImmediate(drainOpenEvents);
  return state(document);
});
ipcMain.handle(ipc.action, (event, action: FileAction, token: string) => {
  if (!trusted(event) || !fileActions.includes(action) || typeof token !== 'string') return;
  return enqueue(() => perform(action, token));
});
ipcMain.on(ipc.update, (event, message: EditorUpdate) => {
  if (!trusted(event) || !message) return;
  try {
    document?.applyEditorUpdate(message);
  } catch (error) {
    document?.reportSaveError(error);
  }
});
ipcMain.on(ipc.reload, (event, response: ReloadResponse) => {
  if (!trusted(event) || !response) return;
  try {
    document?.acknowledgeReload(response);
  } catch (error) {
    document?.reportSaveError(error);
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
  maxTextWidth = readMaxTextWidth(app.getPath('userData'));
  layoutMode = readLayoutMode(app.getPath('userData'));
  const host = { maxTextWidth: () => maxTextWidth, layoutMode: () => layoutMode, userData: app.getPath('userData'), window: () => window, trusted };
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
    ...host, open: async path => (await enqueue(() => openPath(path))) === true,
    current: () => document ? { ...document.snapshot(), path: document.currentPath } : null,
  });
  chat = initCodexChat({
    modelChoice: models.current,
    ...host,
    document: () => {
      if (!document) return null;
      const { token, board, generation, revision } = document.snapshot();
      return { token, board, generation, revision, blocked: document.blocksCodexEdits, path: document.currentPath };
    },
    applyEdit: async (base, board, signal) => {
      const source = document;
      if (!source || source.token !== base.token || signal.aborted) return false;
      await source.observe();
      const { revision, generation } = source.snapshot();
      if (signal.aborted || source !== document || source.blocksCodexEdits ||
          revision !== base.revision || generation !== base.generation) return false;
      return requestEditor(source, { action: 'apply-codex', revision, generation, board });
    },
  });
  appearance = readAppearance(host.userData);
  nativeTheme.themeSource = appearance;
  nativeTheme.on('updated', () => {
    if (window && !window.isDestroyed()) window.setBackgroundColor(windowBackground());
  });
  installMenu();
  const checkpointTimer = setInterval(() => {
    const source = document;
    if (source?.history && !source.history.error) {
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
  if (quitting || !window || !document) return;
  event.preventDefault();
  if (quitRequested) return;
  quitRequested = true;
  void enqueue(async () => {
    try {
      const quit = () => {
        quitting = true;
        app.quit();
      };
      if (document) await leave(document, quit);
      else quit();
    } finally {
      quitRequested = false;
    }
  });
});
