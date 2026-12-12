import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultTreeLayoutMode } from '../shared/tree-layout-mode';
import type { Board } from '../shared/board';
import type { CodexDraft } from '../shared/codex-chat';
import type { EditorUpdate, FileAction, WindowState } from '../shared/ipc';
import { Canvas, type CanvasHandle } from './components/Canvas';
import { FileStatus } from './components/FileStatus';
import { BoardSwitcher } from './components/BoardSwitcher';
import { WorkspaceHeader } from './components/WorkspaceShell';
import { WorkspaceSettings } from './components/WorkspaceSettings';
import { useCodexConnection } from './components/useCodexConnection';
import type { WorkspaceToggle } from '../shared/workspace-shell';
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
  const [screen, setScreen] = useState<'board' | 'switcher' | 'settings'>('board');
  const [chatOpen, setChatOpen] = useState(false);
  const [draftState, setDraftState] = useState<{ token: string; draft: CodexDraft } | null>(null);
  const codexDraft = draftState?.token === state?.token ? draftState?.draft ?? null : null;
  const [hiddenDraftId, setHiddenDraftId] = useState<string | null>(null);
  const draftVisible = !!codexDraft && hiddenDraftId !== codexDraft.id;
  const layoutMode = state?.layoutMode ?? defaultTreeLayoutMode;
  const currentMiniature = useCallback(() => canvas.current?.miniature(), []);
  const overlayOpen = screen !== 'board';
  const connection = useCodexConnection(state?.token, (chatOpen && screen === 'board') || screen === 'settings');
  const focusCanvas = useCallback(() => requestAnimationFrame(() => canvas.current?.focus()), []);
  const dismissOverlay = useCallback(() => {
    setScreen('board');
    if (!chatOpen) focusCanvas();
  }, [chatOpen, focusCanvas]);
  const closeChat = useCallback(() => { setChatOpen(false); focusCanvas(); }, [focusCanvas]);
  const isCurrentDocument = useCallback((token: string) => local.current?.token === token, []);
  const onDraftChange = useCallback((token: string, draft: CodexDraft | null) => {
    if (local.current?.token === token) setDraftState(draft ? { token, draft } : null);
  }, []);
  const toggleSurface = useCallback((target: WorkspaceToggle, nativeEdit?: 'cut' | 'copy' | 'paste') => {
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
    if (target === 'settings' || target === 'switcher') {
      if (screen === target) dismissOverlay();
      else setScreen(target);
      return;
    }
    setScreen('board');
    if (chatOpen && !overlayOpen) closeChat();
    else setChatOpen(true);
  }, [screen, overlayOpen, chatOpen, dismissOverlay, closeChat]);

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
        setScreen('board');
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
        if (request.action === 'apply-codex') {
          if (current.revision === request.revision && current.generation === request.generation && !current.active) {
            try { allowed = editor.applyCodexEdit(request.board); } catch { allowed = false; }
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
  }, []);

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
      if (operation === 'open' && opened === true) dismissOverlay();
    }).catch((error: unknown) => {
      setRequestError(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      actionRunning.current = false;
      setInAction(false);
    });
  }, [dismissOverlay]);

  return (
    <main className="workspace-root">
      <div className="workspace-header-layer" data-workspace-controls inert={overlayOpen}>
        <WorkspaceHeader filename={state?.filename ?? 'Untitled'} chatOpen={chatOpen}
          onChat={() => toggleSurface('chat')} onSwitcher={() => toggleSurface('switcher')} onSettings={() => toggleSurface('settings')} />
      </div>
      <div className="workspace-content" inert={overlayOpen}>
        <div className="workspace-board">
          <Canvas layoutMode={layoutMode} draftVisible={draftVisible} codexDraft={codexDraft} ref={canvas} onCommit={onCommit} onActivity={onActivity} />
          <FileStatus state={state} blocked={pointerActive || inAction || Boolean(state?.saving)}
            requestError={requestError} onAction={action} />
        </div>
        {codexDraft && !chatOpen && (
          <button type="button" className="workspace-draft-label workspace-draft-reopen" data-workspace-controls
            aria-label="Open Draft" onClick={() => toggleSurface('chat')}>Draft</button>
        )}
        {state && (
          <div className="workspace-chat-host" data-workspace-controls hidden={!chatOpen}>
            <CodexSidebar key={state.token} token={state.token} visible={chatOpen && !overlayOpen}
              draft={codexDraft} draftVisible={draftVisible}
              onToggleLayer={() => setHiddenDraftId(draftVisible && codexDraft ? codexDraft.id : null)}
              isCurrentDocument={isCurrentDocument} onDraftChange={onDraftChange}
              onClose={closeChat} connection={connection} onApplied={focusCanvas}
              onViewDraft={(composer) => { setHiddenDraftId(null); canvas.current?.fitDraft(composer); }} />
          </div>
        )}
      </div>
      {screen === 'switcher' && (
        <div className="workspace-switcher-host" data-workspace-controls>
          <BoardSwitcher currentMiniature={currentMiniature} onDismiss={dismissOverlay} documentVersion={`${state?.token}/${state?.revision}/${state?.generation}/${state?.filename}`} />
        </div>
      )}
      {screen === 'settings' && (
        <div className="workspace-switcher-host" data-workspace-controls>
          <WorkspaceSettings layoutMode={layoutMode} onDismiss={dismissOverlay} connection={connection} />
        </div>
      )}
    </main>
  );
}
