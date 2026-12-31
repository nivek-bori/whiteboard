import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { realpath } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { initialPaneId } from '../shared/ipc';
import { firstPane } from '../shared/pane-layout';
import { modelIpc, type ModelChoice } from '../shared/model-choice';
import type { WorkspaceSession } from '../shared/workspace-session';
import { BoardFile, errorMessage, readBoardFile } from './board-file';
import { initBoardClipboard } from './board-clipboard';
import { initBoardImages } from './board-images';
import { initChatInstructions } from './chat-instructions';
import { createModelPreferences } from './model-choice';
import { createBlobModelPreferences } from './blob-chat-provider';
import { currentChatProvider, initChatProvider } from './chat-provider';
import { readWorkspaces, saveWorkspaces } from './workspace-session';
import { createWorkspaceWindow } from './workspace-window';
import { WindowEditors } from './window-editors';

const profile = app.commandLine.getSwitchValue('user-data-dir');
if (profile) app.setPath('userData', resolve(profile));
const backgroundTest = !!profile && process.env.WHITEBOARD_E2E_BACKGROUND === '1';
if (backgroundTest && process.platform === 'darwin') app.setActivationPolicy('prohibited');
protocol.registerSchemesAsPrivileged([{ scheme: 'whiteboard-image', privileges: { standard: true, secure: true } }]);

const windows = new Map<BrowserWindow, ReturnType<typeof createWorkspaceWindow>>();
const pendingOpens: string[] = [];
const editors = new WindowEditors();
let activeWindow: BrowserWindow | null = null;
let initialized = false;
let quitting = false;
let quitRequested = false;
let fileQueue = Promise.resolve();
let retainedWorkspaces: WorkspaceSession[] = [];
let models: { current(): ModelChoice };

function queueFileAction<T>(operation: () => Promise<T>): Promise<T> {
  const result = fileQueue.then(operation);
  fileQueue = result.then(() => {}, () => {});
  return result;
}

function trusted(event: IpcMainEvent | IpcMainInvokeEvent) {
  const window = BrowserWindow.fromWebContents(event.sender);
  return !!window && windows.has(window) && event.senderFrame === event.sender.mainFrame;
}

async function findOpenFile(path: string, except?: BoardFile) {
  for (const workspace of windows.values()) {
    if (workspace.isClosing()) continue;
    const source = await workspace.documents.findPath(path, except);
    if (source) return { source, window: workspace.window, focus: () => workspace.focusFile(source) };
  }
}

function createWindow(session?: WorkspaceSession, coldLaunch = false, notices: string[] = []) {
  const workspace = createWorkspaceWindow({
    saved: { session, notices }, coldLaunch, backgroundTest, models, findOpenFile, queueFileAction,
    activeWindow: () => activeWindow,
    activate: window => { activeWindow = window; },
    isQuitting: () => quitting,
    quitRequested: () => quitRequested,
    newWindow: () => { if (!quitRequested) void queueFileAction(async () => { await createWindow().ready(); }); },
    openWindow,
    saveClosedWorkspace,
    windowClosing: () => {
      activeWindow = [...windows.keys()].filter(window => !windows.get(window)?.isClosing()).at(-1) ?? null;
      if (activeWindow) windows.get(activeWindow)?.installMenu();
      else installEmptyMenu();
    },
    editors,
    publishDocument: source => { for (const workspace of windows.values()) workspace.publish(source); },
    hasOtherViews: (source, window, includingClosing = false) => [...windows.values()].some(workspace =>
      workspace.window !== window && (includingClosing || !workspace.isClosing()) && workspace.documents.document(source.token) === source),
    finishDocument: async source => (await Promise.all([...windows.values()]
      .filter(workspace => !workspace.isClosing() && workspace.documents.document(source.token) === source)
      .map(workspace => workspace.finishDocument(source)))).every(Boolean),
  });
  const { window } = workspace;
  windows.set(window, workspace);
  activeWindow = window;
  workspace.installMenu();
  window.once('closed', () => {
    windows.delete(window);
    if (activeWindow === window) activeWindow = [...windows.keys()].at(-1) ?? null;
    if (activeWindow) windows.get(activeWindow)?.installMenu();
    else installEmptyMenu();
  });
  return workspace;
}

async function openWindow(path: string, coldLaunch = false) {
  if (quitRequested) { pendingOpens.push(path); return false; }
  try {
    const absolute = await realpath(path);
    const existing = await findOpenFile(absolute);
    if (existing) { existing.focus(); return true; }
    await readBoardFile(absolute);
    const session: WorkspaceSession = {
      version: 1,
      layout: { root: firstPane, active: initialPaneId, panes: [{ id: initialPaneId, document: initialPaneId, kind: 'board' }] },
      documents: [{ id: initialPaneId, path: absolute }],
    };
    await createWindow(session, coldLaunch).ready();
    return true;
  } catch (error) {
    const options = { type: 'error' as const, message: `Couldn’t open “${basename(path)}”`, detail: errorMessage(error), buttons: ['OK'] };
    if (activeWindow && !activeWindow.isDestroyed()) await dialog.showMessageBox(activeWindow, options);
    else await dialog.showMessageBox(options);
    return false;
  }
}

