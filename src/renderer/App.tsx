import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultTreeLayoutMode } from '../shared/tree-layout-mode';
import type { Board } from '../shared/board';
import type { CodexDraft } from '../shared/codex-chat';
import type { EditorUpdate, FileAction, WindowState } from '../shared/ipc';
import { Canvas, type CanvasHandle } from './components/Canvas';
import { FileStatus } from './components/FileStatus';
import { BoardSwitcher } from './components/BoardSwitcher';
import { WorkspaceHeader } from './components/WorkspaceShell';
import { WorkspaceNavigation, type NavigationView } from './components/WorkspaceNavigation';
import { WorkspaceSettings } from './components/WorkspaceSettings';
import { useCodexConnection } from './components/useCodexConnection';
import type { WorkspaceToggle } from '../shared/workspace-shell';
import { HistorySidebar, NamedVersionDialog } from './components/HistorySidebar';
import { VersionPreview } from './components/VersionPreview';
import { ModelPicker } from './components/ModelPicker';
import { RegionChat } from './components/RegionChat';
import { useRegionThreads } from './components/useRegionThreads';
import { CodexSidebar } from './components/CodexSidebar';
import './workspace.css';

interface LocalDocument extends EditorUpdate {
  board: Board;
}

export default function App() {
  const canvas = useRef<CanvasHandle>(null);
  const local = useRef<LocalDocument | null>(null);
  const sequence = useRef(-1);
  const [state, setState] = useState<WindowState | null>(null);
  const [inAction, setInAction] = useState(false);
  const [pointerActive, setPointerActive] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const actionRunning = useRef(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [navigation, setNavigation] = useState<NavigationView | null>(null);
  const dialogFocus = useRef<Element | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [naming,setNaming] = useState(false);
  const [preview,setPreview] = useState<Board|null>(null);
  const [modelPicker, setModelPicker] = useState(false);
  const regions = useRegionThreads(state?.token, local.current?.board);
  const [anchorPoint,setAnchorPoint] = useState({x:0,y:0});
  const onAnchorPosition = useCallback((x:number,y:number) => {
    setAnchorPoint(old => x===old.x && y===old.y ? old : {x,y});
  }, []);
  const openThread = (id:string) => { setChatOpen(false); regions.activate(id); };
  const closeRegion = async () => {
    const thread = regions.active;
    const token = state?.token;
    if (thread && token && await regions.remove(thread.id) && local.current?.token === token) {
      setDraftState(current => current?.draft.threadId === thread.id ? null : current);
      canvas.current?.focus();
    }
  };
  const [draftState, setDraftState] = useState<{ token: string; draft: CodexDraft } | null>(null);
  const codexDraft = draftState?.token === state?.token ? draftState?.draft ?? null : null;
  const [hiddenDraftId, setHiddenDraftId] = useState<string | null>(null);
  const draftVisible = !!codexDraft && hiddenDraftId !== codexDraft.id;
  const layoutMode = state?.layoutMode ?? defaultTreeLayoutMode;
  const currentMiniature = useCallback(() => canvas.current?.miniature(), []);
  const overlayOpen = settingsOpen || modelPicker || naming;
  const stepHistory = useCallback(async(direction:'undo'|'redo') => {
    const token = local.current?.token;
    if (token && !preview && !overlayOpen) await window.boardHistory.step(token,direction);
  }, [preview,overlayOpen]);
  const connection = useCodexConnection(state?.token, chatOpen || settingsOpen);
  const focusCanvas = useCallback(() => requestAnimationFrame(() => canvas.current?.focus()), []);
  const closeNavigation = useCallback(() => {
    setNavigation(null);
    setPreview(null);
    focusCanvas();
  }, [focusCanvas]);
  const selectNavigation = useCallback((view: NavigationView) => {
    setPreview(null);
    setNavigation(view);
  }, []);
  const restoreDialogFocus = useCallback(() => {
    const previous = dialogFocus.current;
    dialogFocus.current = null;
    requestAnimationFrame(() => {
      if (previous instanceof HTMLElement && previous.isConnected && !previous.closest('[inert], [hidden]')) {
        previous.focus({ preventScroll: true });
      } else {
        canvas.current?.focus();
      }
    });
  }, []);
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    restoreDialogFocus();
  }, [restoreDialogFocus]);
  const closeNaming = useCallback(() => {
    setNaming(false);
    restoreDialogFocus();
  }, [restoreDialogFocus]);
  const closeModelPicker = useCallback(() => {
    setModelPicker(false);
    restoreDialogFocus();
  }, [restoreDialogFocus]);
  const nameVersion = useCallback(() => {
    if (!local.current || preview || overlayOpen || !canvas.current?.finish()) return;
    dialogFocus.current = document.activeElement;
    setNaming(true);
  }, [preview, overlayOpen]);
  const closeChat = useCallback(() => { setChatOpen(false); focusCanvas(); }, [focusCanvas]);
  const isCurrentDocument = useCallback((token: string) => local.current?.token === token, []);
  const onDraftChange = useCallback((token: string, draft: CodexDraft | null) => {
    if (local.current?.token === token) setDraftState(draft ? { token, draft } : null);
  }, []);
  const toggleSurface = useCallback((target: WorkspaceToggle, nativeEdit?: 'cut' | 'copy' | 'paste') => {
    if (target === 'model-picker') {
      if (settingsOpen || naming || document.activeElement?.closest('[data-workspace-shortcut-recording]')) return;
      if (modelPicker) closeModelPicker();
      else {
        dialogFocus.current = document.activeElement;
        setModelPicker(true);
      }
      return;
    }
    if (modelPicker || naming) return;
    if (target === 'history' || target === 'switcher') {
      if ((settingsOpen && target === 'history') || !canvas.current?.finish()) return;
      if (settingsOpen) {
        setSettingsOpen(false);
        dialogFocus.current = null;
      }
      if (navigation === target && !settingsOpen) closeNavigation();
      else {
        selectNavigation(target);
        if (settingsOpen && navigation === target) {
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.workspace-navigation input[type="search"]')?.focus());
        }
      }
      return;
    }
    if (target === 'name-version') {
      nameVersion();
      return;
    }
    if (preview && target !== 'settings') return;
    if (target === 'local-graph' || target === 'region-chat') {
      if (overlayOpen || (document.activeElement?.closest('[data-workspace-controls]') && !document.activeElement.closest('.local-graph'))) return;
      if (target === 'local-graph') canvas.current?.toggleLocalGraph();
      else {
        const anchor = canvas.current?.regionAnchor();
        if (anchor) { setChatOpen(false); void regions.open(anchor); }
      }
      return;
    }
    if (target === 'native-edit' || target === 'copy' || target === 'plain-copy' || target === 'cut' || target === 'paste') {
      const focused = document.activeElement;
      if (focused?.closest('[data-workspace-shortcut-recording]')) return;
      if (focused instanceof HTMLElement && (focused.isContentEditable || focused.matches('textarea, input'))) {
        if (nativeEdit) window.workspaceShell.nativeEdit(nativeEdit);
      } else if (target !== 'native-edit' && !overlayOpen && !focused?.closest('[data-workspace-controls]')) {
        canvas.current?.clipboard(target);
      } else if (nativeEdit === 'copy' && window.getSelection()?.toString()) {
        window.workspaceShell.nativeEdit('copy');
      }
      return;
    }
    if (target === 'tree') {
      const focus = document.activeElement;
      if (!overlayOpen && !(focus instanceof HTMLElement && (focus.isContentEditable ||
          focus.closest('textarea, input, select, [data-workspace-controls]')))) canvas.current?.toggleTree();
      return;
    }
    if (target === 'zoom-in' || target === 'zoom-out') {
      if (!overlayOpen) canvas.current?.zoomStep(target === 'zoom-in' ? 'in' : 'out');
      return;
    }
    if (!canvas.current?.finish()) return;
    if (target === 'settings') {
      if (settingsOpen) closeSettings();
      else {
        dialogFocus.current = document.activeElement;
        setSettingsOpen(true);
      }
      return;
    }
    setSettingsOpen(false);
    if (chatOpen && !overlayOpen) closeChat();
    else { regions.navigate(); setChatOpen(true); }
  }, [settingsOpen, modelPicker, naming, closeModelPicker, navigation, closeNavigation, selectNavigation,
    nameVersion, preview, overlayOpen, chatOpen, closeSettings, closeChat, regions.open, regions.navigate]);

  useEffect(() => window.workspaceShell.onToggle(toggleSurface), [toggleSurface]);

  const onCommit = useCallback((board: Board) => {
    if (!local.current) return;
    const update = { ...local.current, generation: local.current.generation + 1, board };
    local.current = update;
    window.boards.update(update);
  }, []);

  const onActivity = useCallback((active: boolean) => {
    if (!local.current) return;
    const update = {
      ...local.current,
      active,
      activityVersion: local.current.activityVersion + 1,
    };
    const { board: _board, ...activity } = update;
    local.current = update;
    window.boards.update(activity);
  }, []);

  useEffect(() => {
    let mounted = true;
    function receive(next: WindowState) {
      if (!mounted || next.sequence <= sequence.current) return;
      sequence.current = next.sequence;
      const current = local.current;
      if (!current || next.token !== current.token) {
        local.current = {
          token: next.token, revision: next.revision, generation: next.generation,
          activityVersion: next.activityVersion, active: false, board: next.board,
        };
        canvas.current?.load(next.board, true);
        setDraftState(null);
        setModelPicker(false);
        setPreview(null); setNaming(false);
        setSettingsOpen(false);
        if (current) {
          setNavigation(open => open === 'switcher' ? null : open);
          if (document.activeElement?.closest('.wb-library')) focusCanvas();
        }
        setRequestError(null);
      } else if (next.revision > current.revision) {
        const preserveLocal = next.loadKind === 'external' &&
          (current.active || current.generation > next.generation ||
            current.activityVersion > next.activityVersion);
        if (preserveLocal) {
          local.current = { ...current, revision: next.revision };
        } else {
          local.current = {
            ...current, revision: next.revision, generation: next.generation, board: next.board,
          };
          canvas.current?.load(next.board, false);
        }
        if (next.loadKind === 'external') {
          window.boards.acknowledgeReload({ ...local.current, accepted: !preserveLocal });
        }
      }

      setState(next);
    }

    const offState = window.boards.onState(receive);
    const offEditor = window.boards.onEditorRequest((request) => {
      const { id, token, action } = request;
      const current = local.current;
      const editor = canvas.current;
      let allowed = false;
      if (current && current.token === token && editor && Date.now() < request.expiresAt) {
        if (request.action === 'apply-codex' || request.action === 'apply-history') {
          if (current.revision === request.revision && current.generation === request.generation && !current.active) {
            try { allowed = request.action === 'apply-history' ? editor.applyHistoryEdit(request.board) : editor.applyCodexEdit(request.board); } catch { allowed = false; }
          }
        } else {
          allowed = action === 'finish' ? editor.finish() : !editor.isPointerActive();
        }
      }
      window.boards.editorResult({ id, token, allowed });
    });
    void window.boards.start().then(receive).catch((error: unknown) => {
      if (mounted) setRequestError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      mounted = false;
      offState();
      offEditor();
    };
  }, [focusCanvas]);

  const showFileStatus = Boolean(state?.diskIssue || state?.saveError || requestError);
  useEffect(() => {
    if (!showFileStatus) return;
    let frame: number;
    function checkPointer() {
      setPointerActive(canvas.current?.isPointerActive() ?? false);
      frame = requestAnimationFrame(checkPointer);
    }
    checkPointer();
    return () => {
      cancelAnimationFrame(frame);
      setPointerActive(false);
    };
  }, [showFileStatus]);

  const action = useCallback((operation: FileAction) => {
    const token = local.current?.token;
    if (!token || actionRunning.current || canvas.current?.isPointerActive()) return;
    actionRunning.current = true;
    setInAction(true);
    setRequestError(null);
    void window.boards.action(operation, token).then((opened) => {
      if (operation === 'open' && opened === true) closeSettings();
    }).catch((error: unknown) => {
      setRequestError(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      actionRunning.current = false;
      setInAction(false);
    });
  }, [closeSettings]);

  return (
    <main className="workspace-root">
      <div className="workspace-header-layer" data-workspace-controls inert={overlayOpen}>
        <WorkspaceHeader filename={state?.filename ?? 'Untitled'} chatOpen={chatOpen} navigationOpen={navigation === 'switcher'}
          onChat={() => toggleSurface('chat')} onSwitcher={() => toggleSurface('switcher')} onSettings={() => toggleSurface('settings')} />
      </div>
      <div className="workspace-content">
        {navigation && (
          <WorkspaceNavigation view={navigation} inactive={overlayOpen} onSelect={toggleSurface} onDismiss={closeNavigation}>
            {navigation === 'switcher' ? (
              <BoardSwitcher currentMiniature={currentMiniature} onDismiss={closeNavigation}
                documentIdentity={`${state?.token}/${state?.filename}`}
                previewVersion={`${state?.revision}/${state?.generation}/${JSON.stringify(layoutMode)}`} />
            ) : state && (
              <HistorySidebar key={state.token} token={state.token} version={state.sequence} previewActive={!!preview}
                onPreview={setPreview} onDismiss={closeNavigation} />
            )}
          </WorkspaceNavigation>
        )}
        <div className="workspace-board">
          <Canvas blocked={overlayOpen || !!preview} onHistoryStep={stepHistory}
            onNavigate={regions.navigate} threads={regions.threads} activeThread={regions.active} onOpenThread={openThread}
            onAnchorPosition={onAnchorPosition} layoutMode={layoutMode} draftVisible={draftVisible} codexDraft={codexDraft} ref={canvas} onCommit={onCommit} onActivity={onActivity}>
          <div inert={overlayOpen}>
          <FileStatus state={state} blocked={pointerActive || inAction || Boolean(state?.saving)}
            requestError={requestError} onAction={action} />
        {codexDraft && !preview && !overlayOpen && (codexDraft.threadId ? regions.active?.id !== codexDraft.threadId : !chatOpen) && (
          <button type="button" className="workspace-draft-label workspace-draft-reopen" data-workspace-controls
            aria-label="Open Draft" onClick={() => codexDraft.threadId ? openThread(codexDraft.threadId) : toggleSurface('chat')}>Draft</button>
        )}
        {state && regions.active && <div className="workspace-region-host" hidden={!!preview || overlayOpen} data-workspace-controls
          style={{left:`clamp(8px, ${anchorPoint.x+16}px, 100% - var(--region-width) - 8px)`,
            top:`clamp(46px, ${anchorPoint.y-48}px, 100% - var(--region-height) - 12px)`}}>
          <RegionChat key={regions.active.id} token={state.token} thread={regions.active}
            onThreadChange={regions.update} draft={codexDraft} onDraftChange={onDraftChange}
            onClose={closeRegion} onViewDraft={rect => { setHiddenDraftId(null); canvas.current?.fitDraft(rect); }} />
        </div>}
        {regions.error && <div role="alert" className="region-error">{regions.error}
          <button onClick={() => regions.setError('')}>Dismiss</button></div>}
          </div>
      {settingsOpen && (
        <div className="workspace-settings-host">
          <WorkspaceSettings layoutMode={layoutMode} onDismiss={closeSettings} connection={connection} />
        </div>
      )}
      {modelPicker && <ModelPicker onDismiss={closeModelPicker} />}
      {naming && state && <NamedVersionDialog token={state.token} onDismiss={closeNaming} />}
      {preview && !overlayOpen && <VersionPreview board={preview} layoutMode={layoutMode}
        onExit={() => { setPreview(null); focusCanvas(); }}/>}
          </Canvas>
        </div>
        {state && (
          <div className="workspace-chat-host" data-workspace-controls inert={overlayOpen || !!preview} hidden={!chatOpen}>
            <CodexSidebar key={state.token} token={state.token} visible={chatOpen && !overlayOpen && !preview}
              draft={codexDraft?.threadId ? null : codexDraft} draftVisible={draftVisible}
              onToggleLayer={() => setHiddenDraftId(draftVisible && codexDraft ? codexDraft.id : null)}
              isCurrentDocument={isCurrentDocument} onDraftChange={onDraftChange}
              onClose={closeChat} connection={connection} onApplied={focusCanvas}
              onViewDraft={(composer) => { setHiddenDraftId(null); canvas.current?.fitDraft(composer); }} />
          </div>
        )}
      </div>
    </main>
  );
}
