import { useCallback, useEffect, useRef, useState } from 'react';
import type { Board } from '../shared/board';
import type { EditorUpdate, FileAction, WindowState } from '../shared/ipc';
import { Canvas, type CanvasHandle } from './components/Canvas';
import { FileStatus } from './components/FileStatus';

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
    const offEditor = window.boards.onEditorRequest(({ id, token, action }) => {
      const editor = canvas.current;
      const allowed = token === local.current?.token && editor !== null &&
        (action === 'finish' ? editor.finish() : !editor.isPointerActive());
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
    void window.boards.action(operation, token).catch((error: unknown) => {
      setRequestError(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      actionRunning.current = false;
      setInAction(false);
    });
  }, []);

  return (
    <>
      <Canvas ref={canvas} onCommit={onCommit} onActivity={onActivity} />
      <FileStatus state={state} blocked={pointerActive || inAction || Boolean(state?.saving)}
        requestError={requestError} onAction={action} />
    </>
  );
}