function saveClosedWorkspace(session: WorkspaceSession) {
  const kept = session.documents.some(document => 'board' in document && document.board);
  const retained = kept ? [...retainedWorkspaces, session] : retainedWorkspaces;
  saveWorkspaces(app.getPath('userData'), kept ? retained : [...retained, session]);
  retainedWorkspaces = retained;
}

function installEmptyMenu() {
  const newWindow = () => { if (!quitRequested) void queueFileAction(async () => { await createWindow().ready(); }); };
  const open = () => { void queueFileAction(async () => {
    if (quitRequested) return;
    const choice = await dialog.showOpenDialog({ filters: [{ name: 'Whiteboard', extensions: ['whiteboard'] }], properties: ['openFile'] });
    if (!choice.canceled && choice.filePaths[0]) await openWindow(choice.filePaths[0]);
  }); };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { label: 'File', submenu: [
      { label: 'New Whiteboard', accelerator: 'CommandOrControl+N', click: newWindow },
      { label: 'New Window', accelerator: 'CommandOrControl+Shift+N', click: newWindow },
      { label: 'Open…', accelerator: 'CommandOrControl+O', click: open },
    ] },
    { role: 'windowMenu' },
  ]));
}

function drainOpenEvents() {
  if (!initialized || quitRequested) return;
  for (const path of pendingOpens.splice(0)) void queueFileAction(() => openWindow(path));
}

app.on('open-file', (event, path) => {
  event.preventDefault();
  pendingOpens.push(path);
  drainOpenEvents();
});

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  const userData = app.getPath('userData');
  initChatProvider({ userData, trusted });
  const codexModels = createModelPreferences(userData);
  const blobModels = createBlobModelPreferences(userData);
  const providerModels = () => currentChatProvider() === 'blob' ? blobModels : codexModels;
  models = { current: () => providerModels().current() };
  ipcMain.handle(modelIpc.list, event => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    return providerModels().list();
  });
  ipcMain.handle(modelIpc.select, (event, choice: unknown) => {
    if (!trusted(event)) throw new Error('Whiteboard renderer unavailable.');
    providerModels().select(choice);
  });
  initBoardClipboard({ trusted });
  initBoardImages({ trusted, windows: () => [...windows.keys()], documents: () => [...new Set([...windows.values()].flatMap(workspace => workspace.documents.all()))] });
  initChatInstructions({ userData, trusted });
  const argv = process.argv.slice(app.isPackaged ? 1 : 2);
  for (const arg of argv) {
    if (!arg.startsWith('-') && extname(arg).toLowerCase() === '.whiteboard') pendingOpens.push(resolve(arg));
  }
  await queueFileAction(async () => {
    const saved = readWorkspaces(userData);
    for (const session of saved.sessions) await createWindow(session, windows.size === 0, saved.notices.splice(0)).ready();
    for (const path of pendingOpens.splice(0)) await openWindow(path, windows.size === 0);
    if (!windows.size) await createWindow(undefined, true, saved.notices).ready();
    initialized = true;
    drainOpenEvents();
  });
});

app.on('activate', () => {
  if (initialized && !windows.size && !quitRequested) {
    void queueFileAction(async () => {
      if (windows.size) return;
      const saved = readWorkspaces(app.getPath('userData'));
      retainedWorkspaces = [];
      for (const session of saved.sessions) await createWindow(session, false, saved.notices.splice(0)).ready();
      if (!windows.size) await createWindow(undefined, false, saved.notices).ready();
    });
  }
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', event => {
  if (quitting || !windows.size) return;
  event.preventDefault();
  if (quitRequested) return;
  quitRequested = true;
  let workspaces: ReturnType<typeof createWorkspaceWindow>[] = [];
  void (async () => {
    try {
      await fileQueue;
      workspaces = [...windows.values()].filter(workspace => !workspace.isClosing());
      for (const workspace of workspaces) if (!await workspace.prepareQuit()) return;
      if (!workspaces.every(workspace => workspace.validateClose()) ||
          workspaces.length !== [...windows.values()].filter(workspace => !workspace.isClosing()).length) {
        throw new Error('A workspace changed while quitting. Try again to review its latest edits.');
      }
      const sessions = workspaces.flatMap(workspace => workspace.preparedSession() ?? []);
      if (sessions.length) saveWorkspaces(app.getPath('userData'), [...retainedWorkspaces, ...sessions]);
      for (const workspace of workspaces) workspace.commitClose();
      quitting = true;
      app.quit();
    } catch (error) {
      dialog.showErrorBox('Couldn’t close Whiteboard', errorMessage(error));
    } finally {
      if (!quitting) for (const workspace of workspaces) workspace.cancelClose();
      quitRequested = false;
      if (!quitting) drainOpenEvents();
    }
  })();
});
